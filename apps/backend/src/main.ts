import './instrument';
import './tracing';

import { VersioningType } from '@nestjs/common';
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
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });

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
