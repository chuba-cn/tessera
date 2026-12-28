import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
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
import type { Response } from 'express';
import { apischema, envelopeApiSchema, problemDetailsResponse } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
import {
  extractClientIp,
  RATE_LIMIT_POLICIES,
  RateLimit,
  type RateLimitRequest,
  RateLimitService,
} from '../rate-limit';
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
  constructor(
    private readonly candidateAuth: CandidateAuthService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Post('orgs/:orgId/candidate-invites')
  @UseGuards(SessionGuard, OrgMemberGuard)
  @RequireOrgRoles('owner', 'admin', 'hiring_manager', 'recruiter', 'coordinator')
  @ApiBody({
    schema: apischema(IssueCandidateInviteSchema) as unknown as SchemaObject,
  })
  @ApiCreatedResponse({
    description: 'Issued single-use candidate invite (rawToken is returned once)',
    schema: envelopeApiSchema(IssuedCandidateInviteResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Validation failed'))
  @ApiUnauthorizedResponse(problemDetailsResponse('Authentication required'))
  @ApiForbiddenResponse(
    problemDetailsResponse(
      'Missing organization membership or owner/admin/hiring_manager/recruiter/coordinator role',
    ),
  )
  issueInvite(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Body(new ValibotValidationPipe(IssueCandidateInviteSchema))
    body: IssueCandidateInviteOutput,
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
  @RequireOrgRoles('owner', 'admin', 'hiring_manager', 'recruiter', 'coordinator')
  @ApiOkResponse({
    description: 'Revoked candidate invite',
    schema: envelopeApiSchema(RevokedCandidateInviteResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Invalid orgId or inviteId parameter'))
  @ApiUnauthorizedResponse(problemDetailsResponse('Authentication required'))
  @ApiForbiddenResponse(
    problemDetailsResponse(
      'Missing organization membership or owner/admin/hiring_manager/recruiter/coordinator role',
    ),
  )
  @ApiNotFoundResponse(problemDetailsResponse('Invite not found or already revoked'))
  @ApiConflictResponse(problemDetailsResponse('Invite has already been redeemed'))
  revokeInvite(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('inviteId', new ValibotValidationPipe(InviteIdParamSchema))
    inviteId: string,
  ) {
    return this.candidateAuth.revoke(orgId, inviteId);
  }

  @Post('candidate-auth/redeem')
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMIT_POLICIES.inviteRedeemIp)
  @ApiBody({
    schema: apischema(RedeemCandidateInviteSchema) as unknown as SchemaObject,
  })
  @ApiOkResponse({
    description: 'Atomically redeemed single-use candidate invite',
    schema: envelopeApiSchema(RedeemedCandidateInviteResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Validation failed'))
  @ApiUnauthorizedResponse(
    problemDetailsResponse('Invite token is invalid, expired, revoked, or already redeemed'),
  )
  @ApiTooManyRequestsResponse(
    problemDetailsResponse('Rate limit exceeded (or failure penalty active for this IP)'),
  )
  async redeemInvite(
    @Body(new ValibotValidationPipe(RedeemCandidateInviteSchema))
    body: RedeemCandidateInviteOutput,
    @Req() req: RateLimitRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const clientIp = extractClientIp(req);
    await this.rateLimit.assertNotPenalized(RATE_LIMIT_POLICIES.inviteRedeemFail, clientIp, res);

    try {
      return await this.candidateAuth.redeem(body.orgId, body.token);
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        await this.rateLimit.recordPenalty(RATE_LIMIT_POLICIES.inviteRedeemFail, clientIp, res);
      }

      throw err;
    }
  }
}
