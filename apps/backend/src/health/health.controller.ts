import { Controller, Get, Query } from '@nestjs/common';
import { ApiQuery, type SchemaObject } from '@nestjs/swagger';
import { HealthCheck, HealthCheckService, PrismaHealthIndicator } from '@nestjs/terminus';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { SkipEnvelope } from '../common/decorators/skip-envelope.decorator';
import { apischema } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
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
  ) {}

  @Get()
  @HealthCheck()
  @SkipEnvelope()
  @ApiQuery({
    name: 'compact',
    required: false,
    // This cast is safe because HealthCheckQuerySchema always has a `compact` field, so this
    // property will always exist once the schema is converted. We have to cast in two steps,
    // through `unknown` first, because TypeScript's JSON Schema type and its OpenAPI
    // SchemaObject type describe things differently enough that it will not allow a direct
    // cast between them.
    schema: apischema(HealthCheckQuerySchema).properties?.compact as unknown as SchemaObject,
  })
  async check(
    @Query(new ValibotValidationPipe(HealthCheckQuerySchema))
    query: HealthCheckQueryOutput,
  ) {
    this.logger.info({ event: 'health_check_ping', compact: query.compact }, 'health check ran');

    const result = await this.health.check([
      () => this.prismaIndicator.pingCheck('database', this.prisma),
    ]);

    return query.compact ? { status: result.status } : result;
  }
}
