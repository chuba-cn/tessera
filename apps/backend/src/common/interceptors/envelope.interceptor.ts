import { randomUUID } from 'node:crypto';
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, type Observable } from 'rxjs';
import { SKIP_ENVELOPE } from '../decorators/skip-envelope.decorator';

export interface Envelope<T> {
  data: T;
  meta: { requestId: string; [key: string]: unknown };
}

@Injectable()
export class EnvelopeInterceptor<T> implements NestInterceptor<T, Envelope<T> | T> {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler<T>): Observable<Envelope<T> | T> {
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_ENVELOPE, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest();

    return next.handle().pipe(
      map((data) => {
        if (skip) return data;
        return {
          data,
          meta: { requestId: request.id ?? randomUUID() },
        };
      }),
    );
  }
}
