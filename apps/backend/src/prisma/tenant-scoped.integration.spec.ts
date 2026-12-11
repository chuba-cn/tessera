import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaService } from './prisma.service';
import { TenantScopedService } from './tenant-scoped.service';

// Run via `pnpm run test:rls`, against the tessera_migrator/tessera_app roles, not the default
// `pnpm test`. Role/database bootstrap: docs/adrs/0004-multi-tenant-isolation.md and the
// "Bootstrap RLS test roles" step in .github/workflows/ci.yml.
//
// Locally this points at your own dev/<your-name> Neon branch (the same one `prisma migrate dev`
// uses), not a throwaway database - the DROP TABLE at the top of beforeAll makes re-runs safe,
// but if the process is killed between beforeAll and afterAll, TestSecret survives and the next
// `prisma migrate dev` will report schema drift. Drop it by hand if that happens:
// DROP TABLE IF EXISTS "TestSecret";
function requireTestUrl(envVar: string): string {
  const value = process.env[envVar];
  if (!value) {
    throw new Error(
      `${envVar} is not set - this test needs a real Postgres connection, it has no fallback`,
    );
  }
  return value;
}

const MIGRATOR_URL = requireTestUrl('RLS_TEST_MIGRATOR_URL');
const APP_URL = requireTestUrl('RLS_TEST_APP_URL');

// $disconnect() alone does not close a pool you supplied yourself. PrismaPg will only close an
// externally provided pool if you opt-in manually via { disposeExternalPool: true }, which this
// codebase's own PrismaService doesn't use either. Matching that existing convention, we track the
// pool alongside the client and close both explicitly.
function client(connectionString: string): {
  prisma: PrismaClient;
  pool: Pool;
} {
  const pool = new Pool({ connectionString });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  return { prisma, pool };
}

async function closeClient({ prisma, pool }: { prisma: PrismaClient; pool: Pool }): Promise<void> {
  await prisma.$disconnect();
  await pool.end();
}

describe('Postgres RLS tenant isolation', () => {
  const migrator = client(MIGRATOR_URL);
  const app = client(APP_URL);

  const tenantScoped = new TenantScopedService(app.prisma as unknown as PrismaService);

  beforeAll(async () => {
    await migrator.prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "TestSecret"`);
    await migrator.prisma.$executeRawUnsafe(`
          CREATE TABLE "TestSecret" (
            id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
            "orgId" text NOT NULL,
            secret text NOT NULL
          )
        `);
    await migrator.prisma.$executeRawUnsafe(`ALTER TABLE "TestSecret" ENABLE ROW LEVEL SECURITY`);
    await migrator.prisma.$executeRawUnsafe(`ALTER TABLE "TestSecret" FORCE ROW LEVEL SECURITY`);
    await migrator.prisma.$executeRawUnsafe(
      `DROP POLICY IF EXISTS tenant_isolation ON "TestSecret"`,
    );
    await migrator.prisma.$executeRawUnsafe(`
          CREATE POLICY tenant_isolation ON "TestSecret"
            USING ("orgId" = current_setting('app.current_org_id', true))
            WITH CHECK ("orgId" = current_setting('app.current_org_id', true))
        `);

    const migratorScoped = new TenantScopedService(migrator.prisma as unknown as PrismaService);
    await migratorScoped.run(
      'org-a',
      (tx) =>
        tx.$executeRaw`INSERT INTO "TestSecret" ("orgId", secret) VALUES ('org-a', 'org-a-secret')`,
    );
    await migratorScoped.run(
      'org-b',
      (tx) =>
        tx.$executeRaw`INSERT INTO "TestSecret" ("orgId", secret) VALUES ('org-b', 'org-b-secret')`,
    );
  }, 30_000);

  afterAll(async () => {
    await migrator.prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "TestSecret"`);
    await closeClient(migrator);
    await closeClient(app);
  }, 15_000);

  it('returns only the scoped org row through TenantScopedService.run()', async () => {
    const rows = await tenantScoped.run(
      'org-a',
      (tx) => tx.$queryRaw<{ orgId: string; secret: string }[]>`SELECT * FROM "TestSecret"`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].orgId).toBe('org-a');
    expect(rows[0].secret).toBe('org-a-secret');
  });

  it('rejects a write carrying a different org id than the scoped session (WITH CHECK)', async () => {
    await expect(
      tenantScoped.run(
        'org-a',
        (tx) =>
          tx.$executeRaw`INSERT INTO "TestSecret" ("orgId", secret) VALUES ('org-b', 'smuggled')`,
      ),
    ).rejects.toThrow(/row-level security policy/);
  });

  it('returns zero rows, not an error, when no tenant context has ever been set on this connection', async () => {
    const fresh = client(APP_URL);
    try {
      const rows = await fresh.prisma.$queryRaw<unknown[]>`SELECT * FROM "TestSecret"`;
      expect(rows).toHaveLength(0);
    } finally {
      await closeClient(fresh);
    }
  });

  it('still returns zero rows, not a crash, on a connection reused after TenantScopedService.run() committed', async () => {
    const reused = client(APP_URL);
    const reusedScoped = new TenantScopedService(reused.prisma as unknown as PrismaService);
    try {
      await reusedScoped.run('org-a', (tx) => tx.$queryRaw`SELECT 1`);
      const rows = await reused.prisma.$queryRaw<unknown[]>`SELECT * FROM "TestSecret"`;
      expect(rows).toHaveLength(0);
    } finally {
      await closeClient(reused);
    }
  });

  it('control case: the CREATE POLICY itself behaves the same way with no TenantScopedService involved', async () => {
    const rows = await app.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_org_id', 'org-b', true)`;
      return tx.$queryRaw<{ orgId: string }[]>`SELECT * FROM "TestSecret"`;
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].orgId).toBe('org-b');
  });

  it('FORCE ROW LEVEL SECURITY applies to the table owner too, not just tessera_app', async () => {
    // ENABLE alone exempts the owner (tessera_migrator) from its own policies - only FORCE closes
    // that gap. An unscoped owner query returns every row under ENABLE, zero rows under FORCE.
    const rows = await migrator.prisma.$queryRaw<unknown[]>`SELECT * FROM "TestSecret"`;
    expect(rows).toHaveLength(0);
  });
});
