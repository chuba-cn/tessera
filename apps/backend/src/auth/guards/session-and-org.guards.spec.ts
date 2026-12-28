import { type ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { APIError } from 'better-auth/api';
import type { WideEventService } from '../../common/wide-event/wide-event.service';
import type { AuthenticatedRequest, OrgRole } from '../auth.types';
import type { BetterAuthService } from '../better-auth.service';
import { OrgMemberGuard } from './org-member.guard';
import { SessionGuard } from './session.guard';

function fakeContext(request: Partial<AuthenticatedRequest>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

describe('SessionGuard', () => {
  it('throws 401 when Better-Auth returns no session', async () => {
    const betterAuth = {
      auth: { api: { getSession: jest.fn().mockResolvedValue(null) } },
    } as unknown as BetterAuthService;
    const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
    const guard = new SessionGuard(betterAuth, wideEvent);

    await expect(guard.canActivate(fakeContext({ headers: {} }))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('maps Better-Auth 401 APIError to UnauthorizedException', async () => {
    const betterAuth = {
      auth: {
        api: {
          getSession: jest.fn().mockRejectedValue(
            new APIError('UNAUTHORIZED', {
              message: 'Failed to get session',
              code: 'FAILED_TO_GET_SESSION',
            }),
          ),
        },
      },
    } as unknown as BetterAuthService;
    const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
    const guard = new SessionGuard(betterAuth, wideEvent);

    await expect(guard.canActivate(fakeContext({ headers: {} }))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rethrows non-401 errors from Better-Auth so infrastructure failures stay 500', async () => {
    const outage = new Error('redis connection timeout');
    const betterAuth = {
      auth: { api: { getSession: jest.fn().mockRejectedValue(outage) } },
    } as unknown as BetterAuthService;
    const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
    const guard = new SessionGuard(betterAuth, wideEvent);

    await expect(guard.canActivate(fakeContext({ headers: {} }))).rejects.toThrow(outage);
  });

  it('attaches authSession and enriches wideEvent when session is valid', async () => {
    const betterAuth = {
      auth: {
        api: {
          getSession: jest.fn().mockResolvedValue({
            user: { id: 'user-1', email: 'ada@acme.test', name: 'Ada' },
            session: { id: 'sess-1', activeOrganizationId: 'org-1' },
          }),
        },
      },
    } as unknown as BetterAuthService;
    const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
    const req: Partial<AuthenticatedRequest> = { headers: { cookie: 'better-auth.session=abc' } };
    const guard = new SessionGuard(betterAuth, wideEvent);

    await expect(guard.canActivate(fakeContext(req))).resolves.toBe(true);
    expect(req.authSession?.user.id).toBe('user-1');
    expect(wideEvent.enrich).toHaveBeenCalledWith({
      userId: 'user-1',
      org: { id: 'org-1' },
    });
  });

  it('enriches wideEvent with userId only when activeOrganizationId is null', async () => {
    const betterAuth = {
      auth: {
        api: {
          getSession: jest.fn().mockResolvedValue({
            user: { id: 'user-1', email: 'ada@acme.test', name: 'Ada' },
            session: { id: 'sess-1', activeOrganizationId: null },
          }),
        },
      },
    } as unknown as BetterAuthService;
    const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
    const req: Partial<AuthenticatedRequest> = { headers: { cookie: 'better-auth.session=abc' } };
    const guard = new SessionGuard(betterAuth, wideEvent);

    await expect(guard.canActivate(fakeContext(req))).resolves.toBe(true);
    expect(req.authSession?.session.activeOrganizationId).toBeNull();
    expect(wideEvent.enrich).toHaveBeenCalledWith({ userId: 'user-1' });
  });
});

describe('OrgMemberGuard', () => {
  function makeGuard(membershipRole: string | null, allowedRoles?: OrgRole[]) {
    const findOrgMembership = jest
      .fn()
      .mockResolvedValue(membershipRole ? { role: membershipRole } : null);
    const betterAuth = { findOrgMembership } as unknown as BetterAuthService;
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(allowedRoles),
    } as unknown as Reflector;
    const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
    return {
      guard: new OrgMemberGuard(betterAuth, reflector, wideEvent),
      findOrgMembership,
      wideEvent,
    };
  }

  const authedReq = (
    paramsOrgId: string | string[] | undefined,
    activeOrgId: string | null = 'org-1',
  ): Partial<AuthenticatedRequest> => ({
    params: paramsOrgId === undefined ? {} : ({ orgId: paramsOrgId } as Record<string, string>),
    authSession: {
      user: { id: 'user-1', email: 'ada@acme.test', name: 'Ada' },
      session: { id: 'sess-1', activeOrganizationId: activeOrgId },
    },
  });

  it('throws 401 when request.authSession is missing', async () => {
    const { guard, findOrgMembership } = makeGuard('owner', ['owner']);
    await expect(guard.canActivate(fakeContext({ params: { orgId: 'org-1' } }))).rejects.toThrow(
      UnauthorizedException,
    );
    expect(findOrgMembership).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['whitespace-only', '   '],
    ['Express 5 array', ['org-1', 'org-2']],
  ])('throws 403 without querying Postgres when params.orgId is %s', async (_label, orgId) => {
    const { guard, findOrgMembership } = makeGuard('owner', ['owner']);
    await expect(guard.canActivate(fakeContext(authedReq(orgId)))).rejects.toThrow(
      ForbiddenException,
    );
    expect(findOrgMembership).not.toHaveBeenCalled();
  });

  it('blocks cross-org IDOR by checking params.orgId instead of activeOrganizationId', async () => {
    const { guard, findOrgMembership } = makeGuard(null, ['owner', 'admin', 'recruiter']);
    await expect(guard.canActivate(fakeContext(authedReq('org-2', 'org-1')))).rejects.toThrow(
      ForbiddenException,
    );
    expect(findOrgMembership).toHaveBeenCalledWith('org-2', 'user-1');
  });

  it('throws 403 when member.role is not a recognized Tessera role', async () => {
    const { guard } = makeGuard('member', ['owner', 'admin']);
    await expect(guard.canActivate(fakeContext(authedReq('org-1')))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each([
    ['omitted', undefined],
    ['empty', [] as OrgRole[]],
  ])('fails closed when @RequireOrgRoles metadata is %s', async (_label, roles) => {
    const { guard } = makeGuard('billing_admin', roles);
    await expect(guard.canActivate(fakeContext(authedReq('org-1')))).rejects.toThrow(
      /OrgMemberGuard used on a route without @RequireOrgRoles/,
    );
  });

  it('throws 403 when billing_admin calls a candidate-only route', async () => {
    const { guard } = makeGuard('billing_admin', ['owner', 'admin', 'recruiter']);
    await expect(guard.canActivate(fakeContext(authedReq('org-1')))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('throws 403 when recruiter calls a billing-only route', async () => {
    const { guard } = makeGuard('recruiter', ['owner', 'admin', 'billing_admin']);
    await expect(guard.canActivate(fakeContext(authedReq('org-1')))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('allows billing_admin on an entitlement-update route and enriches wideEvent', async () => {
    const { guard, wideEvent } = makeGuard('billing_admin', ['owner', 'admin', 'billing_admin']);
    const req = authedReq('org-1');

    await expect(guard.canActivate(fakeContext(req))).resolves.toBe(true);
    expect(req.orgMembership).toEqual({ orgId: 'org-1', role: 'billing_admin' });
    expect(wideEvent.enrich).toHaveBeenCalledWith({ org: { id: 'org-1' } });
  });

  it('enforces least-privilege boundaries for hiring_manager, coordinator, and compliance_officer', async () => {
    const auditGuard = makeGuard('compliance_officer', ['owner', 'admin', 'compliance_officer']);
    await expect(auditGuard.guard.canActivate(fakeContext(authedReq('org-1')))).resolves.toBe(true);

    const ssoBlocked = makeGuard('compliance_officer', ['owner', 'admin']);
    await expect(ssoBlocked.guard.canActivate(fakeContext(authedReq('org-1')))).rejects.toThrow(
      ForbiddenException,
    );

    const inviteAllowed = makeGuard('coordinator', [
      'owner',
      'admin',
      'hiring_manager',
      'recruiter',
      'coordinator',
    ]);
    await expect(inviteAllowed.guard.canActivate(fakeContext(authedReq('org-1')))).resolves.toBe(
      true,
    );

    const billingBlocked = makeGuard('coordinator', ['owner', 'admin', 'billing_admin']);
    await expect(billingBlocked.guard.canActivate(fakeContext(authedReq('org-1')))).rejects.toThrow(
      ForbiddenException,
    );

    const hmAllowed = makeGuard('hiring_manager', [
      'owner',
      'admin',
      'hiring_manager',
      'recruiter',
      'coordinator',
    ]);
    await expect(hmAllowed.guard.canActivate(fakeContext(authedReq('org-1')))).resolves.toBe(true);
  });
});
