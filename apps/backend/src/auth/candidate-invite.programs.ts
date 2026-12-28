import { Effect } from 'effect';
import {
  CandidateInviteRepository,
  generateInviteToken,
  hashInviteToken,
  InvalidOrExpiredInviteError,
  InviteAlreadyRedeemedError,
  InviteNotFoundError,
  type IssuedCandidateInvite,
} from './candidate-invite.domain';

export function issueCandidateInvite(
  orgId: string,
  candidateRef: string,
  ttlMinutes: number,
  timeMultiplierPct = 100,
) {
  return Effect.gen(function* () {
    const repo = yield* CandidateInviteRepository;
    const { rawToken, tokenHash } = generateInviteToken();
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
    const created = yield* repo.create({
      orgId,
      candidateRef,
      tokenHash,
      timeMultiplierPct,
      expiresAt,
    });

    const result: IssuedCandidateInvite = {
      id: created.id,
      orgId,
      candidateRef,
      rawToken,
      timeMultiplierPct: created.timeMultiplierPct,
      expiresAt: created.expiresAt,
    };
    return result;
  });
}

export function redeemCandidateInvite(orgId: string, rawToken: string) {
  return Effect.gen(function* () {
    const repo = yield* CandidateInviteRepository;
    const tokenHash = hashInviteToken(rawToken);
    const claimed = yield* repo.claimByTokenHash(orgId, tokenHash);

    if (!claimed) {
      return yield* Effect.fail(new InvalidOrExpiredInviteError({ orgId }));
    }

    return claimed;
  });
}

export function revokeCandidateInvite(orgId: string, inviteId: string) {
  return Effect.gen(function* () {
    const repo = yield* CandidateInviteRepository;
    const outcome = yield* repo.revoke(orgId, inviteId);

    switch (outcome) {
      case 'already_redeemed':
        return yield* Effect.fail(new InviteAlreadyRedeemedError({ orgId, inviteId }));
      case 'not_found':
        return yield* Effect.fail(new InviteNotFoundError({ orgId, inviteId }));
      case 'revoked':
        return { inviteId, revoked: true as const };
    }
  });
}
