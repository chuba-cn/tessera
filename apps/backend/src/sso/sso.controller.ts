import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiTags, type SchemaObject } from '@nestjs/swagger';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { OrgMemberGuard, RequireOrgRoles, SessionGuard } from '../auth';
import { apischema } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
import {
  OrgIdParamSchema,
  ProviderIdParamSchema,
  type RegisterSsoProviderOutput,
  RegisterSsoProviderSchema,
} from './schemas';
import { SsoService } from './sso.service';

@ApiTags('sso')
@UseGuards(SessionGuard, OrgMemberGuard)
@Controller('orgs/:orgId/sso')
export class SsoController {
  constructor(private readonly ssoService: SsoService) {}

  @Get('providers')
  @RequireOrgRoles('owner', 'admin')
  listProviders(@Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string) {
    return this.ssoService.list(orgId);
  }

  @Post('providers')
  @RequireOrgRoles('owner', 'admin')
  @ApiBody({
    schema: apischema(RegisterSsoProviderSchema) as unknown as SchemaObject,
  })
  registerProvider(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Body(new ValibotValidationPipe(RegisterSsoProviderSchema))
    body: RegisterSsoProviderOutput,
    @Req() req: Request,
  ) {
    return this.ssoService.register(orgId, body, fromNodeHeaders(req.headers));
  }

  @Post('providers/:providerId/verify-domain')
  @HttpCode(HttpStatus.OK)
  @RequireOrgRoles('owner', 'admin')
  verifyDomain(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('providerId', new ValibotValidationPipe(ProviderIdParamSchema))
    providerId: string,
    @Req() req: Request,
  ) {
    return this.ssoService.verifyDomain(orgId, providerId, fromNodeHeaders(req.headers));
  }
}
