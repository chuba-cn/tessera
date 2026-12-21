import * as v from 'valibot';
import { ProviderIdParamSchema, RegisterSsoProviderSchema } from './schemas';

describe('SSO Valibot schemas', () => {
  it('accepts a valid OIDC provider payload and normalizes domain to lowercase', () => {
    const result = v.safeParse(RegisterSsoProviderSchema, {
      protocol: 'oidc',
      providerId: 'acme-okta',
      issuer: 'https://acme.okta.com/oauth2/default',
      domain: '  ACME.COM  ',
      oidcConfig: {
        clientId: 'client-1',
        clientSecret: 'secret-1',
        discoveryEndpoint: 'https://acme.okta.com/.well-known/openid-configuration',
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.output.domain).toBe('acme.com');
    }
  });

  it('accepts a valid SAML provider with idpMetadata.entityID and cert', () => {
    const result = v.safeParse(RegisterSsoProviderSchema, {
      protocol: 'saml',
      providerId: 'acme-saml',
      issuer: 'https://idp.acme.com/saml',
      domain: 'acme.com',
      samlConfig: {
        entryPoint: 'https://idp.acme.com/sso/saml',
        cert: '-----BEGIN CERTIFICATE-----\nMII...\n-----END CERTIFICATE-----',
        callbackUrl: 'https://api.tessera.com/api/auth/sso/saml2/callback/acme-saml',
        idpMetadata: {
          entityID: 'https://idp.acme.com/metadata',
        },
      },
    });

    expect(result.success).toBe(true);
  });

  it('accepts a valid SAML provider with idpMetadata.metadata XML and omitted cert', () => {
    const result = v.safeParse(RegisterSsoProviderSchema, {
      protocol: 'saml',
      providerId: 'acme-saml-xml',
      issuer: 'https://idp.acme.com/saml',
      domain: 'acme.com',
      samlConfig: {
        entryPoint: 'https://idp.acme.com/sso/saml',
        idpMetadata: {
          metadata: '<EntityDescriptor entityID="https://idp.acme.com"/>',
        },
      },
    });

    expect(result.success).toBe(true);
  });

  it('rejects SAML provider missing idpMetadata', () => {
    const result = v.safeParse(RegisterSsoProviderSchema, {
      protocol: 'saml',
      providerId: 'acme-saml',
      issuer: 'https://idp.acme.com/saml',
      domain: 'acme.com',
      samlConfig: {
        entryPoint: 'https://idp.acme.com/sso/saml',
        cert: '-----BEGIN CERTIFICATE-----',
      },
    });

    expect(result.success).toBe(false);
  });

  it('rejects SAML provider with entityID-only idpMetadata when cert is missing', () => {
    const result = v.safeParse(RegisterSsoProviderSchema, {
      protocol: 'saml',
      providerId: 'acme-saml',
      issuer: 'https://idp.acme.com/saml',
      domain: 'acme.com',
      samlConfig: {
        entryPoint: 'https://idp.acme.com/sso/saml',
        idpMetadata: { entityID: 'https://idp.acme.com/metadata' },
      },
    });

    expect(result.success).toBe(false);
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'http://evil.example.com/sso',
  ])('rejects unsafe URL scheme %s in SAML entryPoint', (entryPoint) => {
    const result = v.safeParse(RegisterSsoProviderSchema, {
      protocol: 'saml',
      providerId: 'acme-saml',
      issuer: 'https://idp.acme.com/saml',
      domain: 'acme.com',
      samlConfig: {
        entryPoint,
        cert: 'cert',
        idpMetadata: { entityID: 'https://idp.acme.com' },
      },
    });

    expect(result.success).toBe(false);
  });

  it('rejects callbackUrl containing a # fragment', () => {
    const result = v.safeParse(RegisterSsoProviderSchema, {
      protocol: 'saml',
      providerId: 'acme-saml',
      issuer: 'https://idp.acme.com/saml',
      domain: 'acme.com',
      samlConfig: {
        entryPoint: 'https://idp.acme.com/sso/saml',
        cert: 'cert',
        callbackUrl: 'https://api.tessera.com/callback#frag',
        idpMetadata: { entityID: 'https://idp.acme.com' },
      },
    });

    expect(result.success).toBe(false);
  });

  it.each(['acme.com,other.com', '*.acme.com', 'https://acme.com', 'acme corp.com', 'localhost'])(
    'rejects invalid domain %s',
    (domain) => {
      const result = v.safeParse(RegisterSsoProviderSchema, {
        protocol: 'oidc',
        providerId: 'acme-oidc',
        issuer: 'https://idp.acme.com',
        domain,
        oidcConfig: { clientId: 'cid', clientSecret: 'csecret' },
      });

      expect(result.success).toBe(false);
    },
  );

  it('enforces 2-44 char providerId with no trailing hyphen (RFC 1035 DNS label limit)', () => {
    expect(v.safeParse(ProviderIdParamSchema, 'a'.repeat(44)).success).toBe(true);
    expect(v.safeParse(ProviderIdParamSchema, 'a'.repeat(45)).success).toBe(false);
    expect(v.safeParse(ProviderIdParamSchema, 'acme-').success).toBe(false);
    expect(v.safeParse(ProviderIdParamSchema, 'a').success).toBe(false);
  });

  it('accepts explicit OIDC endpoints when skipDiscovery is true', () => {
    const result = v.safeParse(RegisterSsoProviderSchema, {
      protocol: 'oidc',
      providerId: 'acme-keycloak',
      issuer: 'https://sso.acme.com/realms/corp',
      domain: 'acme.com',
      oidcConfig: {
        clientId: 'tessera-app',
        clientSecret: 'secret-1',
        skipDiscovery: true,
        authorizationEndpoint: 'https://sso.acme.com/realms/corp/protocol/openid-connect/auth',
        tokenEndpoint: 'https://sso.acme.com/realms/corp/protocol/openid-connect/token',
        jwksEndpoint: 'https://sso.acme.com/realms/corp/protocol/openid-connect/certs',
      },
    });

    expect(result.success).toBe(true);
  });

  it('rejects skipDiscovery: true when authorizationEndpoint, tokenEndpoint, or jwksEndpoint is missing', () => {
    const result = v.safeParse(RegisterSsoProviderSchema, {
      protocol: 'oidc',
      providerId: 'acme-keycloak',
      issuer: 'https://sso.acme.com/realms/corp',
      domain: 'acme.com',
      oidcConfig: {
        clientId: 'tessera-app',
        clientSecret: 'secret-1',
        skipDiscovery: true,
        authorizationEndpoint: 'https://sso.acme.com/realms/corp/protocol/openid-connect/auth',
        tokenEndpoint: 'https://sso.acme.com/realms/corp/protocol/openid-connect/token',
      },
    });

    expect(result.success).toBe(false);
  });
});
