import { type ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { of } from 'rxjs';
import type { WideEventService } from '../common/wide-event/wide-event.service';
import type { GcraRedisStore } from './gcra-redis.store';
import { IdentityRateLimitInterceptor } from './identity-rate-limit.interceptor';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimitService } from './rate-limit.service';
import {
  RATE_LIMIT_METADATA_KEY,
  RATE_LIMIT_POLICIES,
  SKIP_RATE_LIMIT_METADATA_KEY,
} from './rate-limit.types';

function makeRes() {
  const headers: Record<string, string> = {};
  const res = {
    getHeader: jest.fn((name: string) => headers[name.toLowerCase()]),
    setHeader: jest.fn((name: string, value: string) => {
      headers[name.toLowerCase()] = value;
    }),
  } as unknown as Response;
  return { res, headers };
}

function makeCtx(req: Record<string, unknown>, res: Response): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
}

describe('RateLimitGuard + IdentityRateLimitInterceptor + RateLimitService', () => {
  it('emits standard IETF RateLimit-Policy, RateLimit, and Retry-After headers and enriches wideEvent on 429', async () => {
    const store = {
      consume: jest.fn().mockResolvedValueOnce({
        allowed: false,
        policyName: 'api-ip',
        scope: 'ip',
        limit: 300,
        burst: 300,
        windowSeconds: 60,
        remaining: 0,
        resetAfterSeconds: 60,
        retryAfterSeconds: 4,
        degraded: false,
      }),
    } as unknown as GcraRedisStore;
    const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
    const service = new RateLimitService(store, wideEvent);
    const reflector = {
      getAllAndOverride: jest.fn((key: string) =>
        key === SKIP_RATE_LIMIT_METADATA_KEY ? false : undefined,
      ),
    } as unknown as Reflector;
    const guard = new RateLimitGuard(reflector, service);
    const { res, headers } = makeRes();

    let caught: unknown;
    try {
      await guard.canActivate(
        makeCtx({ ip: '10.0.0.1', headers: { 'cf-connecting-ip': '203.0.113.7' } }, res),
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(headers['ratelimit-policy']).toBe('"api-ip";q=300;w=60');
    expect(headers.ratelimit).toBe('"api-ip";r=0;t=60');
    expect(headers['retry-after']).toBe('4');
    expect(wideEvent.enrich).toHaveBeenCalledWith(
      expect.objectContaining({
        rateLimited: true,
        rateLimit: expect.objectContaining({ policy: 'api-ip', scope: 'ip', retryAfterSec: 4 }),
      }),
    );
  });

  it('runs post-auth verified orgId limiting in IdentityRateLimitInterceptor and appends IETF headers', async () => {
    const store = {
      consume: jest.fn().mockResolvedValueOnce({
        allowed: true,
        policyName: 'api-org',
        scope: 'org',
        limit: 300,
        burst: 100,
        windowSeconds: 60,
        remaining: 99,
        resetAfterSeconds: 1,
        retryAfterSeconds: 0,
        degraded: false,
      }),
    } as unknown as GcraRedisStore;
    const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
    const service = new RateLimitService(store, wideEvent);
    const reflector = {
      getAllAndOverride: jest.fn((key: string) =>
        key === RATE_LIMIT_METADATA_KEY ? undefined : false,
      ),
    } as unknown as Reflector;
    const interceptor = new IdentityRateLimitInterceptor(reflector, service);
    const { res, headers } = makeRes();
    headers['ratelimit-policy'] = '"api-ip";q=300;w=60';
    headers.ratelimit = '"api-ip";r=299;t=1';

    await interceptor.intercept(
      makeCtx({ orgMembership: { orgId: 'org-123' }, authSession: { user: { id: 'u-1' } } }, res),
      { handle: () => of('ok') },
    );

    expect(store.consume).toHaveBeenCalledWith(
      RATE_LIMIT_POLICIES.apiOrgDefault,
      'org-123',
      undefined,
    );
    expect(headers['ratelimit-policy']).toBe('"api-ip";q=300;w=60, "api-org";q=300;w=60');
    expect(headers.ratelimit).toBe('"api-ip";r=299;t=1, "api-org";r=99;t=1');
  });

  it('assertNotPenalized uses cost=0 peek, records degraded state, and rejects penalized callers with 429 + Retry-After', async () => {
    const store = {
      consume: jest.fn().mockResolvedValueOnce({
        allowed: false,
        policyName: 'invite-redeem-fail',
        scope: 'ip',
        limit: 10,
        burst: 10,
        windowSeconds: 60,
        remaining: 0,
        resetAfterSeconds: 60,
        retryAfterSeconds: 6,
        degraded: true,
      }),
    } as unknown as GcraRedisStore;
    const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
    const service = new RateLimitService(store, wideEvent);
    const { res, headers } = makeRes();

    await expect(
      service.assertNotPenalized(RATE_LIMIT_POLICIES.inviteRedeemFail, '203.0.113.7', res),
    ).rejects.toBeInstanceOf(HttpException);

    expect(store.consume).toHaveBeenCalledWith(
      RATE_LIMIT_POLICIES.inviteRedeemFail,
      '203.0.113.7',
      0,
    );
    expect(headers['retry-after']).toBe('6');
    expect(wideEvent.enrich).toHaveBeenCalledWith({ rateLimitDegraded: true });
  });
});
