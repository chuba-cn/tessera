import { Controller, Get, Query } from '@nestjs/common';
import { ApiQuery, type SchemaObject } from '@nestjs/swagger';
import { HealthCheck, HealthCheckService, PrismaHealthIndicator } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { SkipEnvelope } from '../common/decorators/skip-envelope.decorator';
import { apischema } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
import { THROTTLER_NAMES } from '../common/throttler-names';
import { WideEventService } from '../common/wide-event/wide-event.service';
import { PrismaService } from '../prisma/prisma.service';
import { type HealthCheckQueryOutput, HealthCheckQuerySchema } from './schemas';

@SkipThrottle({
  [THROTTLER_NAMES.default]: true,
  [THROTTLER_NAMES.inviteRedeem]: true,
  [THROTTLER_NAMES.submissionDispatch]: true,
  [THROTTLER_NAMES.proctoringIngest]: true,
})
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly prismaIndicator: PrismaHealthIndicator,
    private readonly prisma: PrismaService,
    @InjectPinoLogger(HealthController.name)
    private readonly logger: PinoLogger,
    private readonly wideEvent: WideEventService,
  ) {}

  @Get()
  @HealthCheck()
  @SkipEnvelope()
  @ApiQuery({
    name: 'compact',
    required: false,
    schema: apischema(HealthCheckQuerySchema).properties?.compact as unknown as SchemaObject,
  })
  async check(
    @Query(new ValibotValidationPipe(HealthCheckQuerySchema))
    query: HealthCheckQueryOutput,
  ) {
    this.wideEvent.enrich({ checkType: 'liveness' });
    this.logger.info({ event: 'health_check_ping', compact: query.compact }, 'health check ran');

    const result = await this.health.check([
      () =>
        this.prismaIndicator.pingCheck('database', this.prisma, {
          timeout: 5000,
        }),
    ]);

    return query.compact ? { status: result.status } : result;
  }
}
