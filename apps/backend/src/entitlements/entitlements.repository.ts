import { Context, Effect, Layer, Schema } from 'effect';
import type { TenantScopedService } from '../prisma/tenant-scoped.service';
import {
  EntitlementCorruptDataError,
  EntitlementStoreError,
  type FeatureFlags,
  type OrgEntitlementDomain,
  OrgEntitlementSchema,
  type Tier,
} from './domain';

export interface UpsertEntitlementInput {
  readonly tier: Tier;
  readonly creditAllotment: number;
  readonly featureFlags: FeatureFlags;
}

export class EntitlementsRepository extends Context.Service<
  EntitlementsRepository,
  {
    readonly findByOrgId: (
      orgId: string,
    ) => Effect.Effect<
      OrgEntitlementDomain | null,
      EntitlementStoreError | EntitlementCorruptDataError
    >;
    readonly upsert: (
      orgId: string,
      input: UpsertEntitlementInput,
    ) => Effect.Effect<OrgEntitlementDomain, EntitlementStoreError | EntitlementCorruptDataError>;
  }
>()('entitlements/EntitlementsRepository') {}

const decodeRow = (orgId: string, raw: unknown) =>
  Schema.decodeUnknownEffect(OrgEntitlementSchema)(raw).pipe(
    Effect.mapError(
      (err) =>
        new EntitlementCorruptDataError({
          orgId,
          reason: String(err),
        }),
    ),
  );

export function makeLiveEntitlementsRepositoryLayer(tenantScoped: TenantScopedService) {
  return Layer.succeed(
    EntitlementsRepository,
    EntitlementsRepository.of({
      findByOrgId: (orgId) =>
        Effect.gen(function* () {
          const row = yield* Effect.tryPromise({
            try: () =>
              tenantScoped.run(orgId, (tx) => tx.orgEntitlement.findUnique({ where: { orgId } })),
            catch: (cause) => new EntitlementStoreError({ operation: 'findByOrgId', cause }),
          });

          if (!row) return null;
          return yield* decodeRow(orgId, row);
        }),

      upsert: (orgId, input) =>
        Effect.gen(function* () {
          const row = yield* Effect.tryPromise({
            try: () =>
              tenantScoped.run(orgId, (tx) =>
                tx.orgEntitlement.upsert({
                  where: { orgId },
                  create: {
                    orgId,
                    tier: input.tier,
                    creditAllotment: input.creditAllotment,
                    featureFlags: input.featureFlags,
                  },
                  update: {
                    tier: input.tier,
                    creditAllotment: input.creditAllotment,
                    featureFlags: input.featureFlags,
                  },
                }),
              ),
            catch: (cause) => new EntitlementStoreError({ operation: 'upsert', cause }),
          });

          return yield* decodeRow(orgId, row);
        }),
    }),
  );
}
