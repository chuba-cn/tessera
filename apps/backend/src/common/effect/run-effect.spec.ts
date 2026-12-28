import { AsyncLocalStorage } from 'node:async_hooks';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  type Context,
  type ContextManager,
  context,
  ROOT_CONTEXT,
  type Span,
  trace,
} from '@opentelemetry/api';
import { Effect, Schema } from 'effect';
import { ClsService } from 'nestjs-cls';
import type { EnvConfig } from '../../config/env.schema';
import { WideEventService } from '../wide-event/wide-event.service';
import { runEffect } from './run-effect';

class ItemNotFoundError extends Schema.TaggedError<ItemNotFoundError>()('ItemNotFoundError', {
  id: Schema.NonEmptyString,
}) {}

class InvalidItemError extends Schema.TaggedError<InvalidItemError>()('InvalidItemError', {
  reason: Schema.NonEmptyString,
}) {}

type TestError = ItemNotFoundError | InvalidItemError;

function mapTestError(error: TestError) {
  switch (error._tag) {
    case 'ItemNotFoundError':
      return new NotFoundException(`Item "${error.id}" not found`);
    case 'InvalidItemError':
      return new BadRequestException(error.reason);
  }
}

// Standalone Jest tests do not load tracing.ts, so @opentelemetry/api defaults to a no-op
// ContextManager. Registering a minimal AsyncLocalStorage-backed manager lets this test prove
// OTel span context survives across Effect.gen and Effect.tryPromise the same way it does in prod.
function createAlsContextManager(): ContextManager {
  const storage = new AsyncLocalStorage<Context>();
  const manager: ContextManager = {
    active: () => storage.getStore() ?? ROOT_CONTEXT,
    with: (ctx, fn, thisArg, ...args) => storage.run(ctx, () => fn.apply(thisArg, args)),
    bind: (_ctx, target) => target,
    enable: () => manager,
    disable: () => manager,
  };

  return manager;
}

describe('runEffect', () => {
  it('resolves with the success value when the Effect succeeds', async () => {
    const program = Effect.gen(function* () {
      const a = yield* Effect.succeed(20);
      const b = yield* Effect.succeed(22);
      return a + b;
    });

    await expect(runEffect(program, mapTestError)).resolves.toBe(42);
  });

  it('maps an expected typed failure via mapError into an HttpException', async () => {
    const program: Effect.Effect<string, TestError> = Effect.fail(
      new ItemNotFoundError({ id: 'item-123' }),
    );

    await expect(runEffect(program, mapTestError)).rejects.toThrow(NotFoundException);
    await expect(runEffect(program, mapTestError)).rejects.toThrow('Item "item-123" not found');
  });

  it('bypasses mapError and throws the underlying Error on an Effect.die defect', async () => {
    const mapError = jest.fn(mapTestError);
    const boom = new Error('unexpected invariant violation');
    const program: Effect.Effect<string, TestError> = Effect.die(boom);

    await expect(runEffect(program, mapError)).rejects.toBe(boom);
    expect(mapError).not.toHaveBeenCalled();
  });

  it('preserves AsyncLocalStorage (ClsService / WideEventService) across Effect.gen and Effect.tryPromise', async () => {
    const als = new AsyncLocalStorage<Record<string, unknown>>();
    const cls = new ClsService(als);
    const fakeConfig = {
      get: () => 'test',
    } as unknown as ConfigService<EnvConfig, true>;
    const wideEvent = new WideEventService(cls, fakeConfig);

    await cls.run(async () => {
      wideEvent.enrich({ requestId: 'req-effect-1' });

      const program = Effect.gen(function* () {
        yield* Effect.sync(() => {
          wideEvent.enrich({ org: { id: 'org-42' } });
        });

        const value = yield* Effect.tryPromise({
          try: async () => {
            await new Promise((resolve) => setTimeout(resolve, 5));
            wideEvent.enrich({ org: { tier: 'enterprise' } });
            return 'ok';
          },
          catch: () => new InvalidItemError({ reason: 'async failure' }),
        });

        return value;
      });

      const result = await runEffect(program, mapTestError);
      expect(result).toBe('ok');
      expect(wideEvent.get()).toEqual({
        requestId: 'req-effect-1',
        org: { id: 'org-42', tier: 'enterprise' },
      });
    });
  });

  it('preserves the active OpenTelemetry span inside Effect.gen and Effect.tryPromise', async () => {
    context.setGlobalContextManager(createAlsContextManager());
    try {
      const fakeSpan = {
        spanContext: () => ({
          traceId: 'trace-1',
          spanId: 'span-1',
          traceFlags: 1,
        }),
      } as unknown as Span;

      const ctxWithSpan = trace.setSpan(context.active(), fakeSpan);

      await context.with(ctxWithSpan, async () => {
        const program = Effect.gen(function* () {
          const spanBefore = trace.getActiveSpan();
          const spanInsideAsync = yield* Effect.tryPromise({
            try: async () => {
              await new Promise((resolve) => setTimeout(resolve, 5));
              return trace.getActiveSpan();
            },
            catch: () => new InvalidItemError({ reason: 'async failure' }),
          });
          return { spanBefore, spanInsideAsync };
        });

        const { spanBefore, spanInsideAsync } = await runEffect(program, mapTestError);
        expect(spanBefore).toBe(fakeSpan);
        expect(spanInsideAsync).toBe(fakeSpan);
      });
    } finally {
      context.disable();
    }
  });
});
