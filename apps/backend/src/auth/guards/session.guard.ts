import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { isAPIError } from 'better-auth/api';
import { fromNodeHeaders } from 'better-auth/node';
import { WideEventService } from '../../common/wide-event/wide-event.service';
import type { AuthenticatedRequest } from '../auth.types';
import { BetterAuthService } from '../better-auth.service';

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly betterAuth: BetterAuthService,
    private readonly wideEvent: WideEventService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    let result: Awaited<ReturnType<BetterAuthService['auth']['api']['getSession']>>;
    try {
      result = await this.betterAuth.auth.api.getSession({
        headers: fromNodeHeaders(request.headers),
      });
    } catch (err) {
      // Better-Auth throws a 401 APIError if a session is concurrently revoked during refresh;
      // non-401 errors (e.g. Redis/Postgres outages) rethrow so they surface as 500 + Sentry.
      if (isAPIError(err) && err.statusCode === 401) {
        throw new UnauthorizedException('Authentication required');
      }
      throw err;
    }

    if (!result) {
      throw new UnauthorizedException('Authentication required');
    }

    request.authSession = {
      user: {
        id: result.user.id,
        email: result.user.email,
        name: result.user.name,
      },
      session: {
        id: result.session.id,
        activeOrganizationId: result.session.activeOrganizationId ?? null,
      },
    };

    this.wideEvent.enrich({
      userId: result.user.id,
      ...(result.session.activeOrganizationId
        ? { org: { id: result.session.activeOrganizationId } }
        : {}),
    });

    return true;
  }
}
