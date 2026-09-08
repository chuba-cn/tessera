import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { SentryModule } from '@sentry/nestjs/setup';
import { PrometheusModule } from '@willsoto/nestjs-prometheus';
import { ClsModule } from 'nestjs-cls';
import { LoggerModule } from 'nestjs-pino';
import { ProblemDetailsFilter } from './common/filters/problem-details.filter';
import { AppThrottlerGuard } from './common/guards/app-throttler.guard';
import { EnvelopeInterceptor } from './common/interceptors/envelope.interceptor';
import { WideEventInterceptor } from './common/interceptors/wide-event.interceptor';
import { THROTTLER_NAMES } from './common/throttler-names';
import { WideEventModule } from './common/wide-event/wide-event.module';
import { type EnvConfig, validate } from './config/env.schema';
import { HealthModule } from './health';
import { buildPinoHttpOptions } from './logging.config';
import { MetricsController } from './metrics.controller';
import { PrismaModule } from './prisma/prisma.module';
import { ThrottlerRedisStorage } from './throttler-redis.storage';
import { ThrottlerStorageModule } from './throttler-storage.module';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

@Module({
  imports: [
    ClsModule.forRoot({
      global: true,
      middleware: {
        mount: true,
        generateId: true,
        idGenerator: (req) => {
          const inbound = req.headers['x-request-id'];
          return typeof inbound === 'string' && REQUEST_ID_PATTERN.test(inbound)
            ? inbound
            : randomUUID();
        },
        setup: (cls, req) => {
          cls.set('wideEvent', {
            requestId: cls.getId(),
            timestamp: new Date().toISOString(),
            method: req.method,
            path: req.path,
            service: 'tessera-backend',
          });
        },
      },
    }),
    SentryModule.forRoot(),
    ConfigModule.forRoot({ isGlobal: true, validate }),
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService<EnvConfig, true>) => ({
        pinoHttp: buildPinoHttpOptions(configService),
      }),
    }),
    ThrottlerModule.forRootAsync({
      imports: [ThrottlerStorageModule],
      inject: [ThrottlerRedisStorage],
      useFactory: (storage: ThrottlerRedisStorage) => ({
        throttlers: [
          { name: THROTTLER_NAMES.default, ttl: 60_000, limit: 100 },
          { name: THROTTLER_NAMES.inviteRedeem, ttl: 60_000, limit: 100 },
          { name: THROTTLER_NAMES.submissionDispatch, ttl: 60_000, limit: 100 },
          { name: THROTTLER_NAMES.proctoringIngest, ttl: 60_000, limit: 100 },
        ],
        storage,
      }),
    }),
    PrometheusModule.register({ controller: MetricsController }),
    HealthModule,
    PrismaModule,
    WideEventModule,
  ],
  controllers: [],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
    { provide: APP_INTERCEPTOR, useClass: WideEventInterceptor },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
  ],
})
export class AppModule {}
