import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  type SchemaObject,
} from '@nestjs/swagger';
import { OrgMemberGuard, RequireOrgRoles, SessionGuard } from '../auth';
import { apischema, envelopeApiSchema, problemDetailsResponse } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
import { EntitlementsService } from './entitlements.service';
import {
  OrgEntitlementResponseSchema,
  OrgIdParamSchema,
  type UpsertEntitlementOutput,
  UpsertEntitlementSchema,
} from './schemas';

@ApiTags('entitlements')
@ApiUnauthorizedResponse(problemDetailsResponse('Authentication required'))
@ApiForbiddenResponse(problemDetailsResponse('Missing organization membership or required role'))
@UseGuards(SessionGuard, OrgMemberGuard)
@Controller('orgs/:orgId/entitlements')
export class EntitlementsController {
  constructor(private readonly entitlements: EntitlementsService) {}

  @Get()
  @RequireOrgRoles('owner', 'admin', 'billing_admin', 'recruiter', 'reviewer')
  @ApiOkResponse({
    description: 'Organization entitlement configuration',
    schema: envelopeApiSchema(OrgEntitlementResponseSchema),
  })
  @ApiNotFoundResponse(problemDetailsResponse('Organization entitlements not provisioned'))
  getForOrg(@Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string) {
    return this.entitlements.getForOrg(orgId);
  }

  @Put()
  @RequireOrgRoles('owner', 'admin', 'billing_admin')
  @ApiBody({
    schema: apischema(UpsertEntitlementSchema) as unknown as SchemaObject,
  })
  @ApiOkResponse({
    description: 'Updated organization entitlement configuration',
    schema: envelopeApiSchema(OrgEntitlementResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Validation failed'))
  upsertForOrg(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Body(new ValibotValidationPipe(UpsertEntitlementSchema)) body: UpsertEntitlementOutput,
  ) {
    return this.entitlements.upsertForOrg(orgId, body);
  }
}
