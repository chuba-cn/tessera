import type { CallHandler, ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { of } from 'rxjs';
import { EnvelopeInterceptor } from './envelope.interceptor';

function fakeContext(): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({}) }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}

function fakeCallHandler(returnValue: unknown): CallHandler {
  return { handle: () => of(returnValue) };
}

describe('EnvelopeInterceptor', () => {
  it('wraps the handler result in { data, meta } when not skipped', (done) => {
    const reflector = { getAllAndOverride: () => false } as unknown as Reflector;
    const interceptor = new EnvelopeInterceptor(reflector);

    interceptor.intercept(fakeContext(), fakeCallHandler({ id: '1' })).subscribe((result) => {
      expect(result).toEqual({ data: { id: '1' }, meta: { requestId: expect.any(String) } });
      done();
    });
  });

  it('passes the handler result through unwrapped when @SkipEnvelope() is set', (done) => {
    const reflector = { getAllAndOverride: () => true } as unknown as Reflector;
    const interceptor = new EnvelopeInterceptor(reflector);

    interceptor.intercept(fakeContext(), fakeCallHandler({ status: 'ok' })).subscribe((result) => {
      expect(result).toEqual({ status: 'ok' });
      done();
    });
  });
});
