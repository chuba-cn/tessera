import type { Request } from 'express';

export const ORG_ROLES = ['owner', 'admin', 'recruiter', 'reviewer', 'billing_admin'] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export interface AuthSession {
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly name: string;
  };
  readonly session: {
    readonly id: string;
    readonly activeOrganizationId: string | null;
  };
}

export interface AuthenticatedRequest extends Request {
  authSession?: AuthSession;
  orgMembership?: {
    readonly orgId: string;
    readonly role: OrgRole;
  };
}
