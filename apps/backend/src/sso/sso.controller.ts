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
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  type SchemaObject,
} from '@nestjs/swagger';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { OrgMemberGuard, RequireOrgRoles, SessionGuard } from '../auth';
import { apischema, envelopeApiSchema, problemDetailsResponse } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
import {
  OrgIdParamSchema,
  ProviderIdParamSchema,
  RegisteredSsoProviderResponseSchema,
  type RegisterSsoProviderOutput,
  RegisterSsoProviderSchema,
  SsoProviderListResponseSchema,
  VerifySsoDomainResponseSchema,
} from './schemas';
import { SsoService } from './sso.service';

@ApiTags('sso')
@ApiUnauthorizedResponse(problemDetailsResponse('Authentication required'))
@ApiForbiddenResponse(
  problemDetailsResponse('Missing organization owner/admin role or Enterprise SSO entitlement'),
)
@UseGuards(SessionGuard, OrgMemberGuard)
@Controller('orgs/:orgId/sso')
export class SsoController {
  constructor(private readonly ssoService: SsoService) {}

  @Get('providers')
  @RequireOrgRoles('owner', 'admin')
  @ApiOkResponse({
    description: 'Configured SSO providers for the organization (secrets redacted)',
    schema: envelopeApiSchema(SsoProviderListResponseSchema),
  })
  listProviders(@Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string) {
    return this.ssoService.list(orgId);
  }

  @Post('providers')
  @RequireOrgRoles('owner', 'admin')
  @ApiBody({
    schema: apischema(RegisterSsoProviderSchema) as unknown as SchemaObject,
  })
  @ApiCreatedResponse({
    description: 'Registered SSO provider and DNS domain verification token',
    schema: envelopeApiSchema(RegisteredSsoProviderResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Validation failed'))
  @ApiConflictResponse(problemDetailsResponse('SSO provider with this providerId already exists'))
  @ApiUnprocessableEntityResponse(
    problemDetailsResponse('Provider configuration rejected by OIDC/SAML validation'),
  )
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
  @ApiOkResponse({
    description: 'Domain ownership verified via DNS TXT record',
    schema: envelopeApiSchema(VerifySsoDomainResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Invalid orgId or providerId parameter'))
  @ApiNotFoundResponse(problemDetailsResponse('SSO provider not found for organization'))
  @ApiConflictResponse(problemDetailsResponse('Domain has already been verified'))
  @ApiUnprocessableEntityResponse(
    problemDetailsResponse('DNS TXT verification failed or no pending verification token exists'),
  )
  verifyDomain(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('providerId', new ValibotValidationPipe(ProviderIdParamSchema))
    providerId: string,
    @Req() req: Request,
  ) {
    return this.ssoService.verifyDomain(orgId, providerId, fromNodeHeaders(req.headers));
  }
}
