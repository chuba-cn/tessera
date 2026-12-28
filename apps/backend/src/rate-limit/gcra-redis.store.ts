import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { EnvConfig } from '../config/env.schema';
import type { RateLimitDecision, RateLimitPolicy } from './rate-limit.types';

interface GcraRedisClient extends Redis {
  gcraConsume(
    key: string,
    emissionIntervalMs: number,
    burstToleranceMs: number,
    cost: number,
  ): Promise<[allowed: number, remaining: number, resetAfterMs: number, retryAfterMs: number]>;
}

const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_OPEN_MS = 10_000;
const MAX_MEMORY_KEYS = 10_000;

// 50 microseconds: large enough to survive IEEE-754 ULP rounding (~0.000244 ms at ~1.8e12 epoch ms)
// on non-divisible windows like 60_000/9, yet 20x finer than 1 ms clock resolution.
const EPSILON_MS = 0.05;

// Atomic Generic Cell Rate Algorithm (GCRA / Virtual Token Bucket).
// Uses Redis's own server clock (`TIME`) so clock skew across backend replicas cannot
// distort rate-limit windows. Supports cost=0 read-only peeks and cost>=1 weighted draws.
// KEYS[1] = bucket key
// ARGV[1] = emissionIntervalMs (windowMs / limit)
// ARGV[2] = burstToleranceMs (emissionIntervalMs * burst)
// ARGV[3] = cost (0 for read-only peek, >=1 to consume)
const GCRA_CONSUME_LUA = `
  local t = redis.call('TIME')
  local now_ms = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

  local emission_interval = tonumber(ARGV[1])
  local burst_tolerance = tonumber(ARGV[2])
  local cost = tonumber(ARGV[3])
  local eps = 0.05

  local stored = redis.call('GET', KEYS[1])
  local tat = stored and tonumber(stored) or now_ms
  if tat < now_ms then
    tat = now_ms
  end

  if cost == 0 then
    local available = math.floor((((now_ms - tat) + burst_tolerance) + eps) / emission_interval)
    if available < 1 then
      local retry_after = math.ceil((tat + emission_interval) - (now_ms + burst_tolerance))
      if retry_after < 1 then retry_after = 1 end
      return {0, 0, math.ceil(tat - now_ms), retry_after}
    end
    return {1, available, math.ceil(tat - now_ms), 0}
  end

  local increment = emission_interval * cost
  local new_tat = tat + increment
  local allow_at = new_tat - burst_tolerance

  if (now_ms - allow_at) >= -eps then
    local ttl_ms = math.max(1000, math.ceil(new_tat - now_ms))
    redis.call('SET', KEYS[1], string.format('%.4f', new_tat), 'PX', string.format('%.0f', ttl_ms))
    local remaining = math.max(0, math.floor((((now_ms - new_tat) + burst_tolerance) + eps) / emission_interval))
    return {1, remaining, math.ceil(new_tat - now_ms), 0}
  else
    local retry_after = math.max(1, math.ceil(allow_at - now_ms))
    local remaining = math.max(0, math.floor((((now_ms - tat) + burst_tolerance) + eps) / emission_interval))
    return {0, remaining, math.ceil(tat - now_ms), retry_after}
  end
`;

@Injectable()
export class GcraRedisStore implements OnModuleDestroy {
  private readonly logger = new Logger(GcraRedisStore.name);
  private readonly client: GcraRedisClient;
  private readonly memoryTat = new Map<string, number>();
  private consecutiveFailures = 0;
  private circuitOpenUntil = 0;
  private halfOpenProbeInFlight = false;

  constructor(configService: ConfigService<EnvConfig, true>) {
    this.client = new Redis(configService.get('REDIS_URL', { infer: true }), {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: 250,
    }) as GcraRedisClient;

    this.client.on('error', (err) => {
      this.logger.warn(`rate-limit redis connection error: ${err.message}`);
    });

    this.client.defineCommand('gcraConsume', {
      numberOfKeys: 1,
      lua: GCRA_CONSUME_LUA,
    });
  }

  onModuleDestroy(): void {
    this.client.disconnect();
  }

  async consume(
    policy: RateLimitPolicy,
    subject: string,
    costOverride?: number,
  ): Promise<RateLimitDecision> {
    const burst = policy.burst ?? policy.limit;
    const cost = costOverride ?? policy.cost ?? 1;
    if (policy.limit <= 0 || policy.windowSeconds <= 0 || burst <= 0 || cost < 0 || cost > burst) {
      throw new Error(
        `Invalid rate-limit policy "${policy.name}": limit=${policy.limit}, windowSeconds=${policy.windowSeconds}, burst=${burst}, cost=${cost}`,
      );
    }

    const emissionIntervalMs = (policy.windowSeconds * 1000) / policy.limit;
    const burstToleranceMs = emissionIntervalMs * burst;
    const redisKey = `rl:${policy.name}:${policy.scope}:${subject}`;

    const now = Date.now();
    const isHalfOpen = this.circuitOpenUntil > 0 && now >= this.circuitOpenUntil;
    if (now < this.circuitOpenUntil || (isHalfOpen && this.halfOpenProbeInFlight)) {
      return this.handleDegraded(
        policy,
        burst,
        redisKey,
        emissionIntervalMs,
        burstToleranceMs,
        cost,
      );
    }
    if (isHalfOpen) {
      this.halfOpenProbeInFlight = true;
    }

    try {
      const [allowedFlag, remaining, resetAfterMs, retryAfterMs] = await this.client.gcraConsume(
        redisKey,
        emissionIntervalMs,
        burstToleranceMs,
        cost,
      );
      this.consecutiveFailures = 0;
      this.circuitOpenUntil = 0;
      this.halfOpenProbeInFlight = false;

      return {
        allowed: allowedFlag === 1,
        policyName: policy.name,
        scope: policy.scope,
        limit: policy.limit,
        burst,
        windowSeconds: policy.windowSeconds,
        remaining: Math.min(burst, Math.max(0, remaining)),
        resetAfterSeconds: Math.max(0, Math.ceil(resetAfterMs / 1000)),
        retryAfterSeconds: allowedFlag === 1 ? 0 : Math.max(1, Math.ceil(retryAfterMs / 1000)),
        degraded: false,
      };
    } catch (err) {
      this.halfOpenProbeInFlight = false;
      this.consecutiveFailures += 1;
      if (this.consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
        this.circuitOpenUntil = Date.now() + CIRCUIT_OPEN_MS;
        this.logger.warn(
          `rate-limit circuit breaker opened for ${CIRCUIT_OPEN_MS}ms after ${this.consecutiveFailures} Redis errors: ${(err as Error).message}`,
        );
      } else {
        this.logger.warn(`rate-limit Redis error (${policy.name}): ${(err as Error).message}`);
      }
      return this.handleDegraded(
        policy,
        burst,
        redisKey,
        emissionIntervalMs,
        burstToleranceMs,
        cost,
      );
    }
  }

  private handleDegraded(
    policy: RateLimitPolicy,
    burst: number,
    key: string,
    emissionIntervalMs: number,
    burstToleranceMs: number,
    cost: number,
  ): RateLimitDecision {
    const mode = policy.onStoreError ?? 'fallback-memory';
    if (mode === 'fail-open') {
      return {
        allowed: true,
        policyName: policy.name,
        scope: policy.scope,
        limit: policy.limit,
        burst,
        windowSeconds: policy.windowSeconds,
        remaining: burst,
        resetAfterSeconds: 0,
        retryAfterSeconds: 0,
        degraded: true,
      };
    }

    if (mode === 'fail-closed') {
      return {
        allowed: false,
        policyName: policy.name,
        scope: policy.scope,
        limit: policy.limit,
        burst,
        windowSeconds: policy.windowSeconds,
        remaining: 0,
        resetAfterSeconds: 5,
        retryAfterSeconds: 5,
        degraded: true,
      };
    }

    return this.consumeInMemory(policy, burst, key, emissionIntervalMs, burstToleranceMs, cost);
  }

  private consumeInMemory(
    policy: RateLimitPolicy,
    burst: number,
    key: string,
    emissionIntervalMs: number,
    burstToleranceMs: number,
    cost: number,
  ): RateLimitDecision {
    const nowMs = Date.now();
    const stored = this.memoryTat.get(key);
    const tat = stored !== undefined && stored > nowMs ? stored : nowMs;

    if (cost === 0) {
      const available = Math.min(
        burst,
        Math.floor((nowMs - tat + burstToleranceMs + EPSILON_MS) / emissionIntervalMs),
      );
      if (available < 1) {
        const retryAfterMs = Math.max(
          1,
          Math.ceil(tat + emissionIntervalMs - (nowMs + burstToleranceMs)),
        );
        return {
          allowed: false,
          policyName: policy.name,
          scope: policy.scope,
          limit: policy.limit,
          burst,
          windowSeconds: policy.windowSeconds,
          remaining: 0,
          resetAfterSeconds: Math.max(0, Math.ceil((tat - nowMs) / 1000)),
          retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
          degraded: true,
        };
      }
      return {
        allowed: true,
        policyName: policy.name,
        scope: policy.scope,
        limit: policy.limit,
        burst,
        windowSeconds: policy.windowSeconds,
        remaining: available,
        resetAfterSeconds: Math.max(0, Math.ceil((tat - nowMs) / 1000)),
        retryAfterSeconds: 0,
        degraded: true,
      };
    }

    const newTat = tat + emissionIntervalMs * cost;
    const allowAt = newTat - burstToleranceMs;

    if (nowMs - allowAt >= -EPSILON_MS) {
      if (this.memoryTat.size >= MAX_MEMORY_KEYS && !this.memoryTat.has(key)) {
        const oldestKey = this.memoryTat.keys().next().value;
        if (oldestKey !== undefined) {
          this.memoryTat.delete(oldestKey);
        }
      }
      this.memoryTat.set(key, newTat);
      const remaining = Math.min(
        burst,
        Math.max(
          0,
          Math.floor((nowMs - newTat + burstToleranceMs + EPSILON_MS) / emissionIntervalMs),
        ),
      );
      return {
        allowed: true,
        policyName: policy.name,
        scope: policy.scope,
        limit: policy.limit,
        burst,
        windowSeconds: policy.windowSeconds,
        remaining,
        resetAfterSeconds: Math.max(0, Math.ceil((newTat - nowMs) / 1000)),
        retryAfterSeconds: 0,
        degraded: true,
      };
    }

    const retryAfterMs = Math.max(1, Math.ceil(allowAt - nowMs));
    const remaining = Math.min(
      burst,
      Math.max(0, Math.floor((nowMs - tat + burstToleranceMs + EPSILON_MS) / emissionIntervalMs)),
    );
    return {
      allowed: false,
      policyName: policy.name,
      scope: policy.scope,
      limit: policy.limit,
      burst,
      windowSeconds: policy.windowSeconds,
      remaining,
      resetAfterSeconds: Math.max(0, Math.ceil((tat - nowMs) / 1000)),
      retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      degraded: true,
    };
  }
}
