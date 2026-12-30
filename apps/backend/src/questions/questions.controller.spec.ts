import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { OrgMemberGuard, REQUIRE_ORG_ROLES_KEY, SessionGuard } from '../auth';
import { QuestionsController } from './questions.controller';

describe('QuestionsController 8-role RBAC metadata', () => {
  it('protects the entire controller with SessionGuard and OrgMemberGuard', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, QuestionsController);
    expect(guards).toEqual([SessionGuard, OrgMemberGuard]);
  });

  it('enforces exact least-privilege role sets per route (blocking billing_admin and compliance_officer everywhere)', () => {
    const rolesOf = (method: keyof QuestionsController): string[] =>
      Reflect.getMetadata(REQUIRE_ORG_ROLES_KEY, QuestionsController.prototype[method]);

    expect(rolesOf('create')).toEqual(['owner', 'admin', 'hiring_manager', 'recruiter']);
    expect(rolesOf('createNextVersion')).toEqual(['owner', 'admin', 'hiring_manager', 'recruiter']);
    expect(rolesOf('review')).toEqual(['owner', 'admin', 'hiring_manager', 'reviewer']);
    expect(rolesOf('clone')).toEqual(['owner', 'admin', 'hiring_manager', 'recruiter']);
    expect(rolesOf('publish')).toEqual(['owner', 'admin', 'hiring_manager', 'recruiter']);
    expect(rolesOf('retire')).toEqual(['owner', 'admin', 'hiring_manager']);
    expect(rolesOf('list')).toEqual([
      'owner',
      'admin',
      'hiring_manager',
      'recruiter',
      'coordinator',
      'reviewer',
    ]);
    expect(rolesOf('getDetail')).toEqual([
      'owner',
      'admin',
      'hiring_manager',
      'recruiter',
      'reviewer',
    ]);
    expect(rolesOf('getVersion')).toEqual([
      'owner',
      'admin',
      'hiring_manager',
      'recruiter',
      'reviewer',
    ]);
    expect(rolesOf('previewNumeric')).toEqual([
      'owner',
      'admin',
      'hiring_manager',
      'recruiter',
      'reviewer',
    ]);

    for (const method of [
      'create',
      'list',
      'getDetail',
      'getVersion',
      'createNextVersion',
      'review',
      'clone',
      'publish',
      'retire',
      'previewNumeric',
    ] as const) {
      expect(rolesOf(method)).not.toContain('billing_admin');
      expect(rolesOf(method)).not.toContain('compliance_officer');
    }
  });
});
