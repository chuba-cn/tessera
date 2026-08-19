import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { apiReference } from '@scalar/nestjs-api-reference';
import type { Request, Response } from 'express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { ProblemDetailsFilter } from './common/filters/problem-details.filter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  app.useGlobalFilters(new ProblemDetailsFilter());

  // Only turn on the API docs outside production. The docs page lists every route, every
  // request field, and every response shape. That is exactly the information an attacker
  // wants before they try to break in, and Tessera stores biometric data that NDPA protects,
  // so we don't want that map sitting open to the public internet. For now, "off in
  // production" is the whole safeguard. Once Epic 1 adds real login (SSO), the better fix is
  // to put the docs behind that login instead of hiding them with an environment check.
  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('Tessera API')
      .setDescription('Internal API - assessment engine, proctoring, HR dashboard')
      .setVersion('0.1')
      .build();

    const document = SwaggerModule.createDocument(app, config);

    // /openapi.json is registered as its own exact route, separate from the /reference mount
    // below. If we had instead let /reference catch every path under it, a mistyped URL like
    // /reference/typo would come back as 200 OK with the docs page, instead of the 404 it
    // should get. A wrong URL should fail loudly, not quietly succeed.
    app.getHttpAdapter().get('/openapi.json', (_req: Request, res: Response) => {
      res.json(document);
    });
    app.use('/reference', apiReference({ content: document }));
  }

  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
