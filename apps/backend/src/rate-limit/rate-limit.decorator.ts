import { SetMetadata } from '@nestjs/common';
import {
  RATE_LIMIT_METADATA_KEY,
  type RateLimitPolicy,
  SKIP_RATE_LIMIT_METADATA_KEY,
} from './rate-limit.types';

/**
 * Attaches one or more rate-limit policies to a controller or route handler.
 * Policies with `scope: 'ip'` run pre-auth in RateLimitGuard; policies with
 * `scope: 'org'` or `scope: 'user'` run post-auth in IdentityRateLimitInterceptor.
 */
export const RateLimit = (...policies: RateLimitPolicy[]) =>
  SetMetadata(RATE_LIMIT_METADATA_KEY, policies);

/**
 * Exempts a route from both pre-auth and post-auth rate limiting.
 * Reserve strictly for zero-DB liveness probes (e.g. GET /v1/health/live).
 */
export const SkipRateLimit = () => SetMetadata(SKIP_RATE_LIMIT_METADATA_KEY, true);
