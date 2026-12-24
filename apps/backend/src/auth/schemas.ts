import * as v from 'valibot';

export const OrgIdParamSchema = v.pipe(
  v.string('orgId must be a string'),
  v.trim(),
  v.minLength(1, 'orgId must not be empty'),
  v.maxLength(128, 'orgId must be at most 128 characters'),
);

export const IssueCandidateInviteSchema = v.object({
  candidateRef: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(1, 'candidateRef is required'),
    v.maxLength(255, 'candidateRef must be at most 255 characters'),
  ),
  ttlMinutes: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(5), v.maxValue(60 * 24 * 30)),
    60 * 24 * 7,
  ),
  timeMultiplierPct: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(100), v.maxValue(300)),
    100,
  ),
});

export const RedeemCandidateInviteSchema = v.object({
  orgId: OrgIdParamSchema,
  token: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(32, 'Invalid invite token'),
    v.maxLength(128, 'Invalid invite token'),
  ),
});

export const InviteIdParamSchema = v.pipe(v.string(), v.uuid('inviteId must be a valid UUID'));

export const IssuedCandidateInviteResponseSchema = v.object({
  id: v.pipe(v.string(), v.uuid()),
  orgId: v.string(),
  candidateRef: v.string(),
  rawToken: v.string(),
  timeMultiplierPct: v.pipe(v.number(), v.integer()),
  expiresAt: v.pipe(v.string(), v.isoTimestamp()),
});

export const RevokedCandidateInviteResponseSchema = v.object({
  inviteId: v.pipe(v.string(), v.uuid()),
  revoked: v.literal(true),
});

export const RedeemedCandidateInviteResponseSchema = v.object({
  id: v.pipe(v.string(), v.uuid()),
  orgId: v.string(),
  candidateRef: v.string(),
  timeMultiplierPct: v.pipe(v.number(), v.integer()),
  redeemedAt: v.pipe(v.string(), v.isoTimestamp()),
});

export type IssueCandidateInviteDto = v.InferInput<typeof IssueCandidateInviteSchema>;
export type IssueCandidateInviteOutput = v.InferOutput<typeof IssueCandidateInviteSchema>;
export type RedeemCandidateInviteDto = v.InferInput<typeof RedeemCandidateInviteSchema>;
export type RedeemCandidateInviteOutput = v.InferOutput<typeof RedeemCandidateInviteSchema>;
