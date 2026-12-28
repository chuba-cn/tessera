import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest, AuthSession } from '../auth.types';

export const CurrentSession = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthSession => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();

    if (!request.authSession) {
      throw new Error('CurrentSession used on a route without SessionGuard');
    }
    return request.authSession;
  },
);
