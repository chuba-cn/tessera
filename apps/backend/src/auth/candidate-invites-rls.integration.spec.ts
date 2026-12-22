import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import type { WideEventService } from '../common/wide-event/wide-event.service';
import { PrismaClient } from '../generated/prisma/client';
import { TenantScopedService } from '../prisma/tenant-scoped.service';
import { CandidateAuthService } from './candidate-auth.service';

const ORG_A = 'candidate-invites-rls-org-a';
const ORG_B = 'candidate-invites-rls-org-b';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set - this test needs a real migrated Postgres database`);
  }
  return value;
}

describe('candidate_invites Postgres RLS & atomic single-use redemption', () => {
  const pool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  const tenantScoped = new TenantScopedService(
    prisma as unknown as ConstructorParameters<typeof TenantScopedService>[0],
  );
  const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
  const candidateAuth = new CandidateAuthService(tenantScoped, wideEvent);

  beforeAll(async () => {
    // Wake Neon scale-to-zero compute before Prisma's default 2s $transaction maxWait runs.
    await prisma.$queryRaw`SELECT 1`;
  }, 30_000);

  afterAll(async () => {
    await tenantScoped.run(ORG_A, (tx) =>
      tx.candidateInvite.deleteMany({ where: { orgId: ORG_A } }),
    );
    await tenantScoped.run(ORG_B, (tx) =>
      tx.candidateInvite.deleteMany({ where: { orgId: ORG_B } }),
    );
    await prisma.$disconnect();
    await pool.end();
  }, 15_000);

  it('enforces RLS isolation across orgs and fails closed when unscoped', async () => {
    const inviteA = await candidateAuth.issue(ORG_A, 'cand-rls-a', 60);
    const inviteB = await candidateAuth.issue(ORG_B, 'cand-rls-b', 60);

    const rowsA = await tenantScoped.run(ORG_A, (tx) => tx.candidateInvite.findMany());
    expect(rowsA.some((r) => r.id === inviteA.id)).toBe(true);
    expect(rowsA.some((r) => r.id === inviteB.id)).toBe(false);

    const unscoped = await prisma.candidateInvite.findMany();
    expect(unscoped).toHaveLength(0);

    await expect(
      tenantScoped.run(ORG_A, (tx) =>
        tx.candidateInvite.create({
          data: {
            orgId: ORG_B,
            candidateRef: 'cross-tenant',
            tokenHash: 'cross-tenant-hash',
            expiresAt: new Date(Date.now() + 60_000),
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);
  }, 15_000);

  it('allows exactly one winner under concurrent redemption and blocks later revocation with 409', async () => {
    const issued = await candidateAuth.issue(ORG_A, 'cand-race', 60, 150);

    const attempts = await Promise.allSettled([
      candidateAuth.redeem(ORG_A, issued.rawToken),
      candidateAuth.redeem(ORG_A, issued.rawToken),
      candidateAuth.redeem(ORG_A, issued.rawToken),
    ]);

    const fulfilled = attempts.filter((r) => r.status === 'fulfilled');
    const rejected = attempts.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(UnauthorizedException);
    }

    await expect(candidateAuth.revoke(ORG_A, issued.id)).rejects.toBeInstanceOf(ConflictException);
  }, 15_000);

  it('prevents redemption after revocation and rejects expired invites in UTC', async () => {
    const revocable = await candidateAuth.issue(ORG_A, 'cand-revoke', 60);
    const revoked = await candidateAuth.revoke(ORG_A, revocable.id);
    expect(revoked).toEqual({ inviteId: revocable.id, revoked: true });
    await expect(candidateAuth.redeem(ORG_A, revocable.rawToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    const expired = await candidateAuth.issue(ORG_A, 'cand-expired', 60);
    await tenantScoped.run(ORG_A, (tx) =>
      tx.candidateInvite.update({
        where: { id: expired.id },
        data: { expiresAt: new Date(Date.now() - 5_000) },
      }),
    );
    await expect(candidateAuth.redeem(ORG_A, expired.rawToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  }, 15_000);
});
