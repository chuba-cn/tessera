import * as v from 'valibot';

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
});

export type EnvConfig = v.InferOutput<typeof EnvSchema>;

export function validate(config: Record<string, unknown>): EnvConfig {
  const result = v.safeParse(EnvSchema, config);

  if (!result.success) {
    // Every validator above is given its own explicit message, so issue.message here is
    // always a message we wrote ourselves. It never echoes the actual value someone typed
    // into the environment variable, which matters once this schema grows to cover secrets
    // like API keys, not just NODE_ENV/PORT/DATABASE_URL.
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
