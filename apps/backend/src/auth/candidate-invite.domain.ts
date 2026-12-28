import { createHash, randomBytes } from 'node:crypto';
import { Context, type Effect, Schema } from 'effect';

export function generateInviteToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(32).toString('base64url');
  return { rawToken, tokenHash: hashInviteToken(rawToken) };
}

export function hashInviteToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export interface IssuedCandidateInvite {
  readonly id: string;
  readonly orgId: string;
  readonly candidateRef: string;
  readonly rawToken: string;
  readonly timeMultiplierPct: number;
  readonly expiresAt: Date;
}

export interface RedeemedCandidateInvite {
  readonly id: string;
  readonly orgId: string;
  readonly candidateRef: string;
  readonly timeMultiplierPct: number;
  readonly redeemedAt: Date;
}

export class InvalidOrExpiredInviteError extends Schema.TaggedError<InvalidOrExpiredInviteError>()(
  'InvalidOrExpiredInviteError',
  {
    orgId: Schema.NonEmptyString,
  },
) {}

export class InviteNotFoundError extends Schema.TaggedError<InviteNotFoundError>()(
  'InviteNotFoundError',
  {
    orgId: Schema.NonEmptyString,
    inviteId: Schema.NonEmptyString,
  },
) {}

export class InviteAlreadyRedeemedError extends Schema.TaggedError<InviteAlreadyRedeemedError>()(
  'InviteAlreadyRedeemedError',
  {
    orgId: Schema.NonEmptyString,
    inviteId: Schema.NonEmptyString,
  },
) {}

export class CandidateInviteStoreError extends Schema.TaggedError<CandidateInviteStoreError>()(
  'CandidateInviteStoreError',
  {
    operation: Schema.NonEmptyString,
    cause: Schema.Unknown,
  },
) {}

export type CandidateInviteError =
  | InvalidOrExpiredInviteError
  | InviteNotFoundError
  | InviteAlreadyRedeemedError
  | CandidateInviteStoreError;

export type RevokeCandidateInviteOutcome = 'revoked' | 'not_found' | 'already_redeemed';

export class CandidateInviteRepository extends Context.Service<
  CandidateInviteRepository,
  {
    readonly create: (params: {
      orgId: string;
      candidateRef: string;
      tokenHash: string;
      timeMultiplierPct: number;
      expiresAt: Date;
    }) => Effect.Effect<
      { id: string; expiresAt: Date; timeMultiplierPct: number },
      CandidateInviteStoreError
    >;
    readonly claimByTokenHash: (
      orgId: string,
      tokenHash: string,
    ) => Effect.Effect<RedeemedCandidateInvite | null, CandidateInviteStoreError>;
    readonly revoke: (
      orgId: string,
      inviteId: string,
    ) => Effect.Effect<RevokeCandidateInviteOutcome, CandidateInviteStoreError>;
  }
>()('auth/CandidateInviteRepository') {}
