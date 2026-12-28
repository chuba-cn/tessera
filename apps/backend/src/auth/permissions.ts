import { createAccessControl } from 'better-auth/plugins/access';
import { adminAc, defaultStatements, ownerAc } from 'better-auth/plugins/organization/access';
import type { OrgRole } from './auth.types';

const statement = {
  ...defaultStatements,
  job: ['create', 'read', 'update', 'delete', 'approve'],
  assessment: ['create', 'read', 'update', 'delete'],
  candidate: ['invite', 'read', 'grade', 'decide'],
  interview: ['create', 'read', 'schedule', 'score'],
  offer: ['create', 'read', 'approve', 'send'],
  billing: ['read', 'manage'],
  sso: ['read', 'manage'],
  branding: ['read', 'manage'],
  audit: ['read', 'export'],
  compliance: ['read', 'export', 'dsar_erase'],
} as const;

export const ac = createAccessControl(statement);

export const owner = ac.newRole({
  ...ownerAc.statements,
  job: ['create', 'read', 'update', 'delete', 'approve'],
  assessment: ['create', 'read', 'update', 'delete'],
  candidate: ['invite', 'read', 'grade', 'decide'],
  interview: ['create', 'read', 'schedule', 'score'],
  offer: ['create', 'read', 'approve', 'send'],
  billing: ['read', 'manage'],
  sso: ['read', 'manage'],
  branding: ['read', 'manage'],
  audit: ['read', 'export'],
  compliance: ['read', 'export', 'dsar_erase'],
});

export const admin = ac.newRole({
  ...adminAc.statements,
  job: ['create', 'read', 'update', 'delete', 'approve'],
  assessment: ['create', 'read', 'update', 'delete'],
  candidate: ['invite', 'read', 'grade', 'decide'],
  interview: ['create', 'read', 'schedule', 'score'],
  offer: ['create', 'read', 'approve', 'send'],
  billing: ['read', 'manage'],
  sso: ['read', 'manage'],
  branding: ['read', 'manage'],
  audit: ['read', 'export'],
  compliance: ['read', 'export'],
});

export const hiring_manager = ac.newRole({
  job: ['create', 'read', 'update', 'approve'],
  assessment: ['create', 'read', 'update'],
  candidate: ['invite', 'read', 'grade', 'decide'],
  interview: ['create', 'read', 'schedule', 'score'],
  offer: ['create', 'read', 'approve'],
  branding: ['read'],
});

export const recruiter = ac.newRole({
  job: ['create', 'read', 'update'],
  assessment: ['create', 'read', 'update'],
  candidate: ['invite', 'read', 'decide'],
  interview: ['create', 'read', 'schedule'],
  offer: ['create', 'read', 'send'],
  branding: ['read'],
});

export const coordinator = ac.newRole({
  job: ['read'],
  assessment: ['read'],
  candidate: ['invite', 'read'],
  interview: ['read', 'schedule'],
  branding: ['read'],
});

export const reviewer = ac.newRole({
  assessment: ['read'],
  candidate: ['read', 'grade'],
  interview: ['read', 'score'],
  branding: ['read'],
});

export const billing_admin = ac.newRole({
  billing: ['read', 'manage'],
  job: ['approve'],
  offer: ['approve'],
  branding: ['read'],
});

export const compliance_officer = ac.newRole({
  audit: ['read', 'export'],
  compliance: ['read', 'export', 'dsar_erase'],
  branding: ['read'],
});

export const orgRoles = {
  owner,
  admin,
  hiring_manager,
  recruiter,
  coordinator,
  reviewer,
  billing_admin,
  compliance_officer,
} satisfies Record<OrgRole, ReturnType<typeof ac.newRole>>;
