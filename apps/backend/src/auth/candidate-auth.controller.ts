import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  type SchemaObject,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { apischema, envelopeApiSchema, problemDetailsResponse } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
import { THROTTLER_NAMES } from '../common/throttler-names';
import { CandidateAuthService } from './candidate-auth.service';
import { RequireOrgRoles } from './decorators/require-org-roles.decorator';
import { OrgMemberGuard } from './guards/org-member.guard';
import { SessionGuard } from './guards/session.guard';
import {
  InviteIdParamSchema,
  type IssueCandidateInviteOutput,
  IssueCandidateInviteSchema,
  IssuedCandidateInviteResponseSchema,
  OrgIdParamSchema,
  type RedeemCandidateInviteOutput,
  RedeemCandidateInviteSchema,
  RedeemedCandidateInviteResponseSchema,
  RevokedCandidateInviteResponseSchema,
} from './schemas';

@ApiTags('candidate-auth')
@Controller()
export class CandidateAuthController {
  constructor(private readonly candidateAuth: CandidateAuthService) {}

  @Post('orgs/:orgId/candidate-invites')
  @UseGuards(SessionGuard, OrgMemberGuard)
  @RequireOrgRoles('owner', 'admin', 'recruiter')
  @ApiBody({ schema: apischema(IssueCandidateInviteSchema) as unknown as SchemaObject })
  @ApiCreatedResponse({
    description: 'Issued single-use candidate invite (rawToken is returned once)',
    schema: envelopeApiSchema(IssuedCandidateInviteResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Validation failed'))
  @ApiUnauthorizedResponse(problemDetailsResponse('Authentication required'))
  @ApiForbiddenResponse(
    problemDetailsResponse('Missing organization membership or owner/admin/recruiter role'),
  )
  issueInvite(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Body(new ValibotValidationPipe(IssueCandidateInviteSchema)) body: IssueCandidateInviteOutput,
  ) {
    return this.candidateAuth.issue(
      orgId,
      body.candidateRef,
      body.ttlMinutes,
      body.timeMultiplierPct,
    );
  }

  @Delete('orgs/:orgId/candidate-invites/:inviteId')
  @UseGuards(SessionGuard, OrgMemberGuard)
  @RequireOrgRoles('owner', 'admin', 'recruiter')
  @ApiOkResponse({
    description: 'Revoked candidate invite',
    schema: envelopeApiSchema(RevokedCandidateInviteResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Invalid orgId or inviteId parameter'))
  @ApiUnauthorizedResponse(problemDetailsResponse('Authentication required'))
  @ApiForbiddenResponse(
    problemDetailsResponse('Missing organization membership or owner/admin/recruiter role'),
  )
  @ApiNotFoundResponse(problemDetailsResponse('Invite not found or already revoked'))
  @ApiConflictResponse(problemDetailsResponse('Invite has already been redeemed'))
  revokeInvite(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('inviteId', new ValibotValidationPipe(InviteIdParamSchema)) inviteId: string,
  ) {
    return this.candidateAuth.revoke(orgId, inviteId);
  }

  // Tightens ADR 0006's invite-redeem throttler on the first real unauthenticated token endpoint.
  @Post('candidate-auth/redeem')
  @HttpCode(HttpStatus.OK)
  @Throttle({ [THROTTLER_NAMES.inviteRedeem]: { limit: 10, ttl: 60_000 } })
  @ApiBody({ schema: apischema(RedeemCandidateInviteSchema) as unknown as SchemaObject })
  @ApiOkResponse({
    description: 'Atomically redeemed single-use candidate invite',
    schema: envelopeApiSchema(RedeemedCandidateInviteResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Validation failed'))
  @ApiUnauthorizedResponse(
    problemDetailsResponse('Invite token is invalid, expired, revoked, or already redeemed'),
  )
  @ApiTooManyRequestsResponse(
    problemDetailsResponse('Rate limit exceeded (10 attempts per minute per IP)'),
  )
  redeemInvite(
    @Body(new ValibotValidationPipe(RedeemCandidateInviteSchema)) body: RedeemCandidateInviteOutput,
  ) {
    return this.candidateAuth.redeem(body.orgId, body.token);
  }
}
