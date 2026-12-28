import { InternalServerErrorException } from '@nestjs/common';
import type { ClsService } from 'nestjs-cls';
import type { WideEventService } from '../common/wide-event/wide-event.service';
import type { Prisma } from '../generated/prisma/client';
import type { TenantScopedService } from '../prisma/tenant-scoped.service';
import { AuditService } from './audit.service';

function makeHarness(clsActive = true, clsId: string | undefined = 'req-cls-1') {
  const tx = {
    auditLog: {
      create: jest.fn(),
      findMany: jest.fn(),
    },
  };
  const tenantScoped = {
    run: jest.fn(async (_orgId: string, fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  } as unknown as TenantScopedService;
  const cls = {
    isActive: jest.fn(() => clsActive),
    getId: jest.fn(() => clsId),
  } as unknown as ClsService;
  const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
  const service = new AuditService(tenantScoped, cls, wideEvent);
  return { service, tx, tenantScoped, cls, wideEvent };
}

describe('AuditService', () => {
  it('resolves requestId from CLS when active, falls back to null outside HTTP, and honors explicit null', async () => {
    const baseRow = {
      id: '00000000-0000-4000-8000-000000000001',
      orgId: 'org-1',
      actorUserId: 'user-1',
      actorRole: 'owner',
      action: 'branding.updated',
      resourceType: 'org_branding',
      resourceId: 'brand-1',
      requestId: 'req-cls-1',
      metadata: 'not-an-object',
      createdAt: new Date(),
    };

    const h1 = makeHarness(true, 'req-cls-1');
    h1.tx.auditLog.create.mockResolvedValueOnce(baseRow);
    const entry = await h1.service.recordInTx(h1.tx as unknown as Prisma.TransactionClient, {
      orgId: 'org-1',
      actorUserId: 'user-1',
      actorRole: 'owner',
      action: 'branding.updated',
      resourceType: 'org_branding',
      resourceId: 'brand-1',
    });
    expect(h1.tenantScoped.run).not.toHaveBeenCalled();
    expect(h1.tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ requestId: 'req-cls-1' }),
      }),
    );
    expect(entry.metadata).toEqual({});

    const h2 = makeHarness(false, undefined);
    h2.tx.auditLog.create.mockResolvedValueOnce({ ...baseRow, requestId: null });
    await h2.service.record({
      orgId: 'org-1',
      action: 'worker.ran',
      resourceType: 'job',
      resourceId: 'j-1',
    });
    expect(h2.tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ requestId: null }),
      }),
    );

    h1.tx.auditLog.create.mockResolvedValueOnce({ ...baseRow, requestId: null });
    await h1.service.record({
      orgId: 'org-1',
      action: 'branding.updated',
      resourceType: 'org_branding',
      resourceId: 'brand-1',
      requestId: null,
    });
    expect(h1.tx.auditLog.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ requestId: null }),
      }),
    );

    h1.tx.auditLog.create.mockResolvedValueOnce({ ...baseRow, requestId: 'req-override' });
    await h1.service.record({
      orgId: 'org-1',
      action: 'branding.updated',
      resourceType: 'org_branding',
      resourceId: 'brand-1',
      requestId: 'req-override',
    });
    expect(h1.tx.auditLog.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ requestId: 'req-override' }),
      }),
    );
  });

  it('paginates with take = limit + 1, forwards filters/cursor, and enriches wideEvent', async () => {
    const { service, tx, wideEvent } = makeHarness();
    const row1 = {
      id: '00000000-0000-4000-8000-000000000001',
      orgId: 'org-1',
      actorUserId: 'user-1',
      actorRole: 'owner',
      action: 'branding.updated',
      resourceType: 'org_branding',
      resourceId: 'brand-1',
      requestId: 'req-1',
      metadata: { hasLogo: true },
      createdAt: new Date('2026-12-23T12:00:00.000Z'),
    };
    const row2 = { ...row1, id: '00000000-0000-4000-8000-000000000002' };

    tx.auditLog.findMany.mockResolvedValueOnce([row1, row2]);
    const page1 = await service.listForOrg('org-1', {
      limit: 1,
      action: 'branding.updated',
      resourceType: 'org_branding',
      resourceId: 'brand-1',
      cursor: '00000000-0000-4000-8000-000000000009',
    });

    expect(wideEvent.enrich).toHaveBeenCalledWith({ org: { id: 'org-1' } });
    expect(tx.auditLog.findMany).toHaveBeenCalledWith({
      where: {
        orgId: 'org-1',
        action: 'branding.updated',
        resourceType: 'org_branding',
        resourceId: 'brand-1',
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 2,
      cursor: { id: '00000000-0000-4000-8000-000000000009' },
      skip: 1,
    });
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).toBe(row1.id);

    tx.auditLog.findMany.mockResolvedValueOnce([row2]);
    const page2 = await service.listForOrg('org-1', { limit: 1 });
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
  });

  it('maps database failures to 500 InternalServerErrorException while preserving cause', async () => {
    const { service, tx } = makeHarness();
    const dbErr = new Error('connection lost');
    tx.auditLog.findMany.mockRejectedValueOnce(dbErr);

    let caught: unknown;
    try {
      await service.listForOrg('org-1', { limit: 10 });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(InternalServerErrorException);
    expect((caught as InternalServerErrorException).cause).toBe(dbErr);
  });
});
