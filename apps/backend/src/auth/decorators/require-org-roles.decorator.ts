import { SetMetadata } from '@nestjs/common';
import type { OrgRole } from '../auth.types';

export const REQUIRE_ORG_ROLES_KEY = 'requireOrgRoles';

export const RequireOrgRoles = (...roles: [OrgRole, ...OrgRole[]]) =>
  SetMetadata(REQUIRE_ORG_ROLES_KEY, roles);
