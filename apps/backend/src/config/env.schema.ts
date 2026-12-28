import * as v from 'valibot';

const HttpsOriginSchema = v.pipe(
  v.string(),
  v.trim(),
  v.url('Each entry in SSO_TRUSTED_OIDC_ORIGINS must be a valid URL'),
  v.check((raw) => {
    if (raw.includes('*') || raw.includes('?')) {
      return false;
    }
    try {
      const parsed = new URL(raw);
      return (
        parsed.protocol === 'https:' &&
        parsed.username === '' &&
        parsed.password === '' &&
        parsed.pathname === '/' &&
        parsed.search === '' &&
        parsed.hash === ''
      );
    } catch {
      return false;
    }
  }, 'Each entry in SSO_TRUSTED_OIDC_ORIGINS must be a bare https:// origin without wildcards, credentials, path, query, or hash'),
  v.transform((raw) => new URL(raw).origin),
);

function isValidSmtpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'smtp:' || parsed.protocol === 'smtps:') && parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

const EmailFromSchema = (envName: string) =>
  v.pipe(
    v.string(`${envName} must be a string`),
    v.regex(
      /^[^\p{Cc}]+@[^\p{Cc}]+$/u,
      `${envName} must be a valid sender email address without control characters`,
    ),
  );

export const EnvSchema = v.object({
  NODE_ENV: v.optional(
    v.picklist(
      ['development', 'test', 'staging', 'production'],
      'NODE_ENV must be one of: development, test, staging, production',
    ),
    'production',
  ),
  PORT: v.optional(
    v.pipe(
      v.string('PORT must be a string'),
      v.regex(/^\d+$/, 'PORT must be a positive integer'),
      v.transform(Number),
      v.number('PORT must be a number'),
      v.minValue(1, 'PORT must be at least 1'),
      v.maxValue(65535, 'PORT must be at most 65535'),
    ),
    '3000',
  ),
  DATABASE_URL: v.pipe(
    v.string('DATABASE_URL must be a string'),
    v.regex(/^postgres(ql)?:\/\//, 'DATABASE_URL must be a postgres connection string'),
  ),
  SENTRY_DSN: v.optional(v.pipe(v.string(), v.url('SENTRY_DSN must be a valid URL'))),
  OTEL_EXPORTER_OTLP_ENDPOINT: v.optional(
    v.pipe(v.string(), v.url('OTEL_EXPORTER_OTLP_ENDPOINT must be a valid URL')),
  ),
  OTEL_EXPORTER_OTLP_TOKEN: v.optional(v.string()),
  DEPLOY_ENV: v.optional(
    v.picklist(
      ['local', 'staging', 'production'],
      'DEPLOY_ENV must be one of: local, staging, production',
    ),
    'local',
  ),
  REDIS_URL: v.pipe(
    v.string('REDIS_URL must be a string'),
    v.regex(/^rediss?:\/\//, 'REDIS_URL must be a redis connection string'),
  ),
  BETTER_AUTH_SECRET: v.pipe(
    v.string('BETTER_AUTH_SECRET must be a string'),
    v.minLength(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
  ),
  BETTER_AUTH_URL: v.pipe(
    v.string('BETTER_AUTH_URL must be a string'),
    v.url('BETTER_AUTH_URL must be a valid URL'),
  ),
  SSO_ENCRYPTION_KEY: v.pipe(
    v.string('SSO_ENCRYPTION_KEY must be a string'),
    v.regex(
      /^[0-9a-fA-F]{64}$/,
      'SSO_ENCRYPTION_KEY must be a 64-character hex string (generate with `openssl rand -hex 32`)',
    ),
  ),
  SSO_TRUSTED_OIDC_ORIGINS: v.optional(
    v.pipe(
      v.string(),
      v.transform((raw) =>
        raw
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item.length > 0),
      ),
      v.array(HttpsOriginSchema),
    ),
    '',
  ),
  GOOGLE_CLIENT_ID: v.optional(v.pipe(v.string(), v.minLength(1))),
  GOOGLE_CLIENT_SECRET: v.optional(v.pipe(v.string(), v.minLength(1))),
  MICROSOFT_CLIENT_ID: v.optional(v.pipe(v.string(), v.minLength(1))),
  MICROSOFT_CLIENT_SECRET: v.optional(v.pipe(v.string(), v.minLength(1))),
  GITHUB_CLIENT_ID: v.optional(v.pipe(v.string(), v.minLength(1))),
  GITHUB_CLIENT_SECRET: v.optional(v.pipe(v.string(), v.minLength(1))),
  RESEND_API_KEY: v.optional(v.pipe(v.string(), v.minLength(1))),
  SMTP_URL: v.optional(
    v.pipe(
      v.string('SMTP_URL must be a string'),
      v.check(isValidSmtpUrl, 'SMTP_URL must be a valid smtp:// or smtps:// URL with a hostname'),
    ),
  ),
  EMAIL_FROM: v.optional(
    v.pipe(
      v.string('EMAIL_FROM must be a string'),
      v.regex(
        /^[^\p{Cc}]+@[^\p{Cc}]+$/u,
        'EMAIL_FROM must be a valid sender email address without control characters',
      ),
    ),
    'Tessera <no-reply@tessera.local>',
  ),
  EMAIL_FROM_NOREPLY: v.optional(EmailFromSchema('EMAIL_FROM_NOREPLY')),
  EMAIL_FROM_SECURITY: v.optional(EmailFromSchema('EMAIL_FROM_SECURITY')),
  EMAIL_FROM_BILLING: v.optional(EmailFromSchema('EMAIL_FROM_BILLING')),
  EMAIL_FROM_INFO: v.optional(EmailFromSchema('EMAIL_FROM_INFO')),
  SUPPORT_EMAIL: v.optional(
    v.pipe(
      v.string('SUPPORT_EMAIL must be a string'),
      v.regex(
        /^[^\s\p{Cc}@]+@[^\s\p{Cc}@]+\.[^\s\p{Cc}@]+$/u,
        'SUPPORT_EMAIL must be a valid email address without control characters',
      ),
    ),
  ),
  SUPPORT_PHONE: v.optional(
    v.pipe(
      v.string('SUPPORT_PHONE must be a string'),
      v.regex(
        /^\+[1-9]\d{6,14}$/,
        'SUPPORT_PHONE must be a valid E.164 phone number (e.g. +1234567890)',
      ),
    ),
  ),
  FRONTEND_URL: v.optional(
    v.pipe(
      v.string('FRONTEND_URL must be a string'),
      v.url('FRONTEND_URL must be a valid URL'),
      v.regex(/^https?:\/\//, 'FRONTEND_URL must start with http:// or https://'),
    ),
    'http://localhost:5173',
  ),
  OUTBOX_RELAY_DATABASE_URL: v.optional(
    v.pipe(
      v.string('OUTBOX_RELAY_DATABASE_URL must be a string'),
      v.regex(
        /^postgres(ql)?:\/\//,
        'OUTBOX_RELAY_DATABASE_URL must be a postgres connection string',
      ),
    ),
  ),
  DOCS_AUTH_USERNAME: v.optional(
    v.pipe(
      v.string('DOCS_AUTH_USERNAME must be a string'),
      v.trim(),
      v.minLength(1, 'DOCS_AUTH_USERNAME must not be empty'),
      v.regex(/^[^\p{Cc}:]+$/u, 'DOCS_AUTH_USERNAME must not contain control characters or colons'),
    ),
    'tessera',
  ),
  DOCS_AUTH_PASSWORD: v.optional(
    v.pipe(
      v.string('DOCS_AUTH_PASSWORD must be a string'),
      v.minLength(16, 'DOCS_AUTH_PASSWORD must be at least 16 characters'),
      v.regex(/^[^\p{Cc}]+$/u, 'DOCS_AUTH_PASSWORD must not contain control characters'),
    ),
  ),
});

export type EnvConfig = v.InferOutput<typeof EnvSchema>;

export function validate(config: Record<string, unknown>): EnvConfig {
  const result = v.safeParse(EnvSchema, config);

  if (!result.success) {
    const details = result.issues
      .map((issue) => {
        const key = issue.path?.map((p) => p.key).join('.') ?? '(root)';
        return `${key}: ${issue.message}`;
      })
      .join('; ');
    throw new Error(`Invalid environment configuration - ${details}`);
  }

  return result.output;
}
