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
        limit: 3000,
        burst: 1000,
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
    expect(headers['ratelimit-policy']).toBe('"api-ip";q=3000;w=60');
    expect(headers.ratelimit).toBe('"api-ip";r=0;t=60');
    expect(headers['retry-after']).toBe('4');
    expect(wideEvent.enrich).toHaveBeenCalledWith(
      expect.objectContaining({
        rateLimited: true,
        rateLimit: expect.objectContaining({ policy: 'api-ip', scope: 'ip', retryAfterSec: 4 }),
      }),
    );
  });

  it('charges the user budget first, then the org budget, and appends IETF headers', async () => {
    const decision = (policyName: string, scope: string, limit: number, remaining: number) => ({
      allowed: true,
      policyName,
      scope,
      limit,
      burst: limit,
      windowSeconds: 60,
      remaining,
      resetAfterSeconds: 1,
      retryAfterSeconds: 0,
      degraded: false,
    });
    const store = {
      consume: jest
        .fn()
        .mockResolvedValueOnce(decision('api-user', 'user', 120, 39))
        .mockResolvedValueOnce(decision('api-org', 'org', 3000, 599)),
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
    headers['ratelimit-policy'] = '"api-ip";q=3000;w=60';
    headers.ratelimit = '"api-ip";r=999;t=1';

    await interceptor.intercept(
      makeCtx({ orgMembership: { orgId: 'org-123' }, authSession: { user: { id: 'u-1' } } }, res),
      { handle: () => of('ok') },
    );

    expect((store.consume as jest.Mock).mock.calls).toEqual([
      [RATE_LIMIT_POLICIES.apiUserDefault, 'u-1', undefined],
      [RATE_LIMIT_POLICIES.apiOrgDefault, 'org-123', undefined],
    ]);
    expect(headers['ratelimit-policy']).toBe(
      '"api-ip";q=3000;w=60, "api-user";q=120;w=60, "api-org";q=3000;w=60',
    );
    expect(headers.ratelimit).toBe('"api-ip";r=999;t=1, "api-user";r=39;t=1, "api-org";r=599;t=1');
  });

  it('does not charge the org budget when the user is already over their own', async () => {
    const store = {
      consume: jest.fn().mockResolvedValueOnce({
        allowed: false,
        policyName: 'api-user',
        scope: 'user',
        limit: 120,
        burst: 40,
        windowSeconds: 60,
        remaining: 0,
        resetAfterSeconds: 20,
        retryAfterSeconds: 1,
        degraded: false,
      }),
    } as unknown as GcraRedisStore;
    const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
    const reflector = { getAllAndOverride: jest.fn() } as unknown as Reflector;
    const interceptor = new IdentityRateLimitInterceptor(
      reflector,
      new RateLimitService(store, wideEvent),
    );
    const { res } = makeRes();

    await expect(
      interceptor.intercept(
        makeCtx({ orgMembership: { orgId: 'org-123' }, authSession: { user: { id: 'u-1' } } }, res),
        { handle: () => of('ok') },
      ),
    ).rejects.toBeInstanceOf(HttpException);
    expect(store.consume).toHaveBeenCalledTimes(1);
  });

  it('keys attempt-scoped policies by attempt, so candidates behind one IP are independent', async () => {
    const store = {
      consume: jest.fn().mockResolvedValue({
        allowed: true,
        policyName: 'attempt-autosave',
        scope: 'attempt',
        limit: 60,
        burst: 20,
        windowSeconds: 60,
        remaining: 19,
        resetAfterSeconds: 1,
        retryAfterSeconds: 0,
        degraded: false,
      }),
    } as unknown as GcraRedisStore;
    const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
    const reflector = {
      getAllAndOverride: jest.fn((key: string) =>
        key === RATE_LIMIT_METADATA_KEY ? [RATE_LIMIT_POLICIES.attemptAutosave] : false,
      ),
    } as unknown as Reflector;
    const interceptor = new IdentityRateLimitInterceptor(
      reflector,
      new RateLimitService(store, wideEvent),
    );
    const { res } = makeRes();

    for (const attemptId of ['attempt-1', 'attempt-2']) {
      await interceptor.intercept(makeCtx({ candidateAttempt: { attemptId } }, res), {
        handle: () => of('ok'),
      });
    }

    expect((store.consume as jest.Mock).mock.calls.map((call) => call[1])).toEqual([
      'attempt-1',
      'attempt-2',
    ]);
  });
});
