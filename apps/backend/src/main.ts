import './instrument';
import './tracing';

import { VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { apiReference } from '@scalar/nestjs-api-reference';
import { toNodeHandler } from 'better-auth/node';
import { json, type Request, type Response, urlencoded } from 'express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { BetterAuthService } from './auth';
import {
  createBetterAuthDocsGuardMiddleware,
  createDocsBasicAuthMiddleware,
  requiresDocsBasicAuth,
  shouldEnableApiDocs,
} from './common/http/docs-auth.middleware';
import type { EnvConfig } from './config/env.schema';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    bufferLogs: true,
  });

  const configService = app.get<ConfigService<EnvConfig, true>>(ConfigService);

  app.useLogger(app.get(Logger));
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });

  const expressApp = app.getHttpAdapter().getInstance();
  const docsEnabled = shouldEnableApiDocs(configService);
  const docsAuthMiddleware =
    docsEnabled && requiresDocsBasicAuth(configService)
      ? createDocsBasicAuthMiddleware(
          configService.get('DOCS_AUTH_USERNAME', { infer: true }),
          configService.get('DOCS_AUTH_PASSWORD', { infer: true }) ?? '',
        )
      : null;

  if (docsAuthMiddleware) {
    expressApp.use('/api/auth', createBetterAuthDocsGuardMiddleware(docsAuthMiddleware));
  }
  const betterAuthService = app.get(BetterAuthService);
  expressApp.all('/api/auth/*splat', toNodeHandler(betterAuthService.auth));
  expressApp.use(json({ limit: '1mb' }));
  expressApp.use(urlencoded({ extended: true, limit: '1mb' }));

  if (docsEnabled) {
    const config = new DocumentBuilder()
      .setTitle('Tessera API')
      .setDescription('Internal API - assessment engine, proctoring, ATS, HR dashboard')
      .setVersion('0.1')
      .build();

    const document = SwaggerModule.createDocument(app, config);

    if (docsAuthMiddleware) {
      expressApp.use('/openapi.json', docsAuthMiddleware);
      expressApp.use('/reference', docsAuthMiddleware);
    }

    app.getHttpAdapter().get('/openapi.json', (_req: Request, res: Response) => {
      res.json(document);
    });
    app.use(
      '/reference',
      apiReference({
        sources: [
          {
            title: 'Tessera API',
            slug: 'tessera-api',
            content: document,
            default: true,
          },
          {
            title: 'Better-Auth API',
            slug: 'better-auth',
            url: '/api/auth/open-api/generate-schema',
          },
        ],
      }),
    );
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    let exitCode = 0;
    try {
      await app.close();
    } catch {
      exitCode = 1;
    } finally {
      // Loaded lazily so the bare `import './tracing'` at line 2 stays above NestJS/Express
      // (Biome's organizeImports would otherwise sort a named import below AppModule, breaking OTel
      // auto-instrumentation).
      try {
        const { shutdownTelemetry } = await import('./tracing.js');
        await shutdownTelemetry();
      } catch {
        // Best-effort flush during shutdown; never block process.exit.
      }
    }
    process.exit(exitCode);
  };

  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());

  await app.listen(configService.get('PORT', { infer: true }));
}
bootstrap();
