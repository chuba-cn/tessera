import {
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { AuditService } from '../audit';
import type { WideEventService } from '../common/wide-event/wide-event.service';
import type { EntitlementsService } from '../entitlements';
import type { OutboxService } from '../outbox';
import type { TenantScopedService } from '../prisma/tenant-scoped.service';
import { BrandingService } from './branding.service';

function makeHarness() {
  const tx = {
    orgBranding: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
  };
  const tenantScoped = {
    run: jest.fn(async (_orgId: string, fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  } as unknown as TenantScopedService;
  const entitlements = {
    assertFeatureEnabled: jest.fn(),
  } as unknown as EntitlementsService;
  const audit = {
    recordInTx: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditService;
  const outbox = {
    enqueueInTx: jest.fn().mockResolvedValue(undefined),
  } as unknown as OutboxService;
  const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;

  const service = new BrandingService(tenantScoped, entitlements, audit, outbox, wideEvent);
  return { service, tx, tenantScoped, entitlements, audit, outbox, wideEvent };
}

describe('BrandingService', () => {
  it('maps Entitlements ForbiddenException and NotFoundException to 403 ForbiddenException', async () => {
    const { service, entitlements } = makeHarness();
    const input = { primaryColor: '#112233', accentColor: '#445566', hidePlatformBadge: false };
    const actor = { userId: 'u-1', role: 'owner' };

    (entitlements.assertFeatureEnabled as jest.Mock).mockRejectedValueOnce(
      new ForbiddenException('not enabled'),
    );
    await expect(service.upsertForOrg('org-1', input, actor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    (entitlements.assertFeatureEnabled as jest.Mock).mockRejectedValueOnce(
      new NotFoundException('not provisioned'),
    );
    await expect(service.upsertForOrg('org-1', input, actor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('preserves 500 InternalServerErrorException on Entitlements storage failures', async () => {
    const { service, entitlements } = makeHarness();
    const dbErr = new InternalServerErrorException('db down');
    (entitlements.assertFeatureEnabled as jest.Mock).mockRejectedValueOnce(dbErr);

    await expect(
      service.upsertForOrg(
        'org-1',
        { primaryColor: '#112233', accentColor: '#445566', hidePlatformBadge: false },
        { userId: 'u-1', role: 'owner' },
      ),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('upserts branding, records audit entry, and enqueues outbox event inside the same transaction', async () => {
    const { service, tx, entitlements, audit, outbox } = makeHarness();
    (entitlements.assertFeatureEnabled as jest.Mock).mockResolvedValueOnce({});
    tx.orgBranding.upsert.mockResolvedValueOnce({
      id: 'brand-1',
      orgId: 'org-1',
      companyName: 'Acme Corp',
      logoUrl: 'https://cdn.acme.com/logo.png',
      primaryColor: '#112233',
      accentColor: '#445566',
      welcomeMessage: 'Hello',
      completionMessage: 'Done',
      hidePlatformBadge: true,
      updatedAt: new Date(),
    });

    const saved = await service.upsertForOrg(
      'org-1',
      {
        companyName: 'Acme Corp',
        logoUrl: 'https://cdn.acme.com/logo.png',
        primaryColor: '#112233',
        accentColor: '#445566',
        welcomeMessage: 'Hello',
        completionMessage: 'Done',
        hidePlatformBadge: true,
      },
      { userId: 'u-1', role: 'admin' },
    );

    expect(saved.isCustom).toBe(true);
    expect(audit.recordInTx).toHaveBeenCalledWith(tx, {
      orgId: 'org-1',
      actorUserId: 'u-1',
      actorRole: 'admin',
      action: 'branding.updated',
      resourceType: 'org_branding',
      resourceId: 'brand-1',
      metadata: {
        primaryColor: '#112233',
        accentColor: '#445566',
        hidePlatformBadge: true,
        hasLogo: true,
      },
    });
    expect(outbox.enqueueInTx).toHaveBeenCalledWith(tx, {
      orgId: 'org-1',
      eventType: 'branding.updated',
      aggregateType: 'org_branding',
      aggregateId: 'brand-1',
      payload: {
        primaryColor: '#112233',
        accentColor: '#445566',
        hidePlatformBadge: true,
        hasLogo: true,
      },
    });
  });
});
