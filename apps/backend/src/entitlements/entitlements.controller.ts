import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBody, ApiTags, type SchemaObject } from '@nestjs/swagger';
import { OrgMemberGuard, RequireOrgRoles, SessionGuard } from '../auth';
import { apischema } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
import { EntitlementsService } from './entitlements.service';
import { OrgIdParamSchema, type UpsertEntitlementOutput, UpsertEntitlementSchema } from './schemas';

@ApiTags('entitlements')
@UseGuards(SessionGuard, OrgMemberGuard)
@Controller('orgs/:orgId/entitlements')
export class EntitlementsController {
  constructor(private readonly entitlements: EntitlementsService) {}

  @Get()
  @RequireOrgRoles('owner', 'admin', 'billing_admin', 'recruiter', 'reviewer')
  getForOrg(@Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string) {
    return this.entitlements.getForOrg(orgId);
  }

  @Put()
  @RequireOrgRoles('owner', 'admin', 'billing_admin')
  @ApiBody({
    schema: apischema(UpsertEntitlementSchema) as unknown as SchemaObject,
  })
  upsertForOrg(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Body(new ValibotValidationPipe(UpsertEntitlementSchema)) body: UpsertEntitlementOutput,
  ) {
    return this.entitlements.upsertForOrg(orgId, body);
  }
}
