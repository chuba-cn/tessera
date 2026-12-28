import type { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { EnvConfig } from '../config/env.schema';
import { GcraRedisStore } from './gcra-redis.store';
import type { RateLimitPolicy } from './rate-limit.types';

const mockRedisInstance = {
  on: jest.fn(),
  defineCommand: jest.fn(),
  gcraConsume: jest.fn(),
  disconnect: jest.fn(),
};

jest.mock('ioredis', () => jest.fn().mockImplementation(() => mockRedisInstance));

function makeConfig(): ConfigService<EnvConfig, true> {
  return { get: jest.fn(() => 'redis://localhost:6379') } as unknown as ConfigService<
    EnvConfig,
    true
  >;
}

describe('GcraRedisStore', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const policy: RateLimitPolicy = {
    name: 'test-policy',
    scope: 'ip',
    limit: 10,
    burst: 2,
    windowSeconds: 60,
    onStoreError: 'fallback-memory',
  };

  it('executes atomic Redis Lua GCRA and converts ms to ceiling seconds', async () => {
    mockRedisInstance.gcraConsume.mockResolvedValueOnce([1, 1, 6_000, 0]);
    const store = new GcraRedisStore(makeConfig());

    const decision = await store.consume(policy, '203.0.113.7');
    expect(Redis).toHaveBeenCalledWith(
      'redis://localhost:6379',
      expect.objectContaining({ enableOfflineQueue: false, maxRetriesPerRequest: 1 }),
    );
    expect(decision).toEqual({
      allowed: true,
      policyName: 'test-policy',
      scope: 'ip',
      limit: 10,
      burst: 2,
      windowSeconds: 60,
      remaining: 1,
      resetAfterSeconds: 6,
      retryAfterSeconds: 0,
      degraded: false,
    });
  });

  it('opens circuit breaker after 3 Redis errors and enforces exact in-memory GCRA fallback', async () => {
    mockRedisInstance.gcraConsume.mockRejectedValue(new Error('connection refused'));
    const store = new GcraRedisStore(makeConfig());

    const r1 = await store.consume(policy, '203.0.113.9');
    const r2 = await store.consume(policy, '203.0.113.9');
    const r3 = await store.consume(policy, '203.0.113.9');
    const r4 = await store.consume(policy, '203.0.113.9');

    expect(r1.allowed).toBe(true);
    expect(r1.degraded).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(r4.allowed).toBe(false);
    // Circuit opened on 3rd failure, so 4th call did not hit Redis again.
    expect(mockRedisInstance.gcraConsume).toHaveBeenCalledTimes(3);
  });

  it('supports fail-open and fail-closed policies during Redis outages', async () => {
    mockRedisInstance.gcraConsume.mockRejectedValue(new Error('timeout'));
    const store = new GcraRedisStore(makeConfig());

    const open = await store.consume({ ...policy, onStoreError: 'fail-open' }, '1.1.1.1');
    expect(open.allowed).toBe(true);
    expect(open.degraded).toBe(true);

    const closed = await store.consume({ ...policy, onStoreError: 'fail-closed' }, '1.1.1.1');
    expect(closed.allowed).toBe(false);
    expect(closed.retryAfterSeconds).toBe(5);
    expect(closed.degraded).toBe(true);
  });
});
