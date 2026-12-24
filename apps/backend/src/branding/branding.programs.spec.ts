import { Effect, Exit, Layer } from 'effect';
import {
  BrandingGateway,
  BrandingNotEntitledError,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_PRIMARY_COLOR,
  type OrgBrandingView,
} from './branding.domain';
import { getEmailBrandingForOrg, getOrgBranding, upsertOrgBranding } from './branding.programs';

function makeInMemoryBrandingLayer(entitledOrgs: Set<string>) {
  const rows = new Map<string, OrgBrandingView>();
  const auditCalls: Array<{ orgId: string; userId: string }> = [];

  const layer = Layer.succeed(
    BrandingGateway,
    BrandingGateway.of({
      assertCustomBrandingEntitled: (orgId) =>
        entitledOrgs.has(orgId)
          ? Effect.void
          : Effect.fail(new BrandingNotEntitledError({ orgId })),

      findByOrgId: (orgId) => Effect.sync(() => rows.get(orgId) ?? null),

      upsertWithAudit: (orgId, input, actor) =>
        Effect.sync(() => {
          const saved: OrgBrandingView = {
            orgId,
            isCustom: true,
            companyName: input.companyName ?? null,
            logoUrl: input.logoUrl ?? null,
            primaryColor: input.primaryColor,
            accentColor: input.accentColor,
            welcomeMessage: input.welcomeMessage ?? null,
            completionMessage: input.completionMessage ?? null,
            hidePlatformBadge: input.hidePlatformBadge,
            updatedAt: new Date(),
          };
          rows.set(orgId, saved);
          auditCalls.push({ orgId, userId: actor.userId });
          return saved;
        }),
    }),
  );

  return { layer, rows, auditCalls };
}

describe('branding Effect programs', () => {
  it('returns Tessera defaults when org has not customized branding yet', async () => {
    const { layer } = makeInMemoryBrandingLayer(new Set());

    const view = await Effect.runPromise(getOrgBranding('org-free').pipe(Effect.provide(layer)));
    expect(view).toMatchObject({
      orgId: 'org-free',
      isCustom: false,
      primaryColor: DEFAULT_PRIMARY_COLOR,
      accentColor: DEFAULT_ACCENT_COLOR,
      hidePlatformBadge: false,
    });

    const emailBranding = await Effect.runPromise(
      getEmailBrandingForOrg('org-free').pipe(Effect.provide(layer)),
    );
    expect(emailBranding).toBeUndefined();
  });

  it('rejects upsert with BrandingNotEntitledError when customBranding flag is not enabled', async () => {
    const { layer, rows } = makeInMemoryBrandingLayer(new Set());

    const exit = await Effect.runPromiseExit(
      upsertOrgBranding(
        'org-free',
        { primaryColor: '#112233', accentColor: '#445566', hidePlatformBadge: false },
        { userId: 'user-1', role: 'owner' },
      ).pipe(Effect.provide(layer)),
    );

    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const failure = exit.cause.reasons.find((r) => r._tag === 'Fail');
      expect(failure?.error).toBeInstanceOf(BrandingNotEntitledError);
    }
    expect(rows.size).toBe(0);
  });

  it('persists branding with audit when entitled and projects EmailBranding cleanly', async () => {
    const { layer, auditCalls } = makeInMemoryBrandingLayer(new Set(['org-pro']));

    const saved = await Effect.runPromise(
      upsertOrgBranding(
        'org-pro',
        {
          companyName: 'Acme Corp',
          logoUrl: 'https://cdn.acme.com/logo.png',
          primaryColor: '#112233',
          accentColor: '#2563EB',
          welcomeMessage: 'Welcome to Acme!',
          completionMessage: 'Thank you!',
          hidePlatformBadge: true,
        },
        { userId: 'user-9', role: 'admin' },
      ).pipe(Effect.provide(layer)),
    );

    expect(saved.isCustom).toBe(true);
    expect(saved.companyName).toBe('Acme Corp');
    expect(auditCalls).toEqual([{ orgId: 'org-pro', userId: 'user-9' }]);

    const emailBranding = await Effect.runPromise(
      getEmailBrandingForOrg('org-pro').pipe(Effect.provide(layer)),
    );
    expect(emailBranding).toEqual({
      companyName: 'Acme Corp',
      logoUrl: 'https://cdn.acme.com/logo.png',
      primaryColor: '#112233',
      accentColor: '#2563EB',
      hidePlatformBadge: true,
    });
  });
});
