import type Redis from 'ioredis';
import { createBetterAuthRedisStorage } from './better-auth-redis.storage';

const down = () => Promise.reject(new Error('redis down'));

describe('createBetterAuthRedisStorage during a Redis outage', () => {
  const redis = {
    get: jest.fn(down),
    getdel: jest.fn(down),
    eval: jest.fn(down),
    set: jest.fn(down),
    del: jest.fn(down),
  } as unknown as Redis;
  const logger = { warn: jest.fn() };
  const storage = createBetterAuthRedisStorage(redis, logger);

  it('degrades cache reads and writes so Better-Auth falls back to Postgres', async () => {
    await expect(storage.get('session-token')).resolves.toBeNull();
    await expect(storage.set('session-token', '{}', 60)).resolves.toBeUndefined();
    await expect(storage.increment('ip|/sign-in', 60)).resolves.toBe(0);
    expect(logger.warn).toHaveBeenCalledTimes(3);
  });

  it('fails closed on revocation markers, getAndDelete, and deletes', async () => {
    await expect(storage.get('revoked-sessions-before-u1')).rejects.toThrow('redis down');
    await expect(storage.set('revoked-sessions-before-u1', '1', 60)).rejects.toThrow('redis down');
    await expect(storage.getAndDelete('oauth-state-1')).rejects.toThrow('redis down');
    await expect(storage.delete('session-token')).rejects.toThrow('redis down');
  });
});
