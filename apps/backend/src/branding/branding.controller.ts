import { Body, Controller, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  type SchemaObject,
} from '@nestjs/swagger';
import {
  type AuthenticatedRequest,
  type AuthSession,
  CurrentSession,
  OrgMemberGuard,
  RequireOrgRoles,
  SessionGuard,
} from '../auth';
import { apischema, envelopeApiSchema, problemDetailsResponse } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
import { BrandingService } from './branding.service';
import {
  OrgBrandingResponseSchema,
  OrgIdParamSchema,
  type UpsertOrgBrandingOutput,
  UpsertOrgBrandingSchema,
} from './schemas';

@ApiTags('branding')
@ApiUnauthorizedResponse(problemDetailsResponse('Authentication required'))
@ApiForbiddenResponse(
  problemDetailsResponse('Missing organization role or customBranding entitlement'),
)
@UseGuards(SessionGuard, OrgMemberGuard)
@Controller('orgs/:orgId/branding')
export class BrandingController {
  constructor(private readonly branding: BrandingService) {}

  @Get()
  @RequireOrgRoles('owner', 'admin', 'recruiter', 'reviewer', 'billing_admin')
  @ApiOkResponse({
    description: 'Organization branding configuration (or Tessera defaults if not customized)',
    schema: envelopeApiSchema(OrgBrandingResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Invalid orgId parameter'))
  getForOrg(@Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string) {
    return this.branding.getForOrg(orgId);
  }

  @Put()
  @RequireOrgRoles('owner', 'admin')
  @ApiBody({ schema: apischema(UpsertOrgBrandingSchema) as unknown as SchemaObject })
  @ApiOkResponse({
    description: 'Updated organization branding configuration',
    schema: envelopeApiSchema(OrgBrandingResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Validation failed'))
  upsertForOrg(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Body(new ValibotValidationPipe(UpsertOrgBrandingSchema)) body: UpsertOrgBrandingOutput,
    @CurrentSession() session: AuthSession,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.branding.upsertForOrg(orgId, body, {
      userId: session.user.id,
      role: req.orgMembership?.role ?? 'unknown',
    });
  }
}
