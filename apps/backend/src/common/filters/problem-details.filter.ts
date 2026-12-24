import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { Response } from 'express';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { attachWideEventToActiveSpan } from '../wide-event/span-attributes';
import { WideEventService } from '../wide-event/wide-event.service';

interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  requestId: string;
  [extension: string]: unknown;
}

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
  constructor(
    private readonly wideEvent: WideEventService,
    @InjectPinoLogger(ProblemDetailsFilter.name)
    private readonly wideEventLogger: PinoLogger,
  ) {}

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
      this.wideEvent.enrich({
        error: {
          type: exception instanceof Error ? exception.constructor.name : 'UnknownError',
          message: exception instanceof Error ? exception.message : String(exception),
        },
      });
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
      instance: request.path ?? request.url,
      requestId: request.id ?? randomUUID(),
      ...(typeof body === 'object' && body !== null && 'issues' in body
        ? { issues: (body as { issues?: unknown }).issues }
        : {}),
    };

    response.status(status).type('application/problem+json').json(problem);

    if (this.wideEvent.markLogged()) {
      const event = this.wideEvent.get();
      const startedAt =
        typeof event.timestamp === 'string' ? Date.parse(event.timestamp) : undefined;
      this.wideEvent.enrich({
        statusCode: status,
        outcome: 'error',
        ...(startedAt !== undefined ? { durationMs: Date.now() - startedAt } : {}),
      });
      const finalEvent = this.wideEvent.get();
      if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.wideEventLogger.error(finalEvent, 'request completed');
      } else {
        this.wideEventLogger.info(finalEvent, 'request completed');
      }
      attachWideEventToActiveSpan(finalEvent);
    }
  }
}
