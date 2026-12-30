import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../config/env.schema';
import { GcraRedisStore } from './gcra-redis.store';
import { RATE_LIMIT_POLICIES } from './rate-limit.types';

describe('GcraRedisStore against a real Redis', () => {
  const config = {
    get: () => process.env.REDIS_URL ?? 'redis://localhost:6379',
  } as unknown as ConfigService<EnvConfig, true>;
  const store = new GcraRedisStore(config);

  beforeAll(async () => {
    // Until its own connection is ready the store answers from memory and marks itself degraded.
    for (let i = 0; i < 40; i++) {
      const decision = await store.consume(RATE_LIMIT_POLICIES.apiIpBackstop, randomUUID());
      if (!decision.degraded) return;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('GcraRedisStore never connected to Redis');
  }, 15_000);

  afterAll(() => store.onModuleDestroy());

  it('allows exactly the burst under parallel load', async () => {
    const policy = { ...RATE_LIMIT_POLICIES.apiOrgDefault, limit: 60, burst: 50 };
    const subject = randomUUID();
    const decisions = await Promise.all(
      Array.from({ length: 200 }, () => store.consume(policy, subject)),
    );
    const allowed = decisions.filter((d) => d.allowed).length;
    // One token refills per second, so a slow CI run may admit one or two extra.
    expect(allowed).toBeGreaterThanOrEqual(50);
    expect(allowed).toBeLessThanOrEqual(52);
    expect(decisions.some((d) => d.degraded)).toBe(false);
  });

  it('charges cost units and reports a retry delay once exhausted', async () => {
    const policy = { ...RATE_LIMIT_POLICIES.submissionDispatch, limit: 20, burst: 20 };
    const subject = randomUUID();
    for (let i = 0; i < 4; i++) {
      expect((await store.consume(policy, subject, 5)).allowed).toBe(true);
    }
    const rejected = await store.consume(policy, subject, 5);
    expect(rejected.allowed).toBe(false);
    expect(rejected.retryAfterSeconds).toBeGreaterThan(0);
  });
});
