import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { RateLimitService } from './rate-limit.service';
import {
  RATE_LIMIT_METADATA_KEY,
  RATE_LIMIT_POLICIES,
  type RateLimitPolicy,
  type RateLimitRequest,
  SKIP_RATE_LIMIT_METADATA_KEY,
} from './rate-limit.types';

@Injectable()
export class IdentityRateLimitInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimit: RateLimitService,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const targets = [context.getHandler(), context.getClass()];
    const skipped = this.reflector.getAllAndOverride<boolean>(
      SKIP_RATE_LIMIT_METADATA_KEY,
      targets,
    );
    if (skipped) {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest<RateLimitRequest>();
    const res = http.getResponse<Response>();
    const orgId = req.orgMembership?.orgId;
    const userId = req.authSession?.user?.id;
    const attemptId = req.candidateAttempt?.attemptId;

    if (!orgId && !userId && !attemptId) {
      return next.handle();
    }

    const declared =
      this.reflector.getAllAndOverride<RateLimitPolicy[]>(RATE_LIMIT_METADATA_KEY, targets) ?? [];
    const identityPolicies = declared.filter((policy) => policy.scope !== 'ip');
    const subjects = { ip: undefined, org: orgId, user: userId, attempt: attemptId };

    if (identityPolicies.length > 0) {
      let enforcedAny = false;
      for (const policy of identityPolicies) {
        const subject = subjects[policy.scope];
        if (subject) {
          await this.rateLimit.enforce(policy, subject, res);
          enforcedAny = true;
        }
      }
      if (enforcedAny) {
        return next.handle();
      }
    }

    if (userId) {
      await this.rateLimit.enforce(RATE_LIMIT_POLICIES.apiUserDefault, userId, res);
    }
    if (orgId) {
      await this.rateLimit.enforce(RATE_LIMIT_POLICIES.apiOrgDefault, orgId, res);
    }

    return next.handle();
  }
}
