import { Global, Module } from '@nestjs/common';
import { BetterAuthService } from './better-auth.service';
import { CandidateAuthController } from './candidate-auth.controller';
import { CandidateAuthService } from './candidate-auth.service';
import { OrgMemberGuard } from './guards/org-member.guard';
import { SessionGuard } from './guards/session.guard';

@Global()
@Module({
  controllers: [CandidateAuthController],
  providers: [BetterAuthService, CandidateAuthService, SessionGuard, OrgMemberGuard],
  exports: [BetterAuthService, CandidateAuthService, SessionGuard, OrgMemberGuard],
})
export class AuthModule {}
