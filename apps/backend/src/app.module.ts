import { randomUUID } from 'node:crypto';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { SentryModule } from '@sentry/nestjs/setup';
import { ClsModule } from 'nestjs-cls';
import { LoggerModule } from 'nestjs-pino';
import { AuditModule } from './audit';
import { AuthModule } from './auth';
import { BrandingModule } from './branding';
import { ProblemDetailsFilter } from './common/filters/problem-details.filter';
import { EnvelopeInterceptor } from './common/interceptors/envelope.interceptor';
import { WideEventInterceptor } from './common/interceptors/wide-event.interceptor';
import { buildBaseWideEvent } from './common/wide-event/base-wide-event';
import { WideEventModule } from './common/wide-event/wide-event.module';
import { type EnvConfig, validate } from './config/env.schema';
import { EntitlementsModule } from './entitlements';
import { HealthModule } from './health';
import { buildPinoHttpOptions } from './logging.config';
import { NotificationsModule } from './notifications';
import { OutboxModule } from './outbox';
import { PrismaModule } from './prisma/prisma.module';
import { QuestionsModule } from './questions';
import { IdentityRateLimitInterceptor, RateLimitGuard, RateLimitModule } from './rate-limit';
import { SsoModule } from './sso';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function parseBullRedisConnection(redisUrl: string) {
  const url = new URL(redisUrl);
  const dbMatch = /^\/(\d+)$/.exec(url.pathname);
  const familyParam = url.searchParams.get('family');
  const family =
    familyParam === '0' || familyParam === '4' || familyParam === '6'
      ? Number(familyParam)
      : undefined;
  return {
    host: url.hostname.replace(/^\[(.*)\]$/, '$1'),
    port: url.port ? Number(url.port) : 6379,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: dbMatch ? Number(dbMatch[1]) : undefined,
    family,
    tls: url.protocol === 'rediss:' ? {} : undefined,
    // BullMQ blocking workers require maxRetriesPerRequest: null.
    maxRetriesPerRequest: null,
  };
}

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
          cls.set('wideEvent', buildBaseWideEvent(cls, req));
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
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService<EnvConfig, true>) => ({
        connection: parseBullRedisConnection(configService.get('REDIS_URL', { infer: true })),
      }),
    }),
    RateLimitModule,
    AuditModule,
    OutboxModule,
    NotificationsModule,
    AuthModule,
    BrandingModule,
    HealthModule,
    PrismaModule,
    WideEventModule,
    EntitlementsModule,
    QuestionsModule,
    SsoModule,
  ],
  controllers: [],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
    { provide: APP_INTERCEPTOR, useClass: WideEventInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdentityRateLimitInterceptor },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class AppModule {}
