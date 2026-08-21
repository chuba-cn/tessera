import './instrument';
import './tracing';

import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { apiReference } from '@scalar/nestjs-api-reference';
import type { Request, Response } from 'express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import type { EnvConfig } from './config/env.schema';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  const configService = app.get<ConfigService<EnvConfig, true>>(ConfigService);

  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  // ProblemDetailsFilter is registered as an APP_FILTER provider in app.module.ts, not
  // constructed here - it now depends on WideEventService, and `new ProblemDetailsFilter()`
  // would bypass Nest's DI container entirely, leaving that dependency unresolved.

  if (configService.get('NODE_ENV', { infer: true }) === 'development') {
    const config = new DocumentBuilder()
      .setTitle('Tessera API')
      .setDescription('Internal API - assessment engine, proctoring, HR dashboard')
      .setVersion('0.1')
      .build();

    const document = SwaggerModule.createDocument(app, config);

    app.getHttpAdapter().get('/openapi.json', (_req: Request, res: Response) => {
      res.json(document);
    });
    app.use('/reference', apiReference({ content: document }));
  }

  await app.listen(configService.get('PORT', { infer: true }));
}
bootstrap();
