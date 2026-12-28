import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import type { ClsService } from 'nestjs-cls';
import { Pool } from 'pg';
import type { WideEventService } from '../common/wide-event/wide-event.service';
import { PrismaClient } from '../generated/prisma/client';
import { TenantScopedService } from '../prisma/tenant-scoped.service';
import { AuditService } from './audit.service';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set - this test needs a real migrated Postgres database`);
  }
  return value;
}

describe('audit_logs & org_brandings Postgres RLS', () => {
  const orgA = `audit-rls-a-${randomUUID()}`;
  const orgB = `audit-rls-b-${randomUUID()}`;

  const pool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  const tenantScoped = new TenantScopedService(
    prisma as unknown as ConstructorParameters<typeof TenantScopedService>[0],
  );
  const cls = { isActive: () => true, getId: () => 'req-rls-test' } as unknown as ClsService;
  const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
  const auditService = new AuditService(tenantScoped, cls, wideEvent);

  beforeAll(async () => {
    await prisma.$queryRaw`SELECT 1`;
  }, 30_000);

  afterAll(async () => {
    // audit_logs rows are intentionally append-only (non-deletable under FORCE RLS); random UUID
    // orgIds isolate each test run cleanly without needing audit_logs cleanup.
    await tenantScoped.run(orgA, (tx) => tx.orgBranding.deleteMany({ where: { orgId: orgA } }));
    await tenantScoped.run(orgB, (tx) => tx.orgBranding.deleteMany({ where: { orgId: orgB } }));
    await prisma.$disconnect();
    await pool.end();
  }, 15_000);

  it('isolates audit_logs per tenant, blocks cross-tenant INSERT/cursors, and enforces append-only RLS', async () => {
    const entryA1 = await auditService.record({
      orgId: orgA,
      actorUserId: 'user-a',
      actorRole: 'owner',
      action: 'branding.updated',
      resourceType: 'org_branding',
      resourceId: 'brand-a',
      metadata: { primaryColor: '#112233' },
    });
    const entryA2 = await auditService.record({
      orgId: orgA,
      actorUserId: 'user-a',
      actorRole: 'owner',
      action: 'branding.updated',
      resourceType: 'org_branding',
      resourceId: 'brand-a-2',
    });
    const entryB = await auditService.record({
      orgId: orgB,
      actorUserId: 'user-b',
      actorRole: 'owner',
      action: 'branding.updated',
      resourceType: 'org_branding',
      resourceId: 'brand-b',
    });

    const firstPage = await auditService.listForOrg(orgA, { limit: 1 });
    expect(firstPage.items).toHaveLength(1);
    expect(firstPage.items[0].id).toBe(entryA2.id);
    expect(firstPage.items[0].requestId).toBe('req-rls-test');
    expect(firstPage.nextCursor).toBe(entryA2.id);

    const secondPage = await auditService.listForOrg(orgA, {
      limit: 1,
      cursor: firstPage.nextCursor ?? undefined,
    });
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0].id).toBe(entryA1.id);
    expect(secondPage.nextCursor).toBeNull();

    // Cross-tenant and non-existent cursor UUIDs cleanly return an empty page (no leak, no crash).
    expect(await auditService.listForOrg(orgA, { limit: 10, cursor: entryB.id })).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(await auditService.listForOrg(orgA, { limit: 10, cursor: randomUUID() })).toEqual({
      items: [],
      nextCursor: null,
    });

    const unscoped = await prisma.auditLog.findMany({ where: { orgId: { in: [orgA, orgB] } } });
    expect(unscoped).toHaveLength(0);

    await expect(
      tenantScoped.run(orgA, (tx) =>
        tx.auditLog.create({
          data: {
            orgId: orgB,
            action: 'cross.tenant',
            resourceType: 'org_branding',
            resourceId: 'x',
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);

    // Append-only RLS: UPDATE and DELETE have no policy, so Postgres affects 0 rows.
    const updatedCount = await tenantScoped.run(orgA, (tx) =>
      tx.auditLog.updateMany({ where: { id: entryA1.id }, data: { action: 'tampered' } }),
    );
    expect(updatedCount.count).toBe(0);

    const deletedCount = await tenantScoped.run(orgA, (tx) =>
      tx.auditLog.deleteMany({ where: { id: entryA1.id } }),
    );
    expect(deletedCount.count).toBe(0);
  }, 15_000);

  it('enforces RLS isolation, unscoped fail-closed reads, and WITH CHECK on org_brandings', async () => {
    await tenantScoped.run(orgA, (tx) =>
      tx.orgBranding.create({ data: { orgId: orgA, companyName: 'Org A' } }),
    );
    await tenantScoped.run(orgB, (tx) =>
      tx.orgBranding.create({ data: { orgId: orgB, companyName: 'Org B' } }),
    );

    const rowsA = await tenantScoped.run(orgA, (tx) => tx.orgBranding.findMany());
    expect(rowsA.some((r) => r.orgId === orgA)).toBe(true);
    expect(rowsA.some((r) => r.orgId === orgB)).toBe(false);

    const unscoped = await prisma.orgBranding.findMany({ where: { orgId: { in: [orgA, orgB] } } });
    expect(unscoped).toHaveLength(0);

    await expect(
      tenantScoped.run(orgA, (tx) =>
        tx.orgBranding.create({ data: { orgId: orgB, companyName: 'Cross Tenant' } }),
      ),
    ).rejects.toThrow(/row-level security/i);
  }, 15_000);
});
