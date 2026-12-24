import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import Redis from 'ioredis';
import { EnvConfig } from './config/env.schema';

interface ThrottleRedisClient extends Redis {
  incrementThrottle(
    key: string,
    ttlMs: string | number,
  ): Promise<[totalHits: number, ttlMs: number]>;
}

// INCR, the conditional PEXPIRE, and the PTTL read all happen as one atomic operation on the
// Redis server. There is no window between them where a crash or another request's INCR could
// land, unlike doing these as three separate round trips from the application. KEYS[1] is the
// throttle key, ARGV[1] is the window's ttl in milliseconds.
//
// The `or ttl < 0` branch matters too: PTTL returns -1 for a key that exists with no expiry at
// all. That should never happen given the atomicity above, but if it ever did (a key created by
// some other path, or a bug elsewhere), this heals it by re-setting the expiry instead of leaving
// that tracker permanently blocked with no way to recover except a manual delete.
const INCREMENT_THROTTLE_LUA = `
local current = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if current == 1 or ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
`;

@Injectable()
export class ThrottlerRedisStorage implements ThrottlerStorage, OnModuleDestroy {
  private readonly logger = new Logger(ThrottlerRedisStorage.name);
  private readonly client: ThrottleRedisClient;

  constructor(configService: ConfigService<EnvConfig, true>) {
    // A rate limiter must never add more latency than it saves. ioredis's defaults
    // (enableOfflineQueue: true, maxRetriesPerRequest: 20) queue commands and retry for
    // roughly 70 seconds against an unreachable Redis before finally rejecting. That's the opposite
    // of "fail open": every request would hang for 70+ seconds before the catch block in
    // increment() below ever got a chance to run. These options make an unreachable or slow
    // Redis reject in under a second instead, so the fail-open path actually fires promptly.
    this.client = new Redis(configService.get('REDIS_URL', { infer: true }), {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: 250,
    }) as ThrottleRedisClient;

    // ioredis emits its own 'error' event on the client for connection-level failures, separate
    // from a rejected Promise on any individual command. An EventEmitter's 'error' event with no
    // listener at all can crash the process in some Node versions, so this listener has to exist
    // even though increment() below already handles the same failures per-request.
    this.client.on('error', (err) => {
      this.logger.warn(`redis client connection error: ${err.message}`);
    });

    this.client.defineCommand('incrementThrottle', {
      numberOfKeys: 1,
      lua: INCREMENT_THROTTLE_LUA,
    });
  }

  onModuleDestroy() {
    this.client.disconnect();
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    _blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const redisKey = `throttle:${throttlerName}:${key}`;

    // Fail open, not closed. Rate limiting is a second, more precise layer on top of Cloudflare's
    // edge-level protection, the other layer this rate-limiting work adds. It is not the only
    // thing standing between the API and abuse. If Redis is unreachable, letting requests through
    // for the duration of the outage is a visible, temporary degradation. Rejecting every request
    // in the entire API because a supporting piece of infrastructure is down is worse.
    try {
      const [totalHits, ttlMs] = await this.client.incrementThrottle(redisKey, ttl);
      const timeToExpire = Math.ceil(ttlMs / 1000);
      return {
        totalHits,
        timeToExpire,
        isBlocked: totalHits > limit,
        timeToBlockExpire: totalHits > limit ? timeToExpire : 0,
      };
    } catch (err) {
      this.logger.warn(`rate limiter storage unavailable, failing open: ${(err as Error).message}`);
      return {
        totalHits: 0,
        timeToExpire: 0,
        isBlocked: false,
        timeToBlockExpire: 0,
      };
    }
  }
}
