import { Effect, Layer } from 'effect';
import { type AuditLogEntry, AuditRepository } from './audit.domain';
import { listOrgAuditLogs, recordAuditEvent } from './audit.programs';

function makeInMemoryAuditLayer() {
  const entries: AuditLogEntry[] = [];
  let seq = 0;

  const layer = Layer.succeed(
    AuditRepository,
    AuditRepository.of({
      insert: (input) =>
        Effect.sync(() => {
          seq += 1;
          const entry: AuditLogEntry = {
            id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
            orgId: input.orgId,
            actorUserId: input.actorUserId ?? null,
            actorRole: input.actorRole ?? null,
            action: input.action,
            resourceType: input.resourceType,
            resourceId: input.resourceId,
            requestId: input.requestId ?? null,
            metadata: input.metadata ?? {},
            createdAt: new Date(Date.now() + seq * 1000),
          };
          entries.unshift(entry);
          return entry;
        }),

      list: (orgId, filter) =>
        Effect.sync(() => {
          const filtered = entries.filter(
            (e) =>
              e.orgId === orgId &&
              (!filter.action || e.action === filter.action) &&
              (!filter.resourceType || e.resourceType === filter.resourceType) &&
              (!filter.resourceId || e.resourceId === filter.resourceId),
          );
          if (filter.cursor) {
            const idx = filtered.findIndex((e) => e.id === filter.cursor);
            if (idx === -1) {
              return { items: [], nextCursor: null };
            }
            const page = filtered.slice(idx + 1, idx + 1 + filter.limit);
            const hasMore = idx + 1 + filter.limit < filtered.length;
            return {
              items: page,
              nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
            };
          }
          const page = filtered.slice(0, filter.limit);
          const hasMore = filter.limit < filtered.length;
          return {
            items: page,
            nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
          };
        }),
    }),
  );

  return { layer, entries };
}

describe('audit Effect programs', () => {
  it('records audit entries and paginates them scoped to orgId', async () => {
    const { layer } = makeInMemoryAuditLayer();

    await Effect.runPromise(
      recordAuditEvent({
        orgId: 'org-1',
        actorUserId: 'user-1',
        actorRole: 'admin',
        action: 'branding.updated',
        resourceType: 'org_branding',
        resourceId: 'brand-1',
        metadata: { primaryColor: '#112233' },
      }).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      recordAuditEvent({
        orgId: 'org-1',
        actorUserId: 'user-1',
        actorRole: 'admin',
        action: 'sso.registered',
        resourceType: 'sso_provider',
        resourceId: 'okta-1',
      }).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      recordAuditEvent({
        orgId: 'org-2',
        actorUserId: 'user-2',
        actorRole: 'owner',
        action: 'branding.updated',
        resourceType: 'org_branding',
        resourceId: 'brand-2',
      }).pipe(Effect.provide(layer)),
    );

    const firstPage = await Effect.runPromise(
      listOrgAuditLogs('org-1', { limit: 1 }).pipe(Effect.provide(layer)),
    );
    expect(firstPage.items).toHaveLength(1);
    expect(firstPage.items[0].action).toBe('sso.registered');
    expect(firstPage.nextCursor).toBe(firstPage.items[0].id);

    const secondPage = await Effect.runPromise(
      listOrgAuditLogs('org-1', { limit: 1, cursor: firstPage.nextCursor ?? undefined }).pipe(
        Effect.provide(layer),
      ),
    );
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0].action).toBe('branding.updated');
    expect(secondPage.nextCursor).toBeNull();
  });
});
