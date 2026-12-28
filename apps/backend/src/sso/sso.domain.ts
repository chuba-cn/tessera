import { Context, type Effect, Schema } from 'effect';
import type { RegisterSsoProviderOutput } from './schemas';

export interface SsoProviderSummary {
  readonly id: string;
  readonly providerId: string;
  readonly issuer: string;
  readonly domain: string;
  readonly protocol: 'oidc' | 'saml';
  readonly domainVerified: boolean;
  readonly createdAt: Date;
}

export interface RegisteredSsoProvider {
  readonly providerId: string;
  readonly domain: string;
  readonly domainVerificationToken: string | null;
}

export class SsoNotEntitledError extends Schema.TaggedError<SsoNotEntitledError>()(
  'SsoNotEntitledError',
  {
    orgId: Schema.NonEmptyString,
  },
) {}

export class SsoProviderNotFoundError extends Schema.TaggedError<SsoProviderNotFoundError>()(
  'SsoProviderNotFoundError',
  {
    orgId: Schema.NonEmptyString,
    providerId: Schema.NonEmptyString,
  },
) {}

export class SsoProviderConflictError extends Schema.TaggedError<SsoProviderConflictError>()(
  'SsoProviderConflictError',
  {
    providerId: Schema.NonEmptyString,
    reason: Schema.String,
  },
) {}

export class SsoValidationError extends Schema.TaggedError<SsoValidationError>()(
  'SsoValidationError',
  {
    providerId: Schema.NonEmptyString,
    reason: Schema.String,
  },
) {}

export class SsoDomainVerificationError extends Schema.TaggedError<SsoDomainVerificationError>()(
  'SsoDomainVerificationError',
  {
    providerId: Schema.NonEmptyString,
    reason: Schema.String,
  },
) {}

export class SsoGatewayError extends Schema.TaggedError<SsoGatewayError>()('SsoGatewayError', {
  operation: Schema.NonEmptyString,
  cause: Schema.Unknown,
}) {}

export type SsoError =
  | SsoNotEntitledError
  | SsoProviderNotFoundError
  | SsoProviderConflictError
  | SsoValidationError
  | SsoDomainVerificationError
  | SsoGatewayError;

export class SsoGateway extends Context.Service<
  SsoGateway,
  {
    readonly assertSsoEntitled: (
      orgId: string,
    ) => Effect.Effect<void, SsoNotEntitledError | SsoGatewayError>;
    readonly assertProviderOwnedByOrg: (
      orgId: string,
      providerId: string,
    ) => Effect.Effect<void, SsoProviderNotFoundError | SsoGatewayError>;
    readonly registerProvider: (
      orgId: string,
      input: RegisterSsoProviderOutput,
      headers: Headers,
    ) => Effect.Effect<
      RegisteredSsoProvider,
      SsoProviderConflictError | SsoValidationError | SsoNotEntitledError | SsoGatewayError
    >;
    readonly listProviders: (
      orgId: string,
    ) => Effect.Effect<ReadonlyArray<SsoProviderSummary>, SsoGatewayError>;
    readonly verifyDomain: (
      providerId: string,
      headers: Headers,
    ) => Effect.Effect<
      { verified: boolean },
      SsoDomainVerificationError | SsoProviderConflictError | SsoGatewayError
    >;
  }
>()('sso/SsoGateway') {}
