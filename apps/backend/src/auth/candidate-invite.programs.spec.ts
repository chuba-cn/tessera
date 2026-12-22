import { Effect, Exit, Layer } from 'effect';
import {
  CandidateInviteRepository,
  hashInviteToken,
  InvalidOrExpiredInviteError,
  InviteAlreadyRedeemedError,
  InviteNotFoundError,
} from './candidate-invite.domain';
import {
  issueCandidateInvite,
  redeemCandidateInvite,
  revokeCandidateInvite,
} from './candidate-invite.programs';

interface StoredInvite {
  id: string;
  orgId: string;
  candidateRef: string;
  tokenHash: string;
  timeMultiplierPct: number;
  expiresAt: Date;
  redeemedAt: Date | null;
  revokedAt: Date | null;
}

function makeInMemoryInviteLayer(initial: StoredInvite[] = []) {
  const rows = new Map<string, StoredInvite>(initial.map((row) => [row.id, { ...row }]));
  let seq = initial.length;

  const layer = Layer.succeed(
    CandidateInviteRepository,
    CandidateInviteRepository.of({
      create: ({ orgId, candidateRef, tokenHash, timeMultiplierPct, expiresAt }) =>
        Effect.sync(() => {
          seq += 1;
          const id = `inv-${seq}`;
          rows.set(id, {
            id,
            orgId,
            candidateRef,
            tokenHash,
            timeMultiplierPct,
            expiresAt,
            redeemedAt: null,
            revokedAt: null,
          });
          return { id, expiresAt, timeMultiplierPct };
        }),

      claimByTokenHash: (orgId, tokenHash) =>
        Effect.sync(() => {
          const now = new Date();
          for (const row of rows.values()) {
            if (
              row.orgId === orgId &&
              row.tokenHash === tokenHash &&
              row.redeemedAt === null &&
              row.revokedAt === null &&
              row.expiresAt > now
            ) {
              row.redeemedAt = now;
              return {
                id: row.id,
                orgId: row.orgId,
                candidateRef: row.candidateRef,
                timeMultiplierPct: row.timeMultiplierPct,
                redeemedAt: now,
              };
            }
          }
          return null;
        }),

      revoke: (orgId, inviteId) =>
        Effect.sync(() => {
          const row = rows.get(inviteId);
          if (!row || row.orgId !== orgId) {
            return 'not_found' as const;
          }
          if (row.redeemedAt !== null) {
            return 'already_redeemed' as const;
          }
          if (row.revokedAt !== null) {
            return 'not_found' as const;
          }
          row.revokedAt = new Date();
          return 'revoked' as const;
        }),
    }),
  );

  return { layer, rows };
}

describe('candidate-invite Effect programs', () => {
  it('stores only the SHA-256 hash and returns a 43-char base64url raw token with default accommodation', async () => {
    const { layer, rows } = makeInMemoryInviteLayer();

    const issued = await Effect.runPromise(
      issueCandidateInvite('org-1', 'cand-42', 60).pipe(Effect.provide(layer)),
    );

    expect(issued.rawToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued.timeMultiplierPct).toBe(100);

    const stored = rows.get(issued.id);
    expect(stored).toBeDefined();
    expect(stored?.tokenHash).toBe(hashInviteToken(issued.rawToken));
    expect(stored?.tokenHash).not.toBe(issued.rawToken);
    expect(stored?.timeMultiplierPct).toBe(100);
  });

  it('redeems a matching raw token once and rejects a second redemption', async () => {
    const { layer } = makeInMemoryInviteLayer();

    const issued = await Effect.runPromise(
      issueCandidateInvite('org-1', 'cand-99', 60, 150).pipe(Effect.provide(layer)),
    );

    const first = await Effect.runPromise(
      redeemCandidateInvite('org-1', issued.rawToken).pipe(Effect.provide(layer)),
    );
    expect(first.id).toBe(issued.id);
    expect(first.orgId).toBe('org-1');
    expect(first.candidateRef).toBe('cand-99');
    expect(first.timeMultiplierPct).toBe(150);
    expect(first.redeemedAt).toBeInstanceOf(Date);

    const secondExit = await Effect.runPromiseExit(
      redeemCandidateInvite('org-1', issued.rawToken).pipe(Effect.provide(layer)),
    );
    expect(Exit.isFailure(secondExit)).toBe(true);
    if (Exit.isFailure(secondExit)) {
      const failure = secondExit.cause.reasons.find((r) => r._tag === 'Fail');
      expect(failure?.error).toBeInstanceOf(InvalidOrExpiredInviteError);
    }
  });

  it('rejects redemption when the invite has expired', async () => {
    const rawToken = 'A'.repeat(43);
    const { layer } = makeInMemoryInviteLayer([
      {
        id: 'inv-expired',
        orgId: 'org-1',
        candidateRef: 'cand-exp',
        tokenHash: hashInviteToken(rawToken),
        timeMultiplierPct: 100,
        expiresAt: new Date(Date.now() - 60_000),
        redeemedAt: null,
        revokedAt: null,
      },
    ]);

    const exit = await Effect.runPromiseExit(
      redeemCandidateInvite('org-1', rawToken).pipe(Effect.provide(layer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const failure = exit.cause.reasons.find((r) => r._tag === 'Fail');
      expect(failure?.error).toBeInstanceOf(InvalidOrExpiredInviteError);
    }
  });

  it('rejects redemption when orgId does not match the issuing organization', async () => {
    const { layer } = makeInMemoryInviteLayer();

    const issued = await Effect.runPromise(
      issueCandidateInvite('org-1', 'cand-1', 60).pipe(Effect.provide(layer)),
    );

    const exit = await Effect.runPromiseExit(
      redeemCandidateInvite('org-2', issued.rawToken).pipe(Effect.provide(layer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const failure = exit.cause.reasons.find((r) => r._tag === 'Fail');
      expect(failure?.error).toBeInstanceOf(InvalidOrExpiredInviteError);
    }
  });

  it('prevents subsequent redemption and repeat revocation after revoking an invite', async () => {
    const { layer } = makeInMemoryInviteLayer();

    const issued = await Effect.runPromise(
      issueCandidateInvite('org-1', 'cand-7', 60).pipe(Effect.provide(layer)),
    );

    const revoked = await Effect.runPromise(
      revokeCandidateInvite('org-1', issued.id).pipe(Effect.provide(layer)),
    );
    expect(revoked).toEqual({ inviteId: issued.id, revoked: true });

    const redeemExit = await Effect.runPromiseExit(
      redeemCandidateInvite('org-1', issued.rawToken).pipe(Effect.provide(layer)),
    );
    expect(Exit.isFailure(redeemExit)).toBe(true);
    if (Exit.isFailure(redeemExit)) {
      const failure = redeemExit.cause.reasons.find((r) => r._tag === 'Fail');
      expect(failure?.error).toBeInstanceOf(InvalidOrExpiredInviteError);
    }

    const secondRevokeExit = await Effect.runPromiseExit(
      revokeCandidateInvite('org-1', issued.id).pipe(Effect.provide(layer)),
    );
    expect(Exit.isFailure(secondRevokeExit)).toBe(true);
    if (Exit.isFailure(secondRevokeExit)) {
      const failure = secondRevokeExit.cause.reasons.find((r) => r._tag === 'Fail');
      expect(failure?.error).toBeInstanceOf(InviteNotFoundError);
    }
  });

  it('fails with InviteAlreadyRedeemedError when revoking a redeemed invite', async () => {
    const { layer } = makeInMemoryInviteLayer();

    const issued = await Effect.runPromise(
      issueCandidateInvite('org-1', 'cand-8', 60).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      redeemCandidateInvite('org-1', issued.rawToken).pipe(Effect.provide(layer)),
    );

    const exit = await Effect.runPromiseExit(
      revokeCandidateInvite('org-1', issued.id).pipe(Effect.provide(layer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const failure = exit.cause.reasons.find((r) => r._tag === 'Fail');
      expect(failure?.error).toBeInstanceOf(InviteAlreadyRedeemedError);
    }
  });

  it('fails with InviteNotFoundError when revoking a missing invite', async () => {
    const { layer } = makeInMemoryInviteLayer();

    const exit = await Effect.runPromiseExit(
      revokeCandidateInvite('org-1', 'inv-missing').pipe(Effect.provide(layer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const failure = exit.cause.reasons.find((r) => r._tag === 'Fail');
      expect(failure?.error).toBeInstanceOf(InviteNotFoundError);
    }
  });
});
