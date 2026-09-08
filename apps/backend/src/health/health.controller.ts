import { Controller, Get } from '@nestjs/common';
import { HealthCheck, HealthCheckService, PrismaHealthIndicator } from '@nestjs/terminus';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { SkipEnvelope } from '../common/decorators/skip-envelope.decorator';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly prismaIndicator: PrismaHealthIndicator,
    private readonly prisma: PrismaService,
    @InjectPinoLogger(HealthController.name) private readonly logger: PinoLogger,
  ) {}

  @Get()
  @HealthCheck()
  @SkipEnvelope()
  check() {
    this.logger.info({ event: 'health_check_ping' }, 'health check ran');
    return this.health.check([() => this.prismaIndicator.pingCheck('database', this.prisma)]);
  }
}
