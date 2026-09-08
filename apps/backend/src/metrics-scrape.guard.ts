import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { EnvConfig } from './config/env.schema';

// /metrics has no per-user identity to authenticate against - there's no candidate or org
// session on this route, just a scrape target. A static bearer token (the same pattern
// Prometheus/Grafana Agent scrape configs already use for authenticated targets) is what's
// actually appropriate here, not a full auth system this route has no business depending on.
@Injectable()
export class MetricsScrapeGuard implements CanActivate {
  constructor(private readonly configService: ConfigService<EnvConfig, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const token = this.configService.get('METRICS_SCRAPE_TOKEN', { infer: true });
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers.authorization;

    if (header !== `Bearer ${token}`) {
      throw new UnauthorizedException('Invalid or missing scrape token');
    }
    return true;
  }
}
