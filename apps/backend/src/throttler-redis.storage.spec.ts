import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { EnvConfig } from './config/env.schema';
import { ThrottlerRedisStorage } from './throttler-redis.storage';

const mockRedisInstance = {
  on: jest.fn(),
  defineCommand: jest.fn(),
  incrementThrottle: jest.fn(),
  disconnect: jest.fn(),
};

jest.mock('ioredis', () => {
  return jest.fn().mockImplementation(() => mockRedisInstance);
});

function fakeConfigService(): ConfigService<EnvConfig, true> {
  return { get: jest.fn(() => 'redis://localhost:6379') } as unknown as ConfigService<
    EnvConfig,
    true
  >;
}

describe('ThrottlerRedisStorage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('converts pttl from milliseconds to seconds', async () => {
    mockRedisInstance.incrementThrottle.mockResolvedValue([1, 5000]);
    const storage = new ThrottlerRedisStorage(fakeConfigService());

    const result = await storage.increment('key', 60_000, 10, 0, 'default');

    expect(result.timeToExpire).toBe(5);
  });

  it('marks isBlocked true only once totalHits exceeds the limit', async () => {
    mockRedisInstance.incrementThrottle.mockResolvedValue([11, 60_000]);
    const storage = new ThrottlerRedisStorage(fakeConfigService());

    const result = await storage.increment('key', 60_000, 10, 0, 'default');

    expect(result.isBlocked).toBe(true);
    expect(result.timeToBlockExpire).toBe(60);
  });

  it('does not block when totalHits is exactly at the limit', async () => {
    mockRedisInstance.incrementThrottle.mockResolvedValue([10, 60_000]);
    const storage = new ThrottlerRedisStorage(fakeConfigService());

    const result = await storage.increment('key', 60_000, 10, 0, 'default');

    expect(result.isBlocked).toBe(false);
  });

  it('constructs the Redis client with options that make it fail fast instead of queuing or retrying for a long time against an unreachable Redis', () => {
    const storage = new ThrottlerRedisStorage(fakeConfigService());
    expect(storage).toBeDefined();

    expect(Redis).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
        commandTimeout: expect.any(Number),
      }),
    );
  });

  it('fails open when Redis is unreachable, instead of throwing', async () => {
    mockRedisInstance.incrementThrottle.mockRejectedValue(new Error('connection refused'));
    const storage = new ThrottlerRedisStorage(fakeConfigService());

    const result = await storage.increment('key', 60_000, 10, 0, 'default');

    expect(result).toEqual({
      totalHits: 0,
      timeToExpire: 0,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
  });
});
