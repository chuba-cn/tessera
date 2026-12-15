import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaService } from './prisma.service';
import { TenantScopedService } from './tenant-scoped.service';

const ORG_A = 'entitlements-rls-test-org-a';
const ORG_B = 'entitlements-rls-test-org-b';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set - this test needs a real migrated Postgres database`);
  }
  return value;
}

describe('org_entitlements Postgres RLS', () => {
  const pool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  const tenantScoped = new TenantScopedService(prisma as unknown as PrismaService);

  beforeAll(async () => {
    await tenantScoped.run(ORG_A, (tx) =>
      tx.orgEntitlement.upsert({
        where: { orgId: ORG_A },
        create: {
          orgId: ORG_A,
          tier: 'enterprise',
          creditAllotment: 500,
          featureFlags: {},
        },
        update: { tier: 'enterprise', creditAllotment: 500, featureFlags: {} },
      }),
    );
    await tenantScoped.run(ORG_B, (tx) =>
      tx.orgEntitlement.upsert({
        where: { orgId: ORG_B },
        create: {
          orgId: ORG_B,
          tier: 'starter',
          creditAllotment: 50,
          featureFlags: {},
        },
        update: { tier: 'starter', creditAllotment: 50, featureFlags: {} },
      }),
    );
  }, 30_000);

  afterAll(async () => {
    await tenantScoped.run(ORG_A, (tx) =>
      tx.orgEntitlement.deleteMany({ where: { orgId: ORG_A } }),
    );
    await tenantScoped.run(ORG_B, (tx) =>
      tx.orgEntitlement.deleteMany({ where: { orgId: ORG_B } }),
    );
    await prisma.$disconnect();
    await pool.end();
  }, 15_000);

  it('returns only the scoped org row when queried through TenantScopedService', async () => {
    const rows = await tenantScoped.run(ORG_A, (tx) => tx.orgEntitlement.findMany());
    expect(rows).toHaveLength(1);
    expect(rows[0].orgId).toBe(ORG_A);
    expect(rows[0].tier).toBe('enterprise');
  });

  it('returns zero rows when queried without a tenant scope', async () => {
    const rows = await prisma.orgEntitlement.findMany();
    expect(rows).toHaveLength(0);
  });

  it('rejects inserting a row for org B inside org A scope (WITH CHECK)', async () => {
    await expect(
      tenantScoped.run(ORG_A, (tx) =>
        tx.orgEntitlement.create({
          data: {
            orgId: ORG_B,
            tier: 'starter',
            creditAllotment: 10,
            featureFlags: {},
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);
  });
});
