import {
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { WideEventService } from '../common/wide-event/wide-event.service';
import type { TenantScopedService } from '../prisma/tenant-scoped.service';
import { CandidateAuthService } from './candidate-auth.service';
import { hashInviteToken } from './candidate-invite.domain';

interface MockTx {
  candidateInvite: {
    create: jest.Mock;
    updateMany: jest.Mock;
    findFirst: jest.Mock;
  };
  $queryRaw: jest.Mock;
}

function makeHarness() {
  const tx: MockTx = {
    candidateInvite: {
      create: jest.fn(),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
    },
    $queryRaw: jest.fn(),
  };

  const tenantScoped = {
    run: jest.fn(async (_orgId: string, fn: (client: MockTx) => Promise<unknown>) => fn(tx)),
  } as unknown as TenantScopedService;

  const wideEvent = {
    enrich: jest.fn(),
  } as unknown as WideEventService;

  const service = new CandidateAuthService(tenantScoped, wideEvent);
  return { service, tx, tenantScoped, wideEvent };
}

describe('CandidateAuthService', () => {
  it('issues an invite, stores only the token hash, and never enriches wide events with rawToken or candidateRef', async () => {
    const { service, tx, wideEvent } = makeHarness();
    const expiresAt = new Date('2027-01-01T00:00:00.000Z');
    tx.candidateInvite.create.mockResolvedValue({
      id: 'inv-uuid-1',
      expiresAt,
      timeMultiplierPct: 125,
    });

    const issued = await service.issue('org-1', 'cand-secret-ref', 60, 125);

    expect(issued.id).toBe('inv-uuid-1');
    expect(issued.rawToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const createCall = tx.candidateInvite.create.mock.calls[0][0];
    expect(createCall.data.tokenHash).toBe(hashInviteToken(issued.rawToken));
    expect(createCall.data.tokenHash).not.toBe(issued.rawToken);

    const enrichedPayloads = (wideEvent.enrich as jest.Mock).mock.calls.map(([patch]) =>
      JSON.stringify(patch),
    );
    expect(enrichedPayloads.join(' ')).not.toContain(issued.rawToken);
    expect(enrichedPayloads.join(' ')).not.toContain('cand-secret-ref');
    expect(wideEvent.enrich).toHaveBeenCalledWith({ org: { id: 'org-1' } });
    expect(wideEvent.enrich).toHaveBeenCalledWith({ candidateInvite: { id: 'inv-uuid-1' } });
  });

  it('redeems a valid token via atomic UTC raw query and maps missing rows to 401 Unauthorized', async () => {
    const { service, tx, wideEvent } = makeHarness();
    const rawToken = 'B'.repeat(43);
    const redeemedAt = new Date('2026-12-21T20:00:00.000Z');
    tx.$queryRaw.mockResolvedValueOnce([
      {
        id: 'inv-uuid-2',
        org_id: 'org-1',
        candidate_ref: 'cand-2',
        time_multiplier_pct: 150,
        redeemed_at: redeemedAt,
      },
    ]);

    const redeemed = await service.redeem('org-1', rawToken);
    expect(redeemed).toEqual({
      id: 'inv-uuid-2',
      orgId: 'org-1',
      candidateRef: 'cand-2',
      timeMultiplierPct: 150,
      redeemedAt,
    });
    expect(wideEvent.enrich).toHaveBeenCalledWith({ candidateInvite: { id: 'inv-uuid-2' } });

    const sqlTemplate = (tx.$queryRaw.mock.calls[0][0] as readonly string[]).join(' ');
    expect(sqlTemplate).toContain("AT TIME ZONE 'UTC'");

    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(service.redeem('org-1', rawToken)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('revokes an unredeemed invite with both revokedAt: null and redeemedAt: null guards', async () => {
    const { service, tx } = makeHarness();
    tx.candidateInvite.updateMany.mockResolvedValue({ count: 1 });

    const res = await service.revoke('org-1', 'inv-uuid-3');
    expect(res).toEqual({ inviteId: 'inv-uuid-3', revoked: true });
    expect(tx.candidateInvite.updateMany).toHaveBeenCalledWith({
      where: { id: 'inv-uuid-3', orgId: 'org-1', revokedAt: null, redeemedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(tx.candidateInvite.findFirst).not.toHaveBeenCalled();
  });

  it('maps revoking an already-redeemed invite to 409 Conflict and missing/revoked to 404 NotFound', async () => {
    const { service, tx } = makeHarness();
    tx.candidateInvite.updateMany.mockResolvedValue({ count: 0 });
    tx.candidateInvite.findFirst.mockResolvedValueOnce({ redeemedAt: new Date() });

    await expect(service.revoke('org-1', 'inv-redeemed')).rejects.toBeInstanceOf(ConflictException);

    tx.candidateInvite.findFirst.mockResolvedValueOnce(null);
    await expect(service.revoke('org-1', 'inv-missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('maps storage failures to 500 with operation name and preserves cause without leaking DB details', async () => {
    const { service, tx } = makeHarness();
    const dbError = new Error('sensitive postgres password or constraint detail');
    tx.candidateInvite.updateMany.mockRejectedValue(dbError);

    let caught: unknown;
    try {
      await service.revoke('org-1', 'inv-err');
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(InternalServerErrorException);
    const httpErr = caught as InternalServerErrorException;
    expect(httpErr.message).toBe('Candidate invite storage error during revoke');
    expect(httpErr.message).not.toContain('sensitive postgres');
    expect(httpErr.cause).toBe(dbError);
  });
});
