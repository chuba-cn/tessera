import { InternalServerErrorException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import type { TenantScopedService } from '../prisma/tenant-scoped.service';
import { OutboxService } from './outbox.service';

describe('OutboxService', () => {
  it('writes atomically inside a caller-supplied transaction without opening a nested TenantScopedService tx', async () => {
    const createdRow = {
      id: '00000000-0000-4000-8000-000000000010',
      orgId: 'org-1',
      eventType: 'branding.updated',
      schemaVersion: 1,
      aggregateType: 'org_branding',
      aggregateId: 'brand-1',
      payload: { hasLogo: true },
      status: 'PENDING',
      attempts: 0,
      availableAt: new Date('2026-12-24T00:00:00.000Z'),
      createdAt: new Date('2026-12-24T00:00:00.000Z'),
    };
    const tx = { domainOutboxEvent: { create: jest.fn().mockResolvedValueOnce(createdRow) } };
    const tenantScoped = { run: jest.fn() } as unknown as TenantScopedService;
    const service = new OutboxService(tenantScoped);

    const record = await service.enqueueInTx(tx as unknown as Prisma.TransactionClient, {
      orgId: 'org-1',
      eventType: 'branding.updated',
      aggregateType: 'org_branding',
      aggregateId: 'brand-1',
      payload: { hasLogo: true },
    });

    expect(tenantScoped.run).not.toHaveBeenCalled();
    expect(record.id).toBe(createdRow.id);
    expect(record.status).toBe('PENDING');
  });

  it('maps database failures to 500 InternalServerErrorException while preserving cause', async () => {
    const dbErr = new Error('disk full');
    const tenantScoped = {
      run: jest.fn().mockRejectedValueOnce(dbErr),
    } as unknown as TenantScopedService;
    const service = new OutboxService(tenantScoped);

    let caught: unknown;
    try {
      await service.enqueue({
        orgId: 'org-1',
        eventType: 'candidate.invited',
        aggregateType: 'candidate_invite',
        aggregateId: 'inv-1',
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(InternalServerErrorException);
    expect((caught as InternalServerErrorException).cause).toBe(dbErr);
  });
});
