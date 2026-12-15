import { Schema } from 'effect';

export const TierSchema = Schema.Literals(['starter', 'growth', 'enterprise']);
export type Tier = Schema.Schema.Type<typeof TierSchema>;

export const FeatureFlagsSchema = Schema.Record(Schema.String, Schema.Boolean);
export type FeatureFlags = Schema.Schema.Type<typeof FeatureFlagsSchema>;

export const OrgEntitlementSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  orgId: Schema.NonEmptyString,
  tier: TierSchema,
  creditAllotment: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
  featureFlags: FeatureFlagsSchema,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
});
export type OrgEntitlementDomain = Schema.Schema.Type<typeof OrgEntitlementSchema>;

export class EntitlementNotFoundError extends Schema.TaggedError<EntitlementNotFoundError>()(
  'EntitlementNotFoundError',
  { orgId: Schema.NonEmptyString },
) {}

export class FeatureNotEnabledError extends Schema.TaggedError<FeatureNotEnabledError>()(
  'FeatureNotEnabledError',
  { orgId: Schema.NonEmptyString, feature: Schema.NonEmptyString },
) {}

export class EntitlementCorruptDataError extends Schema.TaggedError<EntitlementCorruptDataError>()(
  'EntitlementCorruptDataError',
  {
    orgId: Schema.NonEmptyString,
    reason: Schema.String,
  },
) {}

export class EntitlementStoreError extends Schema.TaggedError<EntitlementStoreError>()(
  'EntitlementStoreError',
  {
    operation: Schema.NonEmptyString,
    cause: Schema.Unknown,
  },
) {}

export type EntitlementError =
  | EntitlementNotFoundError
  | FeatureNotEnabledError
  | EntitlementCorruptDataError
  | EntitlementStoreError;
