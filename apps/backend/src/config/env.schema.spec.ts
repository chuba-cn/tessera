import { validate } from './env.schema';

describe('validate (environment config)', () => {
  const validEnv = {
    NODE_ENV: 'development',
    PORT: '4000',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/tessera',
    REDIS_URL: 'redis://localhost:6379',
    METRICS_SCRAPE_TOKEN: 'a-token-that-is-at-least-16-chars',
  };

  it('accepts a fully valid environment and converts PORT to a number', () => {
    const result = validate(validEnv);
    expect(result).toEqual({
      NODE_ENV: 'development',
      DEPLOY_ENV: 'local',
      PORT: 4000,
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/tessera',
      REDIS_URL: 'redis://localhost:6379',
      METRICS_SCRAPE_TOKEN: 'a-token-that-is-at-least-16-chars',
    });
  });

  it('defaults NODE_ENV to production, DEPLOY_ENV to local, and PORT to 3000 when all are missing', () => {
    const result = validate({
      DATABASE_URL: validEnv.DATABASE_URL,
      REDIS_URL: 'redis://localhost:6379',
      METRICS_SCRAPE_TOKEN: validEnv.METRICS_SCRAPE_TOKEN,
    });
    expect(result.NODE_ENV).toBe('production');
    expect(result.DEPLOY_ENV).toBe('local');
    expect(result.PORT).toBe(3000);
  });

  it('accepts an explicit DEPLOY_ENV value', () => {
    const result = validate({ ...validEnv, DEPLOY_ENV: 'staging' });
    expect(result.DEPLOY_ENV).toBe('staging');
  });

  it('throws when DEPLOY_ENV is set but not one of the known values', () => {
    expect(() => validate({ ...validEnv, DEPLOY_ENV: 'prod' })).toThrow();
  });

  it('throws when DATABASE_URL is missing', () => {
    expect(() =>
      validate({
        NODE_ENV: 'development',
        PORT: '3000',
        REDIS_URL: validEnv.REDIS_URL,
        METRICS_SCRAPE_TOKEN: validEnv.METRICS_SCRAPE_TOKEN,
      }),
    ).toThrow(/DATABASE_URL/);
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

  it('throws when METRICS_SCRAPE_TOKEN is missing', () => {
    const { METRICS_SCRAPE_TOKEN: _omit, ...rest } = validEnv;
    expect(() => validate(rest)).toThrow();
  });

  it('throws when METRICS_SCRAPE_TOKEN is shorter than 16 characters', () => {
    expect(() => validate({ ...validEnv, METRICS_SCRAPE_TOKEN: 'too-short' })).toThrow();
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
    expect(() =>
      validate({
        NODE_ENV: 'development',
        PORT: '3000',
        DATABASE_URL: validEnv.DATABASE_URL,
        METRICS_SCRAPE_TOKEN: validEnv.METRICS_SCRAPE_TOKEN,
      }),
    ).toThrow(/REDIS_URL/);
  });
});
