import type { ClientIpRequest } from './client-ip';

export const RATE_LIMIT_METADATA_KEY = 'tessera:rate-limit:policies';
export const SKIP_RATE_LIMIT_METADATA_KEY = 'tessera:rate-limit:skip';

export type RateLimitScope = 'ip' | 'org' | 'user';
export type RateLimitFailMode = 'fallback-memory' | 'fail-open' | 'fail-closed';

export interface RateLimitPolicy {
  /** Policy identifier emitted in IETF RateLimit-Policy & RateLimit headers. */
  readonly name: string;
  /** Sustained requests (or cost units) allowed per windowSeconds. */
  readonly limit: number;
  /** Window duration in seconds (e.g. 60). */
  readonly windowSeconds: number;
  /** Maximum instantaneous burst tokens (defaults to `limit`). */
  readonly burst?: number;
  /** Cost units consumed per request (defaults to 1; use > 1 for expensive AI/code-run actions). */
  readonly cost?: number;
  /** Identity dimension: 'ip' (pre-auth guard), 'org' or 'user' (post-auth interceptor). */
  readonly scope: RateLimitScope;
  /** Behavior when Redis is unreachable (defaults to 'fallback-memory'). */
  readonly onStoreError?: RateLimitFailMode;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly policyName: string;
  readonly scope: RateLimitScope;
  readonly limit: number;
  readonly burst: number;
  readonly windowSeconds: number;
  readonly remaining: number;
  readonly resetAfterSeconds: number;
  readonly retryAfterSeconds: number;
  readonly degraded: boolean;
}

export interface RateLimitRequest extends ClientIpRequest {
  readonly authSession?: {
    readonly user?: { readonly id?: string };
  };
  readonly orgMembership?: {
    readonly orgId?: string;
  };
}

/**
 * Central V1 policy catalog. Routes opt into tighter or cost-weighted policies via
 * `@RateLimit(RATE_LIMIT_POLICIES.xxx)`.
 */
export const RATE_LIMIT_POLICIES = {
  /** NAT-safe pre-auth IP backstop applied globally to every non-exempt NestJS route. */
  apiIpBackstop: {
    name: 'api-ip',
    scope: 'ip',
    limit: 300,
    burst: 300,
    windowSeconds: 60,
    onStoreError: 'fallback-memory',
  },
  /** Verified per-organization budget enforced post-auth after OrgMemberGuard. */
  apiOrgDefault: {
    name: 'api-org',
    scope: 'org',
    limit: 300,
    burst: 100,
    windowSeconds: 60,
    onStoreError: 'fallback-memory',
  },
  /** Verified per-user budget enforced post-auth when a session has no org param. */
  apiUserDefault: {
    name: 'api-user',
    scope: 'user',
    limit: 120,
    burst: 40,
    windowSeconds: 60,
    onStoreError: 'fallback-memory',
  },
  /** Protects DB-pinging GET /v1/health from unauthenticated connection-pool floods. */
  healthReadiness: {
    name: 'health',
    scope: 'ip',
    limit: 60,
    burst: 20,
    windowSeconds: 60,
    onStoreError: 'fail-open',
  },
  /** Allows 200+ legitimate candidates behind a single exam-hall NAT IP to redeem invites at 9:00 AM. */
  inviteRedeemIp: {
    name: 'invite-redeem',
    scope: 'ip',
    limit: 250,
    burst: 250,
    windowSeconds: 60,
    onStoreError: 'fallback-memory',
  },
  /** Strict penalty bucket burned ONLY on failed/invalid invite redemptions (stops token-guessing). */
  inviteRedeemFail: {
    name: 'invite-redeem-fail',
    scope: 'ip',
    limit: 10,
    burst: 10,
    windowSeconds: 60,
    onStoreError: 'fallback-memory',
  },
  submissionDispatch: {
    name: 'submission-dispatch',
    scope: 'org',
    limit: 120,
    burst: 30,
    windowSeconds: 60,
    cost: 1,
    onStoreError: 'fail-closed',
  },
  proctoringIngest: {
    name: 'proctoring-ingest',
    scope: 'ip',
    limit: 600,
    burst: 120,
    windowSeconds: 60,
    onStoreError: 'fallback-memory',
  },
  aiInterviewLaunch: {
    name: 'ai-interview-launch',
    scope: 'org',
    limit: 30,
    burst: 10,
    windowSeconds: 60,
    cost: 1,
    onStoreError: 'fail-closed',
  },
} as const satisfies Record<string, RateLimitPolicy>;
