import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { OrgMemberGuard, RequireOrgRoles, SessionGuard } from '../auth';
import { envelopeApiSchema, problemDetailsResponse } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
import { AuditService } from './audit.service';
import {
  AuditLogListResponseSchema,
  type ListAuditLogsQueryOutput,
  ListAuditLogsQuerySchema,
  OrgIdParamSchema,
} from './schemas';

@ApiTags('audit')
@ApiUnauthorizedResponse(problemDetailsResponse('Authentication required'))
@ApiForbiddenResponse(
  problemDetailsResponse('Missing organization owner/admin/compliance_officer role'),
)
@UseGuards(SessionGuard, OrgMemberGuard)
@Controller('orgs/:orgId/audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequireOrgRoles('owner', 'admin', 'compliance_officer')
  @ApiQuery({ name: 'action', required: false, type: String })
  @ApiQuery({ name: 'resourceType', required: false, type: String })
  @ApiQuery({ name: 'resourceId', required: false, type: String })
  @ApiQuery({ name: 'cursor', required: false, schema: { type: 'string', format: 'uuid' } })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
  })
  @ApiOkResponse({
    description: 'Paginated append-only audit log entries for the organization',
    schema: envelopeApiSchema(AuditLogListResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Invalid query parameters'))
  list(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Query(new ValibotValidationPipe(ListAuditLogsQuerySchema)) query: ListAuditLogsQueryOutput,
  ) {
    return this.audit.listForOrg(orgId, query);
  }
}
