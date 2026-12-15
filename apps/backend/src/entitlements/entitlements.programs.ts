import { Effect } from 'effect';
import { EntitlementNotFoundError, FeatureNotEnabledError } from './domain';
import { EntitlementsRepository, type UpsertEntitlementInput } from './entitlements.repository';

export function getOrgEntitlement(orgId: string) {
  return Effect.gen(function* () {
    const repo = yield* EntitlementsRepository;
    const entitlement = yield* repo.findByOrgId(orgId);

    if (!entitlement) {
      return yield* Effect.fail(new EntitlementNotFoundError({ orgId }));
    }

    return entitlement;
  });
}

export function upsertOrgEntitlement(orgId: string, input: UpsertEntitlementInput) {
  return Effect.gen(function* () {
    const repo = yield* EntitlementsRepository;
    return yield* repo.upsert(orgId, input);
  });
}

export function assertFeatureEnabled(orgId: string, feature: string) {
  return Effect.gen(function* () {
    const entitlement = yield* getOrgEntitlement(orgId);

    if (entitlement.featureFlags[feature] !== true) {
      return yield* Effect.fail(new FeatureNotEnabledError({ orgId, feature }));
    }

    return entitlement;
  });
}
