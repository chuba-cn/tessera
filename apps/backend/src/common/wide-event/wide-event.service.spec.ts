import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { ClsService } from 'nestjs-cls';
import type { EnvConfig } from '../../config/env.schema';
import { WideEventService } from './wide-event.service';

function fakeConfigService(nodeEnv: EnvConfig['NODE_ENV']): ConfigService<EnvConfig, true> {
  return {
    get: (key: string) => {
      if (key === 'NODE_ENV') return nodeEnv;
      throw new Error(`fakeConfigService was not set up to answer for "${key}"`);
    },
  } as unknown as ConfigService<EnvConfig, true>;
}

function fakeClsService(active = true): ClsService & { store: Record<string, unknown> } {
  const store: Record<string, unknown> = {};
  return {
    store,
    isActive: () => active,
    get: (key: string) => store[key],
    set: (key: string, value: unknown) => {
      store[key] = value;
    },
  } as unknown as ClsService & { store: Record<string, unknown> };
}

describe('WideEventService.enrich() denylist guard', () => {
  it('merges a clean patch without throwing or stripping anything', () => {
    const cls = fakeClsService();
    const service = new WideEventService(cls, fakeConfigService('test'));

    service.enrich({ candidate: { id: 'candidate-123' }, statusCode: 200 });

    expect(service.get()).toEqual({
      candidate: { id: 'candidate-123' },
      statusCode: 200,
    });
  });

  it.each(['development', 'test', 'staging'] as const)(
    'throws on a flat denied field when NODE_ENV is %s, and does not merge it',
    (nodeEnv) => {
      const cls = fakeClsService();
      const service = new WideEventService(cls, fakeConfigService(nodeEnv));

      expect(() => service.enrich({ email: 'candidate@example.com' })).toThrow(/email/);
      expect(service.get()).toEqual({});
    },
  );

  it('throws with the correct dotted path for a denied field nested inside an object', () => {
    const cls = fakeClsService();
    const service = new WideEventService(cls, fakeConfigService('development'));

    expect(() =>
      service.enrich({
        candidate: { id: 'candidate-123', bvn: '00000000000' },
      }),
    ).toThrow(/candidate\.bvn/);
  });

  it('throws with the correct dotted path for a denied field nested inside an array', () => {
    const cls = fakeClsService();
    const service = new WideEventService(cls, fakeConfigService('development'));

    expect(() => service.enrich({ events: [{ ok: true }, { faceMatchScore: 0.94 }] })).toThrow(
      /events\.1\.faceMatchScore/,
    );
  });

  it('strips the denied field and logs a warning instead of throwing when NODE_ENV is production', () => {
    const cls = fakeClsService();
    const service = new WideEventService(cls, fakeConfigService('production'));
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    expect(() =>
      service.enrich({
        candidate: { id: 'candidate-123', nin: '00000000000' },
      }),
    ).not.toThrow();

    expect(service.get()).toEqual({ candidate: { id: 'candidate-123' } });
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('candidate.nin'));

    warnSpy.mockRestore();
  });

  it.each([
    ['Email', 'candidate@example.com'],
    ['emailAddress', 'candidate@example.com'],
    ['user_email', 'candidate@example.com'],
    ['face_image', 'data:image/png;base64,...'],
    ['candidatePhoneNumber', '+2340000000'],
    ['candidateNin', '00000000000'],
    ['user_bvn', '00000000000'],
  ])('catches the near-miss variant "%s", not just the exact denied name', (key, value) => {
    const cls = fakeClsService();
    const service = new WideEventService(cls, fakeConfigService('development'));

    expect(() => service.enrich({ [key]: value })).toThrow();
  });

  it('catches a near-miss variant nested inside an object, snake_case included', () => {
    const cls = fakeClsService();
    const service = new WideEventService(cls, fakeConfigService('development'));

    expect(() =>
      service.enrich({
        candidate: { id: 'candidate-123', face_image: 'data:...' },
      }),
    ).toThrow(/candidate\.face_image/);
  });

  it('preserves earlier enrichments instead of overwriting them on a later call', () => {
    const cls = fakeClsService();
    const service = new WideEventService(cls, fakeConfigService('test'));

    service.enrich({ requestId: 'req-1' });
    service.enrich({ statusCode: 200 });

    expect(service.get()).toEqual({ requestId: 'req-1', statusCode: 200 });
  });

  it('deep-merges nested plain objects instead of wiping sibling keys on a later call', () => {
    const cls = fakeClsService();
    const service = new WideEventService(cls, fakeConfigService('test'));

    service.enrich({ org: { id: 'org-1', tier: 'enterprise' } });
    service.enrich({ org: { creditsRemaining: 42 } });

    expect(service.get()).toEqual({
      org: { id: 'org-1', tier: 'enterprise', creditsRemaining: 42 },
    });
  });
});

describe('WideEventService.markLogged()', () => {
  it('returns true the first time it is called for a request', () => {
    const cls = fakeClsService();
    const service = new WideEventService(cls, fakeConfigService('test'));

    expect(service.markLogged()).toBe(true);
  });

  it('returns false on every call after the first, for the same request', () => {
    const cls = fakeClsService();
    const service = new WideEventService(cls, fakeConfigService('test'));

    service.markLogged();

    expect(service.markLogged()).toBe(false);
    expect(service.markLogged()).toBe(false);
  });

  it('returns true independently for a different request, since it reads a per-request store', () => {
    const firstRequest = fakeClsService();
    const secondRequest = fakeClsService();
    const serviceForFirst = new WideEventService(firstRequest, fakeConfigService('test'));
    const serviceForSecond = new WideEventService(secondRequest, fakeConfigService('test'));

    serviceForFirst.markLogged();

    expect(serviceForSecond.markLogged()).toBe(true);
  });
});

describe('WideEventService when CLS is inactive', () => {
  it('enrich() is a no-op on a clean patch without throwing or writing to CLS', () => {
    const cls = fakeClsService(false);
    const service = new WideEventService(cls, fakeConfigService('test'));

    expect(() => service.enrich({ statusCode: 500 })).not.toThrow();
    expect(cls.store).toEqual({});
  });

  it('enrich() still enforces the denylist in non-production even when CLS is inactive', () => {
    const cls = fakeClsService(false);
    const service = new WideEventService(cls, fakeConfigService('development'));

    expect(() => service.enrich({ email: 'candidate@example.com' })).toThrow(/email/);
    expect(cls.store).toEqual({});
  });

  it('get() returns an empty object without reading CLS', () => {
    const cls = fakeClsService(false);
    const service = new WideEventService(cls, fakeConfigService('test'));

    expect(service.get()).toEqual({});
  });

  it('markLogged() returns true without writing to CLS', () => {
    const cls = fakeClsService(false);
    const service = new WideEventService(cls, fakeConfigService('test'));

    expect(service.markLogged()).toBe(true);
    expect(cls.store).toEqual({});
  });
});
