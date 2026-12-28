import { Context, type Effect, Schema } from 'effect';

export const DEFAULT_PRIMARY_COLOR = '#1F4E4A';
export const DEFAULT_ACCENT_COLOR = '#C46B4E';

export interface OrgBrandingView {
  readonly orgId: string;
  readonly isCustom: boolean;
  readonly companyName: string | null;
  readonly logoUrl: string | null;
  readonly primaryColor: string;
  readonly accentColor: string;
  readonly welcomeMessage: string | null;
  readonly completionMessage: string | null;
  readonly hidePlatformBadge: boolean;
  readonly updatedAt: Date | null;
}

export interface UpsertOrgBrandingInput {
  readonly companyName?: string | null;
  readonly logoUrl?: string | null;
  readonly primaryColor: string;
  readonly accentColor: string;
  readonly welcomeMessage?: string | null;
  readonly completionMessage?: string | null;
  readonly hidePlatformBadge: boolean;
}

export interface BrandingActor {
  readonly userId: string;
  readonly role: string;
}

export class BrandingNotEntitledError extends Schema.TaggedError<BrandingNotEntitledError>()(
  'BrandingNotEntitledError',
  {
    orgId: Schema.NonEmptyString,
  },
) {}

export class BrandingStoreError extends Schema.TaggedError<BrandingStoreError>()(
  'BrandingStoreError',
  {
    operation: Schema.NonEmptyString,
    cause: Schema.Unknown,
  },
) {}

export type BrandingError = BrandingNotEntitledError | BrandingStoreError;

export class BrandingGateway extends Context.Service<
  BrandingGateway,
  {
    readonly assertCustomBrandingEntitled: (
      orgId: string,
    ) => Effect.Effect<void, BrandingNotEntitledError | BrandingStoreError>;
    readonly findByOrgId: (
      orgId: string,
    ) => Effect.Effect<OrgBrandingView | null, BrandingStoreError>;
    readonly upsertWithAudit: (
      orgId: string,
      input: UpsertOrgBrandingInput,
      actor: BrandingActor,
    ) => Effect.Effect<OrgBrandingView, BrandingStoreError>;
  }
>()('branding/BrandingGateway') {}
