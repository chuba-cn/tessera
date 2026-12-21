import {
  ConflictException,
  type HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Effect, Layer } from 'effect';
import { runEffect } from '../common/effect/run-effect';
import { WideEventService } from '../common/wide-event/wide-event.service';
import { TenantScopedService } from '../prisma/tenant-scoped.service';
import {
  type CandidateInviteError,
  CandidateInviteRepository,
  CandidateInviteStoreError,
  type RedeemedCandidateInvite,
} from './candidate-invite.domain';
import {
  issueCandidateInvite,
  redeemCandidateInvite,
  revokeCandidateInvite,
} from './candidate-invite.programs';

function mapCandidateInviteError(error: CandidateInviteError): HttpException {
  switch (error._tag) {
    case 'InvalidOrExpiredInviteError':
      return new UnauthorizedException('Invite token is invalid, expired, or already used');
    case 'InviteNotFoundError':
      return new NotFoundException(`Invite "${error.inviteId}" not found`);
    case 'InviteAlreadyRedeemedError':
      return new ConflictException(`Invite "${error.inviteId}" has already been redeemed`);
    case 'CandidateInviteStoreError':
      return new InternalServerErrorException(
        `Candidate invite storage error during ${error.operation}`,
        { cause: error.cause },
      );
    default: {
      const exhaustive: never = error;
      return new InternalServerErrorException(`Unhandled candidate invite error: ${exhaustive}`);
    }
  }
}

@Injectable()
export class CandidateAuthService {
  private readonly repoLayer: Layer.Layer<CandidateInviteRepository>;

  constructor(
    private readonly tenantScoped: TenantScopedService,
    private readonly wideEvent: WideEventService,
  ) {
    this.repoLayer = Layer.succeed(
      CandidateInviteRepository,
      CandidateInviteRepository.of({
        create: ({ orgId, candidateRef, tokenHash, timeMultiplierPct, expiresAt }) =>
          Effect.tryPromise({
            try: () =>
              this.tenantScoped.run(orgId, (tx) =>
                tx.candidateInvite.create({
                  data: {
                    orgId,
                    candidateRef,
                    tokenHash,
                    timeMultiplierPct,
                    expiresAt,
                  },
                  select: {
                    id: true,
                    expiresAt: true,
                    timeMultiplierPct: true,
                  },
                }),
              ),
            catch: (cause) => new CandidateInviteStoreError({ operation: 'create', cause }),
          }),

        claimByTokenHash: (orgId, tokenHash) =>
          Effect.tryPromise({
            try: () =>
              this.tenantScoped.run(orgId, async (tx) => {
                // Prisma maps DateTime to TIMESTAMP(3) (UTC wall clock without tz); compare and
                // write with UTC explicitly so non-UTC Postgres session timezones never skew expiry.
                const rows = await tx.$queryRaw<
                  Array<{
                    id: string;
                    org_id: string;
                    candidate_ref: string;
                    time_multiplier_pct: number;
                    redeemed_at: Date;
                  }>
                >`
                    UPDATE "candidate_invites"
                    SET "redeemed_at" = (NOW() AT TIME ZONE 'UTC')
                    WHERE "org_id" = ${orgId}
                      AND "token_hash" = ${tokenHash}
                      AND "redeemed_at" IS NULL
                      AND "revoked_at" IS NULL
                      AND "expires_at" > (NOW() AT TIME ZONE 'UTC')
                    RETURNING "id", "org_id", "candidate_ref", "time_multiplier_pct", "redeemed_at"
                  `;
                const row = rows[0];
                if (!row) return null;
                const claimed: RedeemedCandidateInvite = {
                  id: row.id,
                  orgId: row.org_id,
                  candidateRef: row.candidate_ref,
                  timeMultiplierPct: row.time_multiplier_pct,
                  redeemedAt: row.redeemed_at,
                };
                return claimed;
              }),
            catch: (cause) =>
              new CandidateInviteStoreError({
                operation: 'claimByTokenHash',
                cause,
              }),
          }),

        revoke: (orgId, inviteId) =>
          Effect.tryPromise({
            try: () =>
              this.tenantScoped.run(orgId, async (tx) => {
                const updated = await tx.candidateInvite.updateMany({
                  where: { id: inviteId, orgId, revokedAt: null, redeemedAt: null },
                  data: { revokedAt: new Date() },
                });
                if (updated.count > 0) {
                  return 'revoked' as const;
                }
                const existing = await tx.candidateInvite.findFirst({
                  where: { id: inviteId, orgId },
                  select: { redeemedAt: true },
                });
                return existing?.redeemedAt
                  ? ('already_redeemed' as const)
                  : ('not_found' as const);
              }),
            catch: (cause) => new CandidateInviteStoreError({ operation: 'revoke', cause }),
          }),
      }),
    );
  }

  async issue(orgId: string, candidateRef: string, ttlMinutes: number, timeMultiplierPct = 100) {
    this.wideEvent.enrich({ org: { id: orgId } });
    const issued = await runEffect(
      issueCandidateInvite(orgId, candidateRef, ttlMinutes, timeMultiplierPct).pipe(
        Effect.provide(this.repoLayer),
      ),
      mapCandidateInviteError,
    );
    this.wideEvent.enrich({ candidateInvite: { id: issued.id } });
    return issued;
  }

  async redeem(orgId: string, rawToken: string) {
    this.wideEvent.enrich({ org: { id: orgId } });
    const redeemed = await runEffect(
      redeemCandidateInvite(orgId, rawToken).pipe(Effect.provide(this.repoLayer)),
      mapCandidateInviteError,
    );
    this.wideEvent.enrich({ candidateInvite: { id: redeemed.id } });
    return redeemed;
  }

  revoke(orgId: string, inviteId: string) {
    this.wideEvent.enrich({ org: { id: orgId }, candidateInvite: { id: inviteId } });
    return runEffect(
      revokeCandidateInvite(orgId, inviteId).pipe(Effect.provide(this.repoLayer)),
      mapCandidateInviteError,
    );
  }
}
