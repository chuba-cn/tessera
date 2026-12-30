import { Logger } from '@nestjs/common';
import Redis from 'ioredis';

const KEY_PREFIX = 'better-auth:';

/**
 * Better-Auth stores "every session of this user created before T is revoked" under this key.
 * Treating a failed read as "no marker" would accept a revoked session, so it must fail
 * closed.
 */
const REVOCATION_MARKER_PREFIX = 'revoked-sessions-before-';

const INCREMENT_TTL_LUA = `
local current = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if current == 1 or ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return current
`;

/**
 * Redis is a cache in front of Postgres here (storeSessionInDatabase and
 * verification.storeInDatabase are both true in better-auth config), so cache reads and
 * writes degrade to Postgres.
 * Deletes, getAndDelete, and revocation markers still throw so explicit revocations and
 * one-time tokens fail closed instead of leaving a stale session or unconsumed state alive
 * unnoticed.
 */
export function createBetterAuthRedisStorage(redis: Redis, logger: Pick<Logger, 'warn'>) {
  const warn = (operation: string, err: unknown) =>
    logger.warn(`better-auth redis ${operation} failed: ${(err as Error).message}`);

  return {
    get: async (key: string): Promise<string | null> => {
      try {
        return await redis.get(`${KEY_PREFIX}${key}`);
      } catch (err) {
        if (key.startsWith(REVOCATION_MARKER_PREFIX)) throw err;
        warn('get', err);
        return null;
      }
    },
    getAndDelete: async (key: string): Promise<string | null> =>
      redis.getdel(`${KEY_PREFIX}${key}`),
    increment: async (key: string, ttl: number): Promise<number> => {
      try {
        return Number(await redis.eval(INCREMENT_TTL_LUA, 1, `${KEY_PREFIX}${key}`, ttl));
      } catch (err) {
        warn('increment (rate limit fails open)', err);
        return 0;
      }
    },
    set: async (key: string, value: string, ttl?: number): Promise<void> => {
      const redisKey = `${KEY_PREFIX}${key}`;
      const seconds = ttl === undefined ? undefined : Math.floor(ttl);
      if (seconds !== undefined && seconds <= 0) {
        await redis.del(redisKey);
        return;
      }
      try {
        if (seconds === undefined) {
          await redis.set(redisKey, value);
        } else {
          await redis.set(redisKey, value, 'EX', seconds);
        }
      } catch (err) {
        if (key.startsWith(REVOCATION_MARKER_PREFIX)) throw err;
        warn('set', err);
      }
    },
    delete: async (key: string): Promise<void> => {
      await redis.del(`${KEY_PREFIX}${key}`);
    },
  };
}
