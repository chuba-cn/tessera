import * as v from 'valibot';

const HOSTNAME_REGEX = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function isSafeSsoUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:') {
      return true;
    }
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

const SafeSsoUrlSchema = v.pipe(
  v.string('must be a URL string'),
  v.trim(),
  v.url('must be a valid URL'),
  v.check(isSafeSsoUrl, 'URL must use https:// (or http://localhost for local development)'),
);

const CallbackUrlSchema = v.pipe(
  SafeSsoUrlSchema,
  v.check((url) => !url.includes('#'), 'callbackUrl must not contain a # fragment'),
);

const SsoDomainSchema = v.pipe(
  v.string('domain must be a string'),
  v.trim(),
  v.toLowerCase(),
  v.regex(HOSTNAME_REGEX, 'domain must be a valid single hostname (e.g. acme.com)'),
);

export const OrgIdParamSchema = v.pipe(
  v.string('orgId must be a string'),
  v.trim(),
  v.minLength(1, 'orgId must not be empty'),
);

// Better-Auth prepends "_better-auth-token-" (19 chars) for DNS TXT verification and enforces
// the 63-char RFC 1035 DNS label limit, capping providerId at 44 chars with no trailing hyphen.
export const ProviderIdParamSchema = v.pipe(
  v.string('providerId must be a string'),
  v.trim(),
  v.regex(
    /^[a-z0-9][a-z0-9-]{0,42}[a-z0-9]$/,
    'providerId must be 2-44 lowercase alphanumeric characters or internal hyphens',
  ),
);

const OidcConfigSchema = v.pipe(
  v.object({
    clientId: v.pipe(v.string(), v.trim(), v.minLength(1)),
    clientSecret: v.pipe(v.string(), v.minLength(1)),
    discoveryEndpoint: v.optional(SafeSsoUrlSchema),
    skipDiscovery: v.optional(v.boolean()),
    authorizationEndpoint: v.optional(SafeSsoUrlSchema),
    tokenEndpoint: v.optional(SafeSsoUrlSchema),
    jwksEndpoint: v.optional(SafeSsoUrlSchema),
    userInfoEndpoint: v.optional(SafeSsoUrlSchema),
  }),
  v.check(
    (cfg) =>
      !cfg.skipDiscovery ||
      Boolean(cfg.authorizationEndpoint && cfg.tokenEndpoint && cfg.jwksEndpoint),
    'authorizationEndpoint, tokenEndpoint, and jwksEndpoint are required when skipDiscovery is true',
  ),
);

const SamlIdpMetadataSchema = v.union(
  [
    v.object({
      metadata: v.pipe(v.string(), v.trim(), v.minLength(1)),
      entityID: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1))),
    }),
    v.object({
      entityID: v.pipe(v.string(), v.trim(), v.minLength(1)),
      metadata: v.optional(v.undefined()),
    }),
  ],
  'idpMetadata must provide either metadata XML or entityID',
);

const SamlConfigSchema = v.pipe(
  v.object({
    entryPoint: SafeSsoUrlSchema,
    cert: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1))),
    callbackUrl: v.optional(CallbackUrlSchema),
    idpMetadata: SamlIdpMetadataSchema,
  }),
  v.check(
    (cfg) => Boolean(cfg.cert || cfg.idpMetadata.metadata),
    'cert is required when idpMetadata.metadata XML is not provided',
  ),
);

export const RegisterSsoProviderSchema = v.variant('protocol', [
  v.object({
    protocol: v.literal('oidc'),
    providerId: ProviderIdParamSchema,
    issuer: SafeSsoUrlSchema,
    domain: SsoDomainSchema,
    oidcConfig: OidcConfigSchema,
  }),
  v.object({
    protocol: v.literal('saml'),
    providerId: ProviderIdParamSchema,
    issuer: SafeSsoUrlSchema,
    domain: SsoDomainSchema,
    samlConfig: SamlConfigSchema,
  }),
]);

export const SsoProviderSummaryResponseSchema = v.object({
  id: v.string(),
  providerId: v.string(),
  issuer: v.string(),
  domain: v.string(),
  protocol: v.picklist(['oidc', 'saml']),
  domainVerified: v.boolean(),
  createdAt: v.pipe(v.string(), v.isoTimestamp()),
});

export const SsoProviderListResponseSchema = v.array(SsoProviderSummaryResponseSchema);

export const RegisteredSsoProviderResponseSchema = v.object({
  providerId: v.string(),
  domain: v.string(),
  domainVerificationToken: v.nullable(v.string()),
});

export const VerifySsoDomainResponseSchema = v.object({
  verified: v.boolean(),
});

export type RegisterSsoProviderDto = v.InferInput<typeof RegisterSsoProviderSchema>;
export type RegisterSsoProviderOutput = v.InferOutput<typeof RegisterSsoProviderSchema>;
