import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { claimOnce } from './claim-once';

// Run via `pnpm run test:rls`, against the tessera_migrator/tessera_app roles, not the default
// `pnpm test`. Role/database bootstrap: docs/adrs/0004-multi-tenant-isolation.md and the
// "Bootstrap RLS test roles" step in .github/workflows/ci.yml.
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

describe('claimOnce', () => {
  const migrator = client(MIGRATOR_URL);
  const app = client(APP_URL);

  beforeAll(async () => {
    // DROP first, in case a previous run crashed before its own afterAll ran and left this table
    // behind. A stray table with this name causes `prisma migrate dev` to report unexpected
    // schema drift the next time anyone runs it locally.
    await migrator.prisma.$executeRawUnsafe('DROP TABLE IF EXISTS "claim_once_test"');
    await migrator.prisma.$executeRawUnsafe(
      'CREATE TABLE "claim_once_test" (id text PRIMARY KEY, session_id text UNIQUE NOT NULL, amount integer NOT NULL)',
    );
  });

  afterAll(async () => {
    await migrator.prisma.$executeRawUnsafe('DROP TABLE IF EXISTS "claim_once_test"');
    await closeClient(migrator);
    await closeClient(app);
  });

  it('claims the first call and rejects a second call for the same key', async () => {
    const first = await app.prisma.$transaction((tx) =>
      claimOnce(tx, 'claim_once_test', 'session_id', {
        id: 'row-1',
        session_id: 'session-a',
        amount: -1,
      }),
    );
    const second = await app.prisma.$transaction((tx) =>
      claimOnce(tx, 'claim_once_test', 'session_id', {
        id: 'row-2',
        session_id: 'session-a',
        amount: -1,
      }),
    );

    expect(first).toBe(true);
    expect(second).toBe(false);

    const rows = await app.prisma.$queryRawUnsafe<unknown[]>(
      'SELECT * FROM "claim_once_test" WHERE session_id = $1',
      'session-a',
    );
    expect(rows).toHaveLength(1);
  });

  it('allows exactly one claim to succeed under real concurrent load', async () => {
    const attempts = Array.from({ length: 10 }, (_, i) =>
      app.prisma.$transaction((tx) =>
        claimOnce(tx, 'claim_once_test', 'session_id', {
          id: `concurrent-${i}`,
          session_id: 'session-concurrent',
          amount: -1,
        }),
      ),
    );

    const results = await Promise.all(attempts);

    expect(results.filter(Boolean)).toHaveLength(1);
  });
});
