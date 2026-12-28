import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { extractClientIp } from './client-ip';
import { RateLimitService } from './rate-limit.service';
import {
  RATE_LIMIT_METADATA_KEY,
  RATE_LIMIT_POLICIES,
  type RateLimitPolicy,
  type RateLimitRequest,
  SKIP_RATE_LIMIT_METADATA_KEY,
} from './rate-limit.types';

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimit: RateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const targets = [context.getHandler(), context.getClass()];
    const skipped = this.reflector.getAllAndOverride<boolean>(
      SKIP_RATE_LIMIT_METADATA_KEY,
      targets,
    );
    if (skipped) {
      return true;
    }

    const declared =
      this.reflector.getAllAndOverride<RateLimitPolicy[]>(RATE_LIMIT_METADATA_KEY, targets) ?? [];
    const ipPolicies = declared.filter((policy) => policy.scope === 'ip');
    const policiesToRun = ipPolicies.length > 0 ? ipPolicies : [RATE_LIMIT_POLICIES.apiIpBackstop];

    const http = context.switchToHttp();
    const req = http.getRequest<RateLimitRequest>();
    const res = http.getResponse<Response>();
    const clientIp = extractClientIp(req);

    for (const policy of policiesToRun) {
      await this.rateLimit.enforce(policy, clientIp, res);
    }

    return true;
  }
}
