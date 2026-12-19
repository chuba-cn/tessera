import {
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { APIError } from 'better-auth/api';
import type { BetterAuthService } from '../auth';
import type { WideEventService } from '../common/wide-event/wide-event.service';
import type { EntitlementsService } from '../entitlements';
import type { RegisterSsoProviderOutput } from './schemas';
import { SsoService } from './sso.service';

const OIDC_INPUT: RegisterSsoProviderOutput = {
  protocol: 'oidc',
  providerId: 'acme-oidc',
  issuer: 'https://idp.acme.test',
  domain: 'acme.test',
  oidcConfig: { clientId: 'cid', clientSecret: 'csecret' },
};

function makeService(overrides?: {
  assertFeatureEnabled?: jest.Mock;
  findOrgSsoProvider?: jest.Mock;
  listOrgSsoProviders?: jest.Mock;
  registerSSOProvider?: jest.Mock;
  verifyDomain?: jest.Mock;
}) {
  const registerSSOProvider =
    overrides?.registerSSOProvider ??
    jest.fn().mockResolvedValue({ domainVerificationToken: 'tok-123' });
  const verifyDomain = overrides?.verifyDomain ?? jest.fn().mockResolvedValue({});
  const findOrgSsoProvider =
    overrides?.findOrgSsoProvider ??
    jest.fn().mockResolvedValue({ id: 'p1', providerId: 'acme-oidc', domain: 'acme.test' });
  const listOrgSsoProviders = overrides?.listOrgSsoProviders ?? jest.fn().mockResolvedValue([]);
  const assertFeatureEnabled =
    overrides?.assertFeatureEnabled ?? jest.fn().mockResolvedValue(undefined);

  const betterAuth = {
    auth: { api: { registerSSOProvider, verifyDomain } },
    findOrgSsoProvider,
    listOrgSsoProviders,
  } as unknown as BetterAuthService;

  const entitlements = { assertFeatureEnabled } as unknown as EntitlementsService;
  const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;

  return {
    service: new SsoService(betterAuth, entitlements, wideEvent),
    wideEvent,
    registerSSOProvider,
    verifyDomain,
  };
}

describe('SsoService error mapping & gateway behavior', () => {
  describe('entitlement gating', () => {
    it.each([
      ['ForbiddenException', new ForbiddenException('feature disabled')],
      ['NotFoundException', new NotFoundException('org not found')],
    ])('maps %s from EntitlementsService to ForbiddenException (403)', async (_name, err) => {
      const { service } = makeService({
        assertFeatureEnabled: jest.fn().mockRejectedValue(err),
      });

      await expect(service.register('org-1', OIDC_INPUT, new Headers())).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('preserves infrastructure/DB outages from EntitlementsService as 500 InternalServerErrorException', async () => {
      const { service } = makeService({
        assertFeatureEnabled: jest.fn().mockRejectedValue(new Error('postgres connection refused')),
      });

      await expect(service.register('org-1', OIDC_INPUT, new Headers())).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });

  describe('register', () => {
    it('enriches wideEvent with non-sensitive providerId and protocol', async () => {
      const { service, wideEvent } = makeService();
      const result = await service.register('org-1', OIDC_INPUT, new Headers());

      expect(result).toEqual({
        providerId: 'acme-oidc',
        domain: 'acme.test',
        domainVerificationToken: 'tok-123',
      });
      expect(wideEvent.enrich).toHaveBeenCalledWith({
        sso: { providerId: 'acme-oidc', protocol: 'oidc' },
      });
    });

    it('maps Better-Auth 409 conflict to ConflictException (409)', async () => {
      const { service } = makeService({
        registerSSOProvider: jest
          .fn()
          .mockRejectedValue(new APIError('CONFLICT', { message: 'Provider already exists' })),
      });

      await expect(service.register('org-1', OIDC_INPUT, new Headers())).rejects.toThrow(
        ConflictException,
      );
    });

    it('maps Better-Auth 400 validation errors to UnprocessableEntityException (422)', async () => {
      const { service } = makeService({
        registerSSOProvider: jest
          .fn()
          .mockRejectedValue(new APIError('BAD_REQUEST', { message: 'Invalid OIDC discovery' })),
      });

      await expect(service.register('org-1', OIDC_INPUT, new Headers())).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('maps Better-Auth 403 providersLimit error to ForbiddenException (403)', async () => {
      const { service } = makeService({
        registerSSOProvider: jest
          .fn()
          .mockRejectedValue(new APIError('FORBIDDEN', { message: 'Provider limit reached' })),
      });

      await expect(service.register('org-1', OIDC_INPUT, new Headers())).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('maps unexpected errors to InternalServerErrorException (500) without leaking raw messages', async () => {
      const { service } = makeService({
        registerSSOProvider: jest
          .fn()
          .mockRejectedValue(new Error('secret postgres connection string failed')),
      });

      await expect(service.register('org-1', OIDC_INPUT, new Headers())).rejects.toThrow(
        InternalServerErrorException,
      );
      await expect(service.register('org-1', OIDC_INPUT, new Headers())).rejects.not.toThrow(
        /secret postgres/,
      );
    });
  });

  describe('verifyDomain', () => {
    it('maps Better-Auth 409 DOMAIN_VERIFIED to ConflictException (409)', async () => {
      const { service } = makeService({
        verifyDomain: jest.fn().mockRejectedValue(
          new APIError('CONFLICT', {
            message: 'Domain already verified',
            code: 'DOMAIN_VERIFIED',
          }),
        ),
      });

      await expect(service.verifyDomain('org-1', 'acme-oidc', new Headers())).rejects.toThrow(
        ConflictException,
      );
    });

    it('maps Better-Auth 502 DOMAIN_VERIFICATION_FAILED to UnprocessableEntityException (422)', async () => {
      const { service } = makeService({
        verifyDomain: jest.fn().mockRejectedValue(
          new APIError('BAD_GATEWAY', {
            message: 'DNS TXT record mismatch',
            code: 'DOMAIN_VERIFICATION_FAILED',
          }),
        ),
      });

      await expect(service.verifyDomain('org-1', 'acme-oidc', new Headers())).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('maps Better-Auth 404 NO_PENDING_VERIFICATION to UnprocessableEntityException (422)', async () => {
      const { service } = makeService({
        verifyDomain: jest.fn().mockRejectedValue(
          new APIError('NOT_FOUND', {
            message: 'No pending verification token',
            code: 'NO_PENDING_VERIFICATION',
          }),
        ),
      });

      await expect(service.verifyDomain('org-1', 'acme-oidc', new Headers())).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('maps DB/Redis outages during verifyDomain to 500 without leaking raw error text', async () => {
      const { service } = makeService({
        verifyDomain: jest
          .fn()
          .mockRejectedValue(new Error('ECONNREFUSED redis://internal-host:6379')),
      });

      await expect(service.verifyDomain('org-1', 'acme-oidc', new Headers())).rejects.toThrow(
        InternalServerErrorException,
      );
      await expect(service.verifyDomain('org-1', 'acme-oidc', new Headers())).rejects.not.toThrow(
        /ECONNREFUSED/,
      );
    });
  });
});
