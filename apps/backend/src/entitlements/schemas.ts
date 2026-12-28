import * as v from 'valibot';

export const TIER_VALUES = ['starter', 'growth', 'enterprise'] as const;

export const OrgIdParamSchema = v.pipe(
  v.string('orgId must be a string'),
  v.trim(),
  v.minLength(1, 'orgId must not be empty'),
);

export const UpsertEntitlementSchema = v.object({
  tier: v.picklist(TIER_VALUES, 'tier must be one of: starter, growth, enterprise'),
  creditAllotment: v.pipe(
    v.number('creditAllotment must be a number'),
    v.integer('creditAllotment must be an integer'),
    v.minValue(0, 'creditAllotment must be at least 0'),
    v.maxValue(1_000_000, 'creditAllotment must be at most 1_000_000'),
  ),
  featureFlags: v.optional(v.record(v.string(), v.boolean()), {}),
});

export const OrgEntitlementResponseSchema = v.object({
  id: v.string(),
  orgId: v.string(),
  tier: v.picklist(TIER_VALUES),
  creditAllotment: v.pipe(v.number(), v.integer()),
  featureFlags: v.record(v.string(), v.boolean()),
  createdAt: v.pipe(v.string(), v.isoTimestamp()),
  updatedAt: v.pipe(v.string(), v.isoTimestamp()),
});

export type UpsertEntitlementDto = v.InferInput<typeof UpsertEntitlementSchema>;
export type UpsertEntitlementOutput = v.InferOutput<typeof UpsertEntitlementSchema>;
