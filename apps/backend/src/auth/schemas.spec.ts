import * as v from 'valibot';
import {
  InviteIdParamSchema,
  IssueCandidateInviteSchema,
  OrgIdParamSchema,
  RedeemCandidateInviteSchema,
} from './schemas';

describe('candidate auth Valibot schemas', () => {
  it('applies default ttlMinutes (7 days) and timeMultiplierPct (100) on IssueCandidateInviteSchema', () => {
    const parsed = v.parse(IssueCandidateInviteSchema, { candidateRef: '  cand-42  ' });
    expect(parsed).toEqual({
      candidateRef: 'cand-42',
      ttlMinutes: 60 * 24 * 7,
      timeMultiplierPct: 100,
    });
  });

  it('rejects out-of-bounds ttlMinutes, timeMultiplierPct, and oversized candidateRef', () => {
    expect(v.safeParse(IssueCandidateInviteSchema, { candidateRef: '' }).success).toBe(false);
    expect(v.safeParse(IssueCandidateInviteSchema, { candidateRef: 'a'.repeat(256) }).success).toBe(
      false,
    );
    expect(
      v.safeParse(IssueCandidateInviteSchema, { candidateRef: 'c1', ttlMinutes: 4 }).success,
    ).toBe(false);
    expect(
      v.safeParse(IssueCandidateInviteSchema, { candidateRef: 'c1', ttlMinutes: 60 * 24 * 31 })
        .success,
    ).toBe(false);
    expect(
      v.safeParse(IssueCandidateInviteSchema, { candidateRef: 'c1', timeMultiplierPct: 99 })
        .success,
    ).toBe(false);
    expect(
      v.safeParse(IssueCandidateInviteSchema, { candidateRef: 'c1', timeMultiplierPct: 301 })
        .success,
    ).toBe(false);
  });

  it('bounds orgId and token length on unauthenticated RedeemCandidateInviteSchema', () => {
    const valid = v.safeParse(RedeemCandidateInviteSchema, {
      orgId: 'org-123',
      token: 'A'.repeat(43),
    });
    expect(valid.success).toBe(true);

    expect(
      v.safeParse(RedeemCandidateInviteSchema, {
        orgId: 'o'.repeat(129),
        token: 'A'.repeat(43),
      }).success,
    ).toBe(false);

    expect(
      v.safeParse(RedeemCandidateInviteSchema, {
        orgId: 'org-123',
        token: 'A'.repeat(31),
      }).success,
    ).toBe(false);

    expect(
      v.safeParse(RedeemCandidateInviteSchema, {
        orgId: 'org-123',
        token: 'A'.repeat(129),
      }).success,
    ).toBe(false);
  });

  it('enforces OrgIdParamSchema bounds and InviteIdParamSchema UUID format', () => {
    expect(v.safeParse(OrgIdParamSchema, 'org-1').success).toBe(true);
    expect(v.safeParse(OrgIdParamSchema, '   ').success).toBe(false);
    expect(v.safeParse(OrgIdParamSchema, 'x'.repeat(129)).success).toBe(false);

    expect(v.safeParse(InviteIdParamSchema, '550e8400-e29b-41d4-a716-446655440000').success).toBe(
      true,
    );
    expect(v.safeParse(InviteIdParamSchema, 'not-a-uuid').success).toBe(false);
  });
});
