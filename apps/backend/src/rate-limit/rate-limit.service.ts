import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { WideEventService } from '../common/wide-event/wide-event.service';
import { GcraRedisStore } from './gcra-redis.store';
import type { RateLimitDecision, RateLimitPolicy } from './rate-limit.types';

function formatPolicyItem(d: RateLimitDecision): string {
  return `"${d.policyName}";q=${d.limit};w=${d.windowSeconds}`;
}

function formatStateItem(d: RateLimitDecision): string {
  return `"${d.policyName}";r=${d.remaining};t=${d.resetAfterSeconds}`;
}

function appendStructuredHeader(res: Response, name: string, value: string): void {
  const existing = res.getHeader(name);
  if (typeof existing === 'string' && existing.length > 0) {
    res.setHeader(name, `${existing}, ${value}`);
    return;
  }
  res.setHeader(name, value);
}

@Injectable()
export class RateLimitService {
  constructor(
    private readonly store: GcraRedisStore,
    private readonly wideEvent: WideEventService,
  ) {}

  async enforce(
    policy: RateLimitPolicy,
    subject: string,
    res: Response,
    costOverride?: number,
  ): Promise<RateLimitDecision> {
    const decision = await this.store.consume(policy, subject, costOverride);

    if (decision.degraded) {
      this.wideEvent.enrich({ rateLimitDegraded: true });
    }

    appendStructuredHeader(res, 'RateLimit-Policy', formatPolicyItem(decision));
    appendStructuredHeader(res, 'RateLimit', formatStateItem(decision));

    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      this.wideEvent.enrich({
        rateLimited: true,
        rateLimit: {
          policy: decision.policyName,
          scope: decision.scope,
          limit: decision.limit,
          retryAfterSec: decision.retryAfterSeconds,
          degraded: decision.degraded,
        },
      });
      throw new HttpException(
        `Too many requests (${decision.policyName}). Retry after ${decision.retryAfterSeconds}s.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return decision;
  }

  /**
   * Burns 1 failure token from a penalty bucket (e.g. invalid invite token redemption).
   * Failures within the budget keep their original error; the first failure past it becomes a 429.
   */
  async recordPenalty(policy: RateLimitPolicy, subject: string, res: Response): Promise<void> {
    await this.enforce(policy, subject, res, 1);
  }
}
