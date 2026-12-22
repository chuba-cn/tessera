import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WideEventService } from '../../common/wide-event/wide-event.service';
import { type AuthenticatedRequest, ORG_ROLES, type OrgRole } from '../auth.types';
import { BetterAuthService } from '../better-auth.service';
import { REQUIRE_ORG_ROLES_KEY } from '../decorators/require-org-roles.decorator';

function isOrgRole(value: string): value is OrgRole {
  return (ORG_ROLES as readonly string[]).includes(value);
}

@Injectable()
export class OrgMemberGuard implements CanActivate {
  constructor(
    private readonly betterAuth: BetterAuthService,
    private readonly reflector: Reflector,
    private readonly wideEvent: WideEventService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authSession = request.authSession;
    if (!authSession) {
      throw new UnauthorizedException('Authentication required');
    }

    const rawOrgId = request.params?.orgId;
    const orgId = typeof rawOrgId === 'string' ? rawOrgId.trim() : '';
    if (!orgId) {
      throw new ForbiddenException('Missing organization scope');
    }

    const membership = await this.betterAuth.findOrgMembership(orgId, authSession.user.id);
    if (!membership || !isOrgRole(membership.role)) {
      throw new ForbiddenException('You do not have access to this organization');
    }

    const allowedRoles = this.reflector.getAllAndOverride<OrgRole[]>(REQUIRE_ORG_ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // Fail closed: omitting @RequireOrgRoles would otherwise admit billing_admin onto
    // candidate/proctoring routes, violating NDPA data minimization.
    if (!allowedRoles || allowedRoles.length === 0) {
      throw new Error('OrgMemberGuard used on a route without @RequireOrgRoles(...)');
    }

    if (!allowedRoles.includes(membership.role)) {
      throw new ForbiddenException(
        `Requires one of organization roles: ${allowedRoles.join(', ')}`,
      );
    }

    request.orgMembership = { orgId, role: membership.role };
    this.wideEvent.enrich({ org: { id: orgId } });
    return true;
  }
}
