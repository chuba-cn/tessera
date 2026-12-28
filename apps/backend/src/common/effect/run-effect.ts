import type { HttpException } from '@nestjs/common';
import { Cause, Effect, Exit, Result } from 'effect';

/**
 * Runs an Effect program whose dependencies have already been provided (`R = never`) at a
 * NestJS service-method boundary.
 *
 * Expected typed failures (`E`) are translated via `mapError` into a NestJS `HttpException`,
 * which `ProblemDetailsFilter` formats as RFC 9457 Problem Details (and does not report to Sentry
 * for 4xx statuses). Unexpected defects (`Effect.die`, uncaught throws, interruptions) bypass
 * `mapError` and re-throw the underlying cause so `ProblemDetailsFilter` logs them at `error`
 * level, returns 500, and reports them to Sentry.
 */
export async function runEffect<A, E>(
  program: Effect.Effect<A, E, never>,
  mapError: (error: E) => HttpException,
): Promise<A> {
  const exit = await Effect.runPromiseExit(program);

  if (Exit.isSuccess(exit)) {
    return exit.value;
  }

  const expectedError = Cause.findError(exit.cause);

  if (Result.isSuccess(expectedError)) {
    throw mapError(expectedError.success);
  }

  throw Cause.squash(exit.cause);
}
