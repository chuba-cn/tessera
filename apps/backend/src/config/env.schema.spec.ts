import { validate } from './env.schema';

describe('validate (environment config)', () => {
  const validEnv = {
    NODE_ENV: 'development',
    PORT: '4000',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/tessera',
    REDIS_URL: 'redis://localhost:6379',
    BETTER_AUTH_SECRET: 'a-better-auth-secret-at-least-32-chars',
    BETTER_AUTH_URL: 'http://localhost:3000',
    SSO_ENCRYPTION_KEY: 'a'.repeat(64),
  };

  it('accepts a fully valid environment and converts PORT to a number', () => {
    const result = validate(validEnv);
    expect(result).toEqual({
      NODE_ENV: 'development',
      DEPLOY_ENV: 'local',
      PORT: 4000,
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/tessera',
      DOCS_AUTH_USERNAME: 'tessera',
      REDIS_URL: 'redis://localhost:6379',
      BETTER_AUTH_SECRET: 'a-better-auth-secret-at-least-32-chars',
      BETTER_AUTH_URL: 'http://localhost:3000',
      SSO_ENCRYPTION_KEY: 'a'.repeat(64),
      SSO_TRUSTED_OIDC_ORIGINS: [],
      EMAIL_FROM: 'Tessera <no-reply@tessera.local>',
      FRONTEND_URL: 'http://localhost:5173',
    });
  });

  it('defaults NODE_ENV to production, DEPLOY_ENV to local, and PORT to 3000 when all are missing', () => {
    const result = validate({
      DATABASE_URL: validEnv.DATABASE_URL,
      REDIS_URL: validEnv.REDIS_URL,
      BETTER_AUTH_SECRET: validEnv.BETTER_AUTH_SECRET,
      BETTER_AUTH_URL: validEnv.BETTER_AUTH_URL,
      SSO_ENCRYPTION_KEY: validEnv.SSO_ENCRYPTION_KEY,
    });
    expect(result.NODE_ENV).toBe('production');
    expect(result.DEPLOY_ENV).toBe('local');
    expect(result.PORT).toBe(3000);
    expect(result.DOCS_AUTH_USERNAME).toBe('tessera');
    expect(result.SSO_TRUSTED_OIDC_ORIGINS).toEqual([]);
    expect(result.EMAIL_FROM).toBe('Tessera <no-reply@tessera.local>');
    expect(result.FRONTEND_URL).toBe('http://localhost:5173');
  });

  it('accepts an explicit DEPLOY_ENV value', () => {
    const result = validate({ ...validEnv, DEPLOY_ENV: 'staging' });
    expect(result.DEPLOY_ENV).toBe('staging');
  });

  it('throws when DEPLOY_ENV is set but not one of the known values', () => {
    expect(() => validate({ ...validEnv, DEPLOY_ENV: 'prod' })).toThrow();
  });

  it('throws when DATABASE_URL is missing', () => {
    const { DATABASE_URL: _omit, ...rest } = validEnv;
    expect(() => validate(rest)).toThrow(/DATABASE_URL/);
  });

  it('throws when DATABASE_URL is not a postgres connection string', () => {
    expect(() => validate({ ...validEnv, DATABASE_URL: 'mysql://localhost/db' })).toThrow();
  });

  it('throws when NODE_ENV is set but not one of the known values', () => {
    expect(() => validate({ ...validEnv, NODE_ENV: 'prod' })).toThrow();
  });

  it('throws when PORT is not a positive integer', () => {
    expect(() => validate({ ...validEnv, PORT: 'not-a-number' })).toThrow();
  });

  it('throws when PORT is 0', () => {
    expect(() => validate({ ...validEnv, PORT: '0' })).toThrow();
  });

  it('throws when PORT is above 65535', () => {
    expect(() => validate({ ...validEnv, PORT: '65536' })).toThrow();
  });

  it('accepts the postgres:// scheme as well as postgresql://', () => {
    const result = validate({
      ...validEnv,
      DATABASE_URL: 'postgres://user:pass@localhost:5432/tessera',
    });
    expect(result.DATABASE_URL).toBe('postgres://user:pass@localhost:5432/tessera');
  });

  it('ignores env vars outside the schema instead of leaking them into the app config', () => {
    const result = validate({ ...validEnv, SOME_UNRELATED_VAR: 'leaked' });
    expect(result).not.toHaveProperty('SOME_UNRELATED_VAR');
  });

  it('names the offending variable in the thrown error', () => {
    expect(() => validate({ ...validEnv, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('throws when REDIS_URL is missing', () => {
    const { REDIS_URL: _omit, ...rest } = validEnv;
    expect(() => validate(rest)).toThrow(/REDIS_URL/);
  });

  it('throws when BETTER_AUTH_SECRET is missing', () => {
    const { BETTER_AUTH_SECRET: _omit, ...rest } = validEnv;
    expect(() => validate(rest)).toThrow(/BETTER_AUTH_SECRET/);
  });

  it('throws when BETTER_AUTH_SECRET is shorter than 32 characters', () => {
    expect(() => validate({ ...validEnv, BETTER_AUTH_SECRET: 'too-short' })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
  });

  it('throws when BETTER_AUTH_URL is not a valid URL', () => {
    expect(() => validate({ ...validEnv, BETTER_AUTH_URL: 'not-a-url' })).toThrow(
      /BETTER_AUTH_URL/,
    );
  });

  it('accepts valid smtp:// and smtps:// SMTP_URL values and rejects invalid ones', () => {
    expect(validate({ ...validEnv, SMTP_URL: 'smtp://localhost:1025' }).SMTP_URL).toBe(
      'smtp://localhost:1025',
    );
    expect(
      validate({ ...validEnv, SMTP_URL: 'smtps://user:pass@mail.example.com:465' }).SMTP_URL,
    ).toBe('smtps://user:pass@mail.example.com:465');
    expect(() => validate({ ...validEnv, SMTP_URL: 'http://localhost:1025' })).toThrow(/SMTP_URL/);
    expect(() => validate({ ...validEnv, SMTP_URL: 'smtp://' })).toThrow(/SMTP_URL/);
  });

  it('rejects EMAIL_FROM with CRLF injection or missing @', () => {
    expect(() => validate({ ...validEnv, EMAIL_FROM: 'not-an-email' })).toThrow(/EMAIL_FROM/);
    expect(() =>
      validate({ ...validEnv, EMAIL_FROM: 'a@b.com\r\nBcc: evil@attacker.test' }),
    ).toThrow(/EMAIL_FROM/);
  });

  it('validates optional per-category EMAIL_FROM_* sender overrides and rejects control characters', () => {
    const parsed = validate({
      ...validEnv,
      EMAIL_FROM_NOREPLY: 'Tessera <noreply@notifications.example.com>',
      EMAIL_FROM_SECURITY: 'Tessera Security <security@notifications.example.com>',
      EMAIL_FROM_BILLING: 'Tessera Billing <billing@notifications.example.com>',
      EMAIL_FROM_INFO: 'Tessera <info@notifications.example.com>',
    });
    expect(parsed.EMAIL_FROM_NOREPLY).toBe('Tessera <noreply@notifications.example.com>');
    expect(parsed.EMAIL_FROM_SECURITY).toBe(
      'Tessera Security <security@notifications.example.com>',
    );
    expect(parsed.EMAIL_FROM_BILLING).toBe('Tessera Billing <billing@notifications.example.com>');
    expect(parsed.EMAIL_FROM_INFO).toBe('Tessera <info@notifications.example.com>');

    expect(() =>
      validate({
        ...validEnv,
        EMAIL_FROM_SECURITY: 'sec@example.com\r\nBcc: evil@attacker.test',
      }),
    ).toThrow(/EMAIL_FROM_SECURITY/);
  });

  it('validates optional SUPPORT_EMAIL and E.164 SUPPORT_PHONE without hardcoding defaults', () => {
    const valid = validate({
      ...validEnv,
      SUPPORT_EMAIL: 'support@example.com',
      SUPPORT_PHONE: '+14155550199',
    });
    expect(valid.SUPPORT_EMAIL).toBe('support@example.com');
    expect(valid.SUPPORT_PHONE).toBe('+14155550199');

    expect(() =>
      validate({ ...validEnv, SUPPORT_EMAIL: 'bad@example.com\r\nBcc: evil@test.com' }),
    ).toThrow(/SUPPORT_EMAIL/);
    expect(() => validate({ ...validEnv, SUPPORT_PHONE: '4155550199' })).toThrow(/SUPPORT_PHONE/);
    expect(() => validate({ ...validEnv, SUPPORT_PHONE: '+123' })).toThrow(/SUPPORT_PHONE/);
  });

  it('rejects non-HTTP(S) FRONTEND_URL schemes such as javascript:', () => {
    expect(() => validate({ ...validEnv, FRONTEND_URL: 'not-a-url' })).toThrow(/FRONTEND_URL/);
    expect(() => validate({ ...validEnv, FRONTEND_URL: 'javascript:alert(1)' })).toThrow(
      /FRONTEND_URL/,
    );
  });

  it('throws when SSO_ENCRYPTION_KEY is missing or not 64 hex chars', () => {
    const { SSO_ENCRYPTION_KEY: _omit, ...rest } = validEnv;
    expect(() => validate(rest)).toThrow(/SSO_ENCRYPTION_KEY/);
    expect(() => validate({ ...validEnv, SSO_ENCRYPTION_KEY: 'not-hex' })).toThrow(
      /SSO_ENCRYPTION_KEY/,
    );
    expect(() => validate({ ...validEnv, SSO_ENCRYPTION_KEY: 'a'.repeat(63) })).toThrow(
      /SSO_ENCRYPTION_KEY/,
    );
  });

  it('parses and normalizes comma-separated bare https origins in SSO_TRUSTED_OIDC_ORIGINS', () => {
    const result = validate({
      ...validEnv,
      SSO_TRUSTED_OIDC_ORIGINS:
        ' https://LOGIN.microsoftonline.com/ , https://accounts.google.com ',
    });
    expect(result.SSO_TRUSTED_OIDC_ORIGINS).toEqual([
      'https://login.microsoftonline.com',
      'https://accounts.google.com',
    ]);
  });

  it('rejects non-https, path-bearing, wildcard, and credentialed entries in SSO_TRUSTED_OIDC_ORIGINS', () => {
    expect(() =>
      validate({ ...validEnv, SSO_TRUSTED_OIDC_ORIGINS: 'http://idp.example.com' }),
    ).toThrow(/SSO_TRUSTED_OIDC_ORIGINS/);
    expect(() =>
      validate({ ...validEnv, SSO_TRUSTED_OIDC_ORIGINS: 'https://idp.example.com/path' }),
    ).toThrow(/SSO_TRUSTED_OIDC_ORIGINS/);
    expect(() => validate({ ...validEnv, SSO_TRUSTED_OIDC_ORIGINS: 'https://*' })).toThrow(
      /SSO_TRUSTED_OIDC_ORIGINS/,
    );
    expect(() => validate({ ...validEnv, SSO_TRUSTED_OIDC_ORIGINS: 'https://*.okta.com' })).toThrow(
      /SSO_TRUSTED_OIDC_ORIGINS/,
    );
    expect(() =>
      validate({ ...validEnv, SSO_TRUSTED_OIDC_ORIGINS: 'https://user:pass@idp.example.com' }),
    ).toThrow(/SSO_TRUSTED_OIDC_ORIGINS/);
  });

  it('validates optional OUTBOX_RELAY_DATABASE_URL, DOCS_AUTH_USERNAME, and DOCS_AUTH_PASSWORD', () => {
    const parsed = validate({
      ...validEnv,
      OUTBOX_RELAY_DATABASE_URL: 'postgresql://tessera_outbox_relay:pw@localhost:5432/tessera',
      DOCS_AUTH_USERNAME: 'eng-team',
      DOCS_AUTH_PASSWORD: 'super-secret-staging-password',
    });
    expect(parsed.OUTBOX_RELAY_DATABASE_URL).toBe(
      'postgresql://tessera_outbox_relay:pw@localhost:5432/tessera',
    );
    expect(parsed.DOCS_AUTH_USERNAME).toBe('eng-team');
    expect(parsed.DOCS_AUTH_PASSWORD).toBe('super-secret-staging-password');

    expect(() =>
      validate({ ...validEnv, OUTBOX_RELAY_DATABASE_URL: 'mysql://localhost/db' }),
    ).toThrow(/OUTBOX_RELAY_DATABASE_URL/);
    expect(() => validate({ ...validEnv, DOCS_AUTH_USERNAME: 'bad:user' })).toThrow(
      /DOCS_AUTH_USERNAME/,
    );
    expect(() => validate({ ...validEnv, DOCS_AUTH_PASSWORD: 'too-short' })).toThrow(
      /DOCS_AUTH_PASSWORD/,
    );
  });
});
