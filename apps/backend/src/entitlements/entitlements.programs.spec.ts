import { Cause, Effect, Exit, Layer, Result } from 'effect';
import type { OrgEntitlementDomain } from './domain';
import {
  assertFeatureEnabled,
  getOrgEntitlement,
  upsertOrgEntitlement,
} from './entitlements.programs';
import { EntitlementsRepository } from './entitlements.repository';

function makeInMemoryRepoLayer(initial: OrgEntitlementDomain[] = []) {
  const store = new Map<string, OrgEntitlementDomain>(initial.map((item) => [item.orgId, item]));

  return Layer.succeed(
    EntitlementsRepository,
    EntitlementsRepository.of({
      findByOrgId: (orgId) => Effect.succeed(store.get(orgId) ?? null),
      upsert: (orgId, input) => {
        const now = new Date();
        const existing = store.get(orgId);
        const record: OrgEntitlementDomain = {
          id: existing?.id ?? `ent-${orgId}`,
          orgId,
          tier: input.tier,
          creditAllotment: input.creditAllotment,
          featureFlags: input.featureFlags,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        store.set(orgId, record);
        return Effect.succeed(record);
      },
    }),
  );
}

describe('entitlements Effect programs', () => {
  it('fails with EntitlementNotFoundError when an org has no entitlement row', async () => {
    const exit = await Effect.runPromiseExit(
      getOrgEntitlement('org-missing').pipe(Effect.provide(makeInMemoryRepoLayer())),
    );

    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = Cause.findError(exit.cause);
      expect(Result.isSuccess(err)).toBe(true);
      if (Result.isSuccess(err)) {
        expect(err.success._tag).toBe('EntitlementNotFoundError');
      }
    }
  });

  it('upserts and reads back an org entitlement', async () => {
    const layer = makeInMemoryRepoLayer();

    const program = Effect.gen(function* () {
      yield* upsertOrgEntitlement('org-1', {
        tier: 'enterprise',
        creditAllotment: 500,
        featureFlags: { sso: true, aiInterviewer: true },
      });
      return yield* getOrgEntitlement('org-1');
    });

    const result = await Effect.runPromise(program.pipe(Effect.provide(layer)));
    expect(result.orgId).toBe('org-1');
    expect(result.tier).toBe('enterprise');
    expect(result.creditAllotment).toBe(500);
    expect(result.featureFlags).toEqual({ sso: true, aiInterviewer: true });
  });

  it('allows assertFeatureEnabled when the feature flag is true, and fails with FeatureNotEnabledError otherwise', async () => {
    const layer = makeInMemoryRepoLayer([
      {
        id: 'ent-1',
        orgId: 'org-1',
        tier: 'growth',
        creditAllotment: 100,
        featureFlags: { codingAssessments: true, hdRecording: false },
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    const ok = await Effect.runPromise(
      assertFeatureEnabled('org-1', 'codingAssessments').pipe(Effect.provide(layer)),
    );
    expect(ok.tier).toBe('growth');

    const exit = await Effect.runPromiseExit(
      assertFeatureEnabled('org-1', 'hdRecording').pipe(Effect.provide(layer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = Cause.findError(exit.cause);
      expect(Result.isSuccess(err)).toBe(true);
      if (Result.isSuccess(err)) {
        expect(err.success._tag).toBe('FeatureNotEnabledError');
      }
    }
  });
});
