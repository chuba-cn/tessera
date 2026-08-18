import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { EnvelopeInterceptor } from './common/interceptors/envelope.interceptor';
import { HealthModule } from './health/health.module';
import { pinoHttpOptions } from './logging.config';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [LoggerModule.forRoot({ pinoHttp: pinoHttpOptions }), HealthModule, PrismaModule],
  controllers: [],
  providers: [{ provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor }],
})
export class AppModule {}
