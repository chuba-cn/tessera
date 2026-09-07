import { Controller, Get, Res, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { PrometheusController } from '@willsoto/nestjs-prometheus';
import type { Response } from 'express';
import { SkipEnvelope } from './common/decorators/skip-envelope.decorator';
import { THROTTLER_NAMES } from './common/throttler-names';
import { MetricsScrapeGuard } from './metrics-scrape.guard';

@SkipThrottle({
  [THROTTLER_NAMES.default]: true,
  [THROTTLER_NAMES.inviteRedeem]: true,
  [THROTTLER_NAMES.submissionDispatch]: true,
  [THROTTLER_NAMES.proctoringIngest]: true,
})
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(MetricsScrapeGuard)
export class MetricsController extends PrometheusController {
  @Get()
  @SkipEnvelope()
  index(@Res({ passthrough: true }) response: Response) {
    return super.index(response);
  }
}
