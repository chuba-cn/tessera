import { Controller, Get, Res, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import { PrometheusController } from '@willsoto/nestjs-prometheus';
import type { Response } from 'express';
import { SkipEnvelope } from './common/decorators/skip-envelope.decorator';
import { MetricsScrapeGuard } from './metrics-scrape.guard';

@Controller({ version: VERSION_NEUTRAL })
@UseGuards(MetricsScrapeGuard)
export class MetricsController extends PrometheusController {
  @Get()
  @SkipEnvelope()
  index(@Res({ passthrough: true }) response: Response) {
    return super.index(response);
  }
}
