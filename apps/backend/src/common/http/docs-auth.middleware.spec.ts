import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { EnvConfig } from '../../config/env.schema';
import {
  createBetterAuthDocsGuardMiddleware,
  createDocsBasicAuthMiddleware,
  requiresDocsBasicAuth,
  shouldEnableApiDocs,
} from './docs-auth.middleware';

function makeConfig(overrides: Partial<EnvConfig>): ConfigService<EnvConfig, true> {
  const values: Record<string, unknown> = {
    NODE_ENV: 'development',
    DEPLOY_ENV: 'local',
    DOCS_AUTH_USERNAME: 'tessera',
    DOCS_AUTH_PASSWORD: undefined,
    ...overrides,
  };
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService<EnvConfig, true>;
}

function makeRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body = '';
  const res: Record<string, jest.Mock> = {
    setHeader: jest.fn((k: string, v: string) => {
      headers[k] = v;
    }),
    status: jest.fn((code: number) => {
      statusCode = code;
      return res;
    }),
    type: jest.fn(() => res),
    send: jest.fn((text: string) => {
      body = text;
      return res;
    }),
  };
  return {
    res: res as unknown as Response,
    getStatus: () => statusCode,
    getHeader: (k: string) => headers[k],
    getBody: () => body,
  };
}

describe('docs-auth.middleware', () => {
  it('enables docs on local dev/test, fails closed when DEPLOY_ENV defaults on NODE_ENV=production or staging lacks password, and ALWAYS disables on production', () => {
    expect(shouldEnableApiDocs(makeConfig({ DEPLOY_ENV: 'local', NODE_ENV: 'development' }))).toBe(
      true,
    );
    expect(shouldEnableApiDocs(makeConfig({ DEPLOY_ENV: 'local', NODE_ENV: 'production' }))).toBe(
      false,
    );
    expect(requiresDocsBasicAuth(makeConfig({ DEPLOY_ENV: 'local' }))).toBe(false);

    expect(shouldEnableApiDocs(makeConfig({ DEPLOY_ENV: 'staging' }))).toBe(false);
    expect(
      shouldEnableApiDocs(
        makeConfig({
          NODE_ENV: 'production',
          DEPLOY_ENV: 'staging',
          DOCS_AUTH_PASSWORD: 'super-secret-staging-pass',
        }),
      ),
    ).toBe(true);
    expect(requiresDocsBasicAuth(makeConfig({ DEPLOY_ENV: 'staging' }))).toBe(true);

    expect(
      shouldEnableApiDocs(
        makeConfig({
          NODE_ENV: 'production',
          DEPLOY_ENV: 'production',
          DOCS_AUTH_PASSWORD: 'super-secret-prod-pass',
        }),
      ),
    ).toBe(false);
  });

  it('rejects misconfigured empty/short credentials at construction time', () => {
    expect(() => createDocsBasicAuthMiddleware('', 'super-secret-staging-pass')).toThrow();
    expect(() => createDocsBasicAuthMiddleware('tessera', 'too-short')).toThrow();
  });

  it('rejects missing, non-Basic, colonless, wrong-user, or wrong-pass headers and admits exact credentials (including colons in password)', () => {
    const middleware = createDocsBasicAuthMiddleware('tessera', 'super:secret:staging:pass');
    const next = jest.fn();

    for (const headers of [
      {},
      { authorization: 'Bearer abc' },
      { authorization: `Basic ${Buffer.from('no-colon', 'utf8').toString('base64')}` },
      {
        authorization: `Basic ${Buffer.from('wrong:super:secret:staging:pass', 'utf8').toString('base64')}`,
      },
      { authorization: `Basic ${Buffer.from('tessera:wrong-pass', 'utf8').toString('base64')}` },
    ]) {
      const r = makeRes();
      middleware({ headers } as Request, r.res, next);
      expect(r.getStatus()).toBe(401);
      expect(r.getHeader('WWW-Authenticate')).toContain('Basic realm=');
    }
    expect(next).not.toHaveBeenCalled();

    const okToken = Buffer.from('tessera:super:secret:staging:pass', 'utf8').toString('base64');
    const rOk = makeRes();
    middleware({ headers: { authorization: `basic ${okToken}` } } as Request, rOk.res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(rOk.getHeader('Cache-Control')).toBe('private, no-store');
    expect(rOk.getHeader('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('blocks Better-Auth OpenAPI dot-segment traversal bypass while passing regular auth routes through', () => {
    const basicAuth = createDocsBasicAuthMiddleware('tessera', 'super-secret-staging-pass');
    const guard = createBetterAuthDocsGuardMiddleware(basicAuth);
    const next = jest.fn();

    const rTraversal = makeRes();
    guard(
      { originalUrl: '/api/auth/foo/../open-api/generate-schema', headers: {} } as Request,
      rTraversal.res,
      next,
    );
    expect(rTraversal.getStatus()).toBe(401);

    for (const exactPath of ['/api/auth/reference', '/api/auth/open-api']) {
      const rExact = makeRes();
      guard({ originalUrl: exactPath, headers: {} } as Request, rExact.res, next);
      expect(rExact.getStatus()).toBe(401);
    }
    expect(next).not.toHaveBeenCalled();

    const rNormal = makeRes();
    guard({ originalUrl: '/api/auth/get-session', headers: {} } as Request, rNormal.res, next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
