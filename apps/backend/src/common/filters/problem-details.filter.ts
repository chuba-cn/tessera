import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { Response } from 'express';

interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  requestId: string;
  [extension: string]: unknown;
}

// Terminus's HealthCheckService.check() throws an HttpException whose response body IS the
// health check result ({status, info, error, details}), not error text — reshaping it into a
// generic Problem Details body would discard exactly the per-check detail /health exists to
// report. Filters only get ArgumentsHost (no getHandler()/getClass()), so unlike
// EnvelopeInterceptor's @SkipEnvelope() this can't be a metadata-driven skip — detect by shape.
function isHealthCheckResult(
  body: unknown,
): body is { status: string; info: unknown; error: unknown; details: unknown } {
  return (
    typeof body === 'object' &&
    body !== null &&
    'status' in body &&
    'info' in body &&
    'error' in body &&
    'details' in body
  );
}

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest();

    const isHttpException = exception instanceof HttpException;
    const status = isHttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const body = isHttpException ? exception.getResponse() : undefined;

    if (isHealthCheckResult(body)) {
      response.status(status).json(body);
      return;
    }

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      // Replacing Nest's default filter also replaced its logging — without this, every
      // unhandled 500 produces a bland client response and zero server-side trace to debug from.
      this.logger.error(
        isHttpException ? exception.message : exception,
        (exception as Error)?.stack,
      );
      Sentry.captureException(exception, {
        mechanism: { handled: false, type: 'problem_details_filter' },
      });
    }

    const detail =
      typeof body === 'string'
        ? body
        : ((body as { message?: string | string[] } | undefined)?.message ?? undefined);

    const problem: ProblemDetails = {
      type: 'about:blank',
      title: STATUS_CODES[status] ?? 'Error',
      status,
      detail: Array.isArray(detail) ? detail.join('; ') : detail,
      instance: request.url,
      requestId: request.id ?? randomUUID(),
      ...(typeof body === 'object' && body !== null && 'issues' in body
        ? { issues: (body as { issues?: unknown }).issues }
        : {}),
    };

    response.status(status).type('application/problem+json').json(problem);
  }
}
