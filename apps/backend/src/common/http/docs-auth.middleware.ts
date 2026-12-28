import { createHash, timingSafeEqual } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import type { EnvConfig } from '../../config/env.schema';

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf-8').digest();
}

function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

export function shouldEnableApiDocs(configService: ConfigService<EnvConfig, true>): boolean {
  const deployEnv = configService.get('DEPLOY_ENV', { infer: true });
  if (deployEnv === 'production') {
    return false;
  }

  if (deployEnv === 'local') {
    // Fail closed if DEPLOY_ENV was omitted on a NODE_ENV=production host.
    const nodeEnv = configService.get('NODE_ENV', { infer: true });
    return nodeEnv === 'development' || nodeEnv === 'test';
  }

  // On staging, we fail closed (404) unless DOCS_AUTH_PASSWORD is explicitly configured.
  const password = configService.get('DOCS_AUTH_PASSWORD', { infer: true });
  return typeof password === 'string' && password.length >= 16;
}

export function requiresDocsBasicAuth(configService: ConfigService<EnvConfig, true>): boolean {
  return configService.get('DEPLOY_ENV', { infer: true }) === 'staging';
}

export function createDocsBasicAuthMiddleware(expectedUsername: string, expectedPassword: string) {
  if (!expectedUsername || expectedPassword.length < 16) {
    throw new Error(
      'Staging API docs Basic Auth requires a non-empty username and 16+ char password',
    );
  }

  return (req: Request, res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? /^Basic\s+(\S+)$/i.exec(header.trim()) : null;

    if (match) {
      const decoded = Buffer.from(match[1], 'base64').toString('utf-8');
      const sepIndex = decoded.indexOf(':');
      if (sepIndex > 0) {
        const providedUser = decoded.slice(0, sepIndex);
        const providedPass = decoded.slice(sepIndex + 1);
        const userOk = safeEqual(providedUser, expectedUsername);
        const passOk = safeEqual(providedPass, expectedPassword);

        if (userOk && passOk) {
          res.setHeader('Cache-Control', 'private, no-store');
          res.setHeader('X-Robots-Tag', 'noindex, nofollow');
          next();
          return;
        }
      }
    }

    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('WWW-Authenticate', 'Basic realm="Tessera Staging API Docs", charset="UTF-8"');
    res.status(401).type('text/plain').send('Authentication required for Staging API Docs');
  };
}

export function createBetterAuthDocsGuardMiddleware(
  docsAuthMiddleware: (req: Request, res: Response, next: NextFunction) => void,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    let normalizedPath: string;

    try {
      normalizedPath = new URL(req.originalUrl, 'http://localhost').pathname.toLowerCase();
    } catch {
      res.status(400).type('text/plain').send('Malformed request URL');
      return;
    }

    const isDocRoute =
      normalizedPath === '/api/auth/open-api' ||
      normalizedPath.startsWith('/api/auth/open-api/') ||
      normalizedPath === '/api/auth/reference' ||
      normalizedPath.startsWith('/api/auth/reference/');

    if (isDocRoute) {
      docsAuthMiddleware(req, res, next);
      return;
    }

    next();
  };
}
