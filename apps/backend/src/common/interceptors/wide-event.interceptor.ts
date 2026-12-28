import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { catchError, finalize, Observable, tap } from 'rxjs';
import { attachWideEventToActiveSpan } from '../wide-event/span-attributes';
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
    let errorStatus: number | undefined;

    return next.handle().pipe(
      tap(() => {
        outcome = 'success';
      }),
      catchError((err) => {
        outcome = 'error';
        errorStatus =
          err instanceof HttpException ? err.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
        this.wideEvent.enrich({
          statusCode: errorStatus,
          error: {
            type: err instanceof Error ? err.constructor.name : 'UnknownError',
            message: err instanceof Error ? err.message : String(err),
          },
        });
        throw err;
      }),
      finalize(() => {
        const finalStatus = outcome === 'success' ? response.statusCode : errorStatus;
        if (outcome === 'success') {
          this.wideEvent.enrich({ statusCode: response.statusCode, outcome });
        } else {
          this.wideEvent.enrich({ outcome });
        }
        this.wideEvent.enrich({ durationMs: Date.now() - start });

        const event = this.wideEvent.get();
        if (this.wideEvent.markLogged()) {
          if (typeof finalStatus === 'number' && finalStatus >= HttpStatus.INTERNAL_SERVER_ERROR) {
            this.logger.error(event, 'request completed');
          } else {
            this.logger.info(event, 'request completed');
          }
          attachWideEventToActiveSpan(event);
        }
      }),
    );
  }
}
