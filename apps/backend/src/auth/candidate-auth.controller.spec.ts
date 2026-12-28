import { InternalServerErrorException, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { RATE_LIMIT_POLICIES, type RateLimitService } from '../rate-limit';
import { CandidateAuthController } from './candidate-auth.controller';
import type { CandidateAuthService } from './candidate-auth.service';

describe('CandidateAuthController.redeemInvite dual-bucket penalty', () => {
  const res = {} as Response;
  const req = { ip: '127.0.0.1', headers: { 'cf-connecting-ip': '203.0.113.7' } };

  it('checks assertNotPenalized before DB and skips recordPenalty on valid redemption', async () => {
    const candidateAuth = {
      redeem: jest.fn().mockResolvedValueOnce({ inviteId: 'inv-1' }),
    } as unknown as CandidateAuthService;
    const rateLimit = {
      assertNotPenalized: jest.fn().mockResolvedValueOnce(undefined),
      recordPenalty: jest.fn(),
    } as unknown as RateLimitService;
    const controller = new CandidateAuthController(candidateAuth, rateLimit);

    await expect(
      controller.redeemInvite({ orgId: 'org-1', token: 'valid-token' }, req, res),
    ).resolves.toEqual({ inviteId: 'inv-1' });

    expect(rateLimit.assertNotPenalized).toHaveBeenCalledWith(
      RATE_LIMIT_POLICIES.inviteRedeemFail,
      '203.0.113.7',
      res,
    );
    expect(rateLimit.recordPenalty).not.toHaveBeenCalled();
  });

  it('burns 1 penalty token ONLY on UnauthorizedException, never on 500 storage errors', async () => {
    const candidateAuth = {
      redeem: jest
        .fn()
        .mockRejectedValueOnce(new UnauthorizedException('bad token'))
        .mockRejectedValueOnce(new InternalServerErrorException('db down')),
    } as unknown as CandidateAuthService;
    const rateLimit = {
      assertNotPenalized: jest.fn().mockResolvedValue(undefined),
      recordPenalty: jest.fn().mockResolvedValue(undefined),
    } as unknown as RateLimitService;
    const controller = new CandidateAuthController(candidateAuth, rateLimit);

    await expect(
      controller.redeemInvite({ orgId: 'org-1', token: 'wrong-token' }, req, res),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(rateLimit.recordPenalty).toHaveBeenCalledTimes(1);

    await expect(
      controller.redeemInvite({ orgId: 'org-1', token: 'any-token' }, req, res),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(rateLimit.recordPenalty).toHaveBeenCalledTimes(1);
  });
});
