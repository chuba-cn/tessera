import { Effect } from 'effect';
import type { EmailBranding } from '../notifications';
import {
  type BrandingActor,
  BrandingGateway,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_PRIMARY_COLOR,
  type OrgBrandingView,
  type UpsertOrgBrandingInput,
} from './branding.domain';

export function getOrgBranding(orgId: string) {
  return Effect.gen(function* () {
    const gateway = yield* BrandingGateway;
    const existing = yield* gateway.findByOrgId(orgId);
    if (existing) {
      return existing;
    }

    const fallback: OrgBrandingView = {
      orgId,
      isCustom: false,
      companyName: null,
      logoUrl: null,
      primaryColor: DEFAULT_PRIMARY_COLOR,
      accentColor: DEFAULT_ACCENT_COLOR,
      welcomeMessage: null,
      completionMessage: null,
      hidePlatformBadge: false,
      updatedAt: null,
    };
    return fallback;
  });
}

export function upsertOrgBranding(
  orgId: string,
  input: UpsertOrgBrandingInput,
  actor: BrandingActor,
) {
  return Effect.gen(function* () {
    const gateway = yield* BrandingGateway;
    yield* gateway.assertCustomBrandingEntitled(orgId);
    return yield* gateway.upsertWithAudit(orgId, input, actor);
  });
}

export function getEmailBrandingForOrg(orgId: string) {
  return Effect.gen(function* () {
    const gateway = yield* BrandingGateway;
    const existing = yield* gateway.findByOrgId(orgId);
    if (!existing) {
      return undefined;
    }

    const emailBranding: EmailBranding = {
      companyName: existing.companyName ?? undefined,
      logoUrl: existing.logoUrl ?? undefined,
      primaryColor: existing.primaryColor,
      accentColor: existing.accentColor,
      hidePlatformBadge: existing.hidePlatformBadge,
    };
    return emailBranding;
  });
}
