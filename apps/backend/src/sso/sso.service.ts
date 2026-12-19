import {
  ConflictException,
  ForbiddenException,
  type HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { isAPIError } from 'better-auth/api';
import { Effect, Layer } from 'effect';
import { BetterAuthService } from '../auth';
import { runEffect } from '../common/effect/run-effect';
import { WideEventService } from '../common/wide-event/wide-event.service';
import { EntitlementsService } from '../entitlements';
import type { RegisterSsoProviderOutput } from './schemas';
import {
  type RegisteredSsoProvider,
  SsoDomainVerificationError,
  type SsoError,
  SsoGateway,
  SsoGatewayError,
  SsoNotEntitledError,
  SsoProviderConflictError,
  SsoProviderNotFoundError,
  type SsoProviderSummary,
  SsoValidationError,
} from './sso.domain';
import { listOrgSsoProviders, registerOrgSsoProvider, verifyOrgSsoDomain } from './sso.programs';

function mapSsoError(error: SsoError): HttpException {
  switch (error._tag) {
    case 'SsoNotEntitledError':
      return new ForbiddenException(
        `Organization "${error.orgId}" is not entitled to Enterprise SSO`,
      );
    case 'SsoProviderNotFoundError':
      return new NotFoundException(
        `SSO provider "${error.providerId}" not found for organization "${error.orgId}"`,
      );
    case 'SsoProviderConflictError':
      return new ConflictException(error.reason);
    case 'SsoValidationError':
      return new UnprocessableEntityException(error.reason);
    case 'SsoDomainVerificationError':
      return new UnprocessableEntityException(error.reason);
    case 'SsoGatewayError':
      return new InternalServerErrorException(`SSO operation failed: ${error.operation}`, {
        cause: error.cause,
      });
    default: {
      const _exhaustive: never = error;
      return _exhaustive;
    }
  }
}

function getApiErrorCode(err: unknown): string | undefined {
  if (!isAPIError(err)) return undefined;
  const body = err.body as { code?: unknown } | undefined;
  return typeof body?.code === 'string' ? body.code : undefined;
}

@Injectable()
export class SsoService {
  private readonly gatewayLayer: Layer.Layer<SsoGateway>;

  constructor(
    private readonly betterAuth: BetterAuthService,
    private readonly entitlements: EntitlementsService,
    private readonly wideEvent: WideEventService,
  ) {
    this.gatewayLayer = Layer.succeed(
      SsoGateway,
      SsoGateway.of({
        assertSsoEntitled: (orgId) =>
          Effect.tryPromise({
            try: async () => {
              await this.entitlements.assertFeatureEnabled(orgId, 'sso');
            },
            catch: (cause) => {
              if (cause instanceof ForbiddenException || cause instanceof NotFoundException) {
                return new SsoNotEntitledError({ orgId });
              }
              return new SsoGatewayError({ operation: 'assertSsoEntitled', cause });
            },
          }),

        assertProviderOwnedByOrg: (orgId, providerId) =>
          Effect.gen(function* () {
            const existing = yield* Effect.tryPromise({
              try: () => betterAuth.findOrgSsoProvider(orgId, providerId),
              catch: (cause) => new SsoGatewayError({ operation: 'findOrgSsoProvider', cause }),
            });
            if (!existing) {
              return yield* Effect.fail(new SsoProviderNotFoundError({ orgId, providerId }));
            }
          }),

        registerProvider: (orgId, input, headers) =>
          Effect.tryPromise({
            try: async (): Promise<RegisteredSsoProvider> => {
              const body =
                input.protocol === 'oidc'
                  ? {
                      providerId: input.providerId,
                      issuer: input.issuer,
                      domain: input.domain,
                      organizationId: orgId,
                      oidcConfig: input.oidcConfig,
                    }
                  : {
                      providerId: input.providerId,
                      issuer: input.issuer,
                      domain: input.domain,
                      organizationId: orgId,
                      samlConfig: input.samlConfig,
                    };

              const created = (await this.betterAuth.auth.api.registerSSOProvider({
                body,
                headers,
              })) as { domainVerificationToken?: string } | undefined;

              return {
                providerId: input.providerId,
                domain: input.domain,
                domainVerificationToken: created?.domainVerificationToken ?? null,
              };
            },
            catch: (cause) => {
              const message = cause instanceof Error ? cause.message : String(cause);
              if (
                (isAPIError(cause) && cause.statusCode === 409) ||
                /unique|already exists|duplicate/i.test(message)
              ) {
                return new SsoProviderConflictError({
                  providerId: input.providerId,
                  reason: `SSO provider "${input.providerId}" already exists`,
                });
              }
              if (isAPIError(cause)) {
                if (cause.statusCode === 400 || cause.statusCode === 422) {
                  return new SsoValidationError({
                    providerId: input.providerId,
                    reason: cause.message,
                  });
                }
                if (cause.statusCode === 403) {
                  return new SsoNotEntitledError({ orgId });
                }
              }
              return new SsoGatewayError({ operation: 'registerProvider', cause });
            },
          }),

        listProviders: (orgId) =>
          Effect.tryPromise({
            try: () => this.betterAuth.listOrgSsoProviders(orgId),
            catch: (cause) => new SsoGatewayError({ operation: 'listProviders', cause }),
          }),

        verifyDomain: (providerId, headers) =>
          Effect.tryPromise({
            try: async () => {
              await this.betterAuth.auth.api.verifyDomain({
                body: { providerId },
                headers,
              });
              return { verified: true };
            },
            catch: (cause) => {
              if (isAPIError(cause)) {
                if (cause.statusCode === 409) {
                  return new SsoProviderConflictError({
                    providerId,
                    reason: cause.message,
                  });
                }
                const code = getApiErrorCode(cause);
                if (
                  cause.statusCode === 400 ||
                  cause.statusCode === 404 ||
                  (cause.statusCode === 502 && code === 'DOMAIN_VERIFICATION_FAILED')
                ) {
                  return new SsoDomainVerificationError({
                    providerId,
                    reason: cause.message,
                  });
                }
              }
              return new SsoGatewayError({ operation: 'verifyDomain', cause });
            },
          }),
      }),
    );
  }

  register(
    orgId: string,
    input: RegisterSsoProviderOutput,
    headers: Headers,
  ): Promise<RegisteredSsoProvider> {
    this.wideEvent.enrich({
      sso: { providerId: input.providerId, protocol: input.protocol },
    });
    return runEffect(
      registerOrgSsoProvider(orgId, input, headers).pipe(Effect.provide(this.gatewayLayer)),
      mapSsoError,
    );
  }

  list(orgId: string): Promise<ReadonlyArray<SsoProviderSummary>> {
    return runEffect(
      listOrgSsoProviders(orgId).pipe(Effect.provide(this.gatewayLayer)),
      mapSsoError,
    );
  }

  verifyDomain(orgId: string, providerId: string, headers: Headers) {
    this.wideEvent.enrich({
      sso: { providerId },
    });
    return runEffect(
      verifyOrgSsoDomain(orgId, providerId, headers).pipe(Effect.provide(this.gatewayLayer)),
      mapSsoError,
    );
  }
}
