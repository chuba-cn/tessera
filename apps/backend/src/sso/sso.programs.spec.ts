import { Cause, Effect, Exit, Layer, Result } from 'effect';
import {
  SsoGateway,
  SsoNotEntitledError,
  SsoProviderNotFoundError,
  type SsoProviderSummary,
} from './sso.domain';
import { listOrgSsoProviders, registerOrgSsoProvider, verifyOrgSsoDomain } from './sso.programs';

const SAMPLE_OIDC_INPUT = {
  protocol: 'oidc' as const,
  providerId: 'acme-oidc',
  issuer: 'https://idp.acme.test',
  domain: 'acme.test',
  oidcConfig: { clientId: 'cid', clientSecret: 'csecret' },
};

describe('SSO Effect programs', () => {
  it('registers provider when org is entitled to sso', async () => {
    const registerProvider = jest.fn(() =>
      Effect.succeed({
        providerId: 'acme-oidc',
        domain: 'acme.test',
        domainVerificationToken: 'tok-123',
      }),
    );
    const layer = Layer.succeed(
      SsoGateway,
      SsoGateway.of({
        assertSsoEntitled: () => Effect.void,
        assertProviderOwnedByOrg: () => Effect.void,
        registerProvider,
        listProviders: () => Effect.succeed([]),
        verifyDomain: () => Effect.succeed({ verified: true }),
      }),
    );

    const result = await Effect.runPromise(
      registerOrgSsoProvider('org-ent', SAMPLE_OIDC_INPUT, new Headers()).pipe(
        Effect.provide(layer),
      ),
    );

    expect(registerProvider).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      providerId: 'acme-oidc',
      domain: 'acme.test',
      domainVerificationToken: 'tok-123',
    });
  });

  it('fails with SsoNotEntitledError and never calls registerProvider when org lacks sso entitlement', async () => {
    const registerProvider = jest.fn();
    const layer = Layer.succeed(
      SsoGateway,
      SsoGateway.of({
        assertSsoEntitled: (orgId) => Effect.fail(new SsoNotEntitledError({ orgId })),
        assertProviderOwnedByOrg: () => Effect.void,
        registerProvider,
        listProviders: () => Effect.succeed([]),
        verifyDomain: () => Effect.succeed({ verified: true }),
      }),
    );

    const exit = await Effect.runPromiseExit(
      registerOrgSsoProvider('org-starter', SAMPLE_OIDC_INPUT, new Headers()).pipe(
        Effect.provide(layer),
      ),
    );

    expect(registerProvider).not.toHaveBeenCalled();
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = Cause.findError(exit.cause);
      expect(Result.isSuccess(err)).toBe(true);
      if (Result.isSuccess(err)) {
        expect(err.success._tag).toBe('SsoNotEntitledError');
      }
    }
  });

  it('lists SSO providers for the org', async () => {
    const providers: ReadonlyArray<SsoProviderSummary> = [
      {
        id: 'id-1',
        providerId: 'acme-oidc',
        issuer: 'https://idp.acme.test',
        domain: 'acme.test',
        protocol: 'oidc',
        domainVerified: true,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ];
    const layer = Layer.succeed(
      SsoGateway,
      SsoGateway.of({
        assertSsoEntitled: () => Effect.void,
        assertProviderOwnedByOrg: () => Effect.void,
        registerProvider: () =>
          Effect.succeed({ providerId: 'x', domain: 'x.test', domainVerificationToken: null }),
        listProviders: () => Effect.succeed(providers),
        verifyDomain: () => Effect.succeed({ verified: true }),
      }),
    );

    const result = await Effect.runPromise(
      listOrgSsoProviders('org-ent').pipe(Effect.provide(layer)),
    );

    expect(result).toEqual(providers);
  });

  it('verifies domain when org is entitled and owns providerId', async () => {
    const verifyDomain = jest.fn(() => Effect.succeed({ verified: true }));
    const layer = Layer.succeed(
      SsoGateway,
      SsoGateway.of({
        assertSsoEntitled: () => Effect.void,
        assertProviderOwnedByOrg: () => Effect.void,
        registerProvider: () =>
          Effect.succeed({ providerId: 'x', domain: 'x.test', domainVerificationToken: null }),
        listProviders: () => Effect.succeed([]),
        verifyDomain,
      }),
    );

    const result = await Effect.runPromise(
      verifyOrgSsoDomain('org-a', 'acme-oidc', new Headers()).pipe(Effect.provide(layer)),
    );

    expect(verifyDomain).toHaveBeenCalledWith('acme-oidc', expect.any(Headers));
    expect(result).toEqual({ verified: true });
  });

  it('short-circuits verifyOrgSsoDomain before checking ownership when org lacks sso entitlement', async () => {
    const assertProviderOwnedByOrg = jest.fn();
    const verifyDomain = jest.fn();
    const layer = Layer.succeed(
      SsoGateway,
      SsoGateway.of({
        assertSsoEntitled: (orgId) => Effect.fail(new SsoNotEntitledError({ orgId })),
        assertProviderOwnedByOrg,
        registerProvider: () =>
          Effect.succeed({ providerId: 'x', domain: 'x.test', domainVerificationToken: null }),
        listProviders: () => Effect.succeed([]),
        verifyDomain,
      }),
    );

    const exit = await Effect.runPromiseExit(
      verifyOrgSsoDomain('org-starter', 'acme-oidc', new Headers()).pipe(Effect.provide(layer)),
    );

    expect(assertProviderOwnedByOrg).not.toHaveBeenCalled();
    expect(verifyDomain).not.toHaveBeenCalled();
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = Cause.findError(exit.cause);
      expect(Result.isSuccess(err)).toBe(true);
      if (Result.isSuccess(err)) {
        expect(err.success._tag).toBe('SsoNotEntitledError');
      }
    }
  });

  it('rejects verifyOrgSsoDomain when providerId does not belong to orgId (prevents cross-org IDOR)', async () => {
    const verifyDomain = jest.fn();
    const layer = Layer.succeed(
      SsoGateway,
      SsoGateway.of({
        assertSsoEntitled: () => Effect.void,
        assertProviderOwnedByOrg: (orgId, providerId) =>
          Effect.fail(new SsoProviderNotFoundError({ orgId, providerId })),
        registerProvider: () =>
          Effect.succeed({ providerId: 'x', domain: 'x.test', domainVerificationToken: null }),
        listProviders: () => Effect.succeed([]),
        verifyDomain,
      }),
    );

    const exit = await Effect.runPromiseExit(
      verifyOrgSsoDomain('org-a', 'org-b-provider', new Headers()).pipe(Effect.provide(layer)),
    );

    expect(verifyDomain).not.toHaveBeenCalled();
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = Cause.findError(exit.cause);
      expect(Result.isSuccess(err)).toBe(true);
      if (Result.isSuccess(err)) {
        expect(err.success._tag).toBe('SsoProviderNotFoundError');
      }
    }
  });
});
