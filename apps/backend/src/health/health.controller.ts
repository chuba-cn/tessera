import { Controller, Get, Query } from '@nestjs/common';
import { ApiQuery, type SchemaObject } from '@nestjs/swagger';
import { HealthCheck, HealthCheckService, PrismaHealthIndicator } from '@nestjs/terminus';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { SkipEnvelope } from '../common/decorators/skip-envelope.decorator';
import { apischema } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
import { WideEventService } from '../common/wide-event/wide-event.service';
import { PrismaService } from '../prisma/prisma.service';
import { type HealthCheckQueryOutput, HealthCheckQuerySchema } from './schemas';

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

    // Terminus's own default is 1000ms - fine against a same-host CI Postgres, too tight against
    // a real Neon branch over the internet, where the earlier assertion tightening in the health
    // e2e test (requiring 200, not tolerating 503) turned a pre-existing latency margin into an
    // occasional real test failure.
    const result = await this.health.check([
      () => this.prismaIndicator.pingCheck('database', this.prisma, { timeout: 5000 }),
    ]);

    return query.compact ? { status: result.status } : result;
  }
}
