import { Global, Module } from '@nestjs/common';
import { BetterAuthService } from './better-auth.service';
import { OrgMemberGuard } from './guards/org-member.guard';
import { SessionGuard } from './guards/session.guard';

@Global()
@Module({
  providers: [BetterAuthService, SessionGuard, OrgMemberGuard],
  exports: [BetterAuthService, SessionGuard, OrgMemberGuard],
})
export class AuthModule {}
