import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { trace } from '@opentelemetry/api';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { catchError, finalize, Observable, tap } from 'rxjs';
import { WideEventService } from '../wide-event/wide-event.service';

@Injectable()
export class WideEventInterceptor implements NestInterceptor {
  constructor(
    private readonly wideEvent: WideEventService,
    @InjectPinoLogger(WideEventInterceptor.name)
    private readonly logger: PinoLogger,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const start = Date.now();
    const response = context.switchToHttp().getResponse();
    let outcome: 'success' | 'error' = 'success';

    return next.handle().pipe(
      tap(() => {
        outcome = 'success';
      }),
      catchError((err) => {
        outcome = 'error';
        const status =
          err instanceof HttpException ? err.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
        this.wideEvent.enrich({
          statusCode: status,
          error: {
            type: err instanceof Error ? err.constructor.name : 'UnknownError',
            message: err instanceof Error ? err.message : String(err),
          },
        });
        throw err;
      }),
      finalize(() => {
        if (outcome === 'success') {
          this.wideEvent.enrich({ statusCode: response.statusCode, outcome });
        } else {
          this.wideEvent.enrich({ outcome });
        }
        this.wideEvent.enrich({ durationMs: Date.now() - start });

        const event = this.wideEvent.get();
        if (this.wideEvent.markLogged()) {
          this.logger.info(event, 'request completed');
        }

        const span = trace.getActiveSpan();
        if (span) {
          for (const [key, value] of Object.entries(event)) {
            if (
              typeof value === 'string' ||
              typeof value === 'number' ||
              typeof value === 'boolean'
            ) {
              span.setAttribute(`wide_event.${key}`, value);
            }
          }
        }
      }),
    );
  }
}
