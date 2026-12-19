import { createAccessControl } from 'better-auth/plugins/access';
import { adminAc, defaultStatements, ownerAc } from 'better-auth/plugins/organization/access';
import type { OrgRole } from './auth.types';

const statement = {
  ...defaultStatements,
  assessment: ['create', 'read', 'update', 'delete'],
  candidate: ['invite', 'read', 'grade', 'decide'],
  billing: ['read', 'manage'],
  sso: ['read', 'manage'],
} as const;

export const ac = createAccessControl(statement);

export const owner = ac.newRole({
  ...ownerAc.statements,
  assessment: ['create', 'read', 'update', 'delete'],
  candidate: ['invite', 'read', 'grade', 'decide'],
  billing: ['read', 'manage'],
  sso: ['read', 'manage'],
});

export const admin = ac.newRole({
  ...adminAc.statements,
  assessment: ['create', 'read', 'update', 'delete'],
  candidate: ['invite', 'read', 'grade', 'decide'],
  billing: ['read', 'manage'],
  sso: ['read', 'manage'],
});

export const recruiter = ac.newRole({
  assessment: ['create', 'read', 'update'],
  candidate: ['invite', 'read', 'decide'],
});

export const reviewer = ac.newRole({
  assessment: ['read'],
  candidate: ['read', 'grade'],
});

export const billing_admin = ac.newRole({
  billing: ['read', 'manage'],
});

export const orgRoles = {
  owner,
  admin,
  recruiter,
  reviewer,
  billing_admin,
} satisfies Record<OrgRole, ReturnType<typeof ac.newRole>>;
