import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Queue } from 'bullmq';
import { Pool } from 'pg';
import type { EnvConfig } from '../config/env.schema';
import { PrismaClient } from '../generated/prisma/client';
import { TenantScopedService } from '../prisma/tenant-scoped.service';
import type { OutboxJobData } from './outbox.domain';
import { OutboxService } from './outbox.service';
import { OutboxRelayService } from './outbox-relay.service';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set - this test needs a real migrated Postgres database`);
  }
  return value;
}

describe('domain_outbox_events Postgres RLS & narrow relay role', () => {
  const orgA = `outbox-rls-a-${randomUUID()}`;
  const orgB = `outbox-rls-b-${randomUUID()}`;

  const appPool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
  const appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
  const tenantScoped = new TenantScopedService(
    appPrisma as unknown as ConstructorParameters<typeof TenantScopedService>[0],
  );
  const outboxService = new OutboxService(tenantScoped);

  const relayUrl = process.env.OUTBOX_RELAY_DATABASE_URL;
  const relayPool = relayUrl ? new Pool({ connectionString: relayUrl, max: 2 }) : null;

  beforeAll(async () => {
    await appPrisma.$queryRaw`SELECT 1`;
    if (relayPool) {
      await relayPool.query('SELECT 1');
    }
  }, 30_000);

  afterAll(async () => {
    await appPrisma.$disconnect();
    await appPool.end();
    if (relayPool) {
      await relayPool.end();
    }
  }, 15_000);

  it('isolates domain_outbox_events per tenant for tessera_app and denies UPDATE/DELETE', async () => {
    const evtA = await outboxService.enqueue({
      orgId: orgA,
      eventType: 'branding.updated',
      aggregateType: 'org_branding',
      aggregateId: 'brand-a',
      payload: { hasLogo: true },
    });
    const evtB = await outboxService.enqueue({
      orgId: orgB,
      eventType: 'branding.updated',
      aggregateType: 'org_branding',
      aggregateId: 'brand-b',
    });

    const rowsA = await tenantScoped.run(orgA, (tx) => tx.domainOutboxEvent.findMany());
    expect(rowsA.some((r) => r.id === evtA.id)).toBe(true);
    expect(rowsA.some((r) => r.id === evtB.id)).toBe(false);

    const unscoped = await appPrisma.domainOutboxEvent.findMany({
      where: { orgId: { in: [orgA, orgB] } },
    });
    expect(unscoped).toHaveLength(0);

    await expect(
      tenantScoped.run(orgA, (tx) =>
        tx.domainOutboxEvent.create({
          data: {
            orgId: orgB,
            eventType: 'cross.tenant',
            aggregateType: 'org_branding',
            aggregateId: 'x',
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);

    const updated = await tenantScoped.run(orgA, (tx) =>
      tx.domainOutboxEvent.updateMany({ where: { id: evtA.id }, data: { status: 'PUBLISHED' } }),
    );
    expect(updated.count).toBe(0);

    const deleted = await tenantScoped.run(orgA, (tx) =>
      tx.domainOutboxEvent.deleteMany({ where: { id: evtA.id } }),
    );
    expect(deleted.count).toBe(0);
  }, 15_000);

  it('allows tessera_outbox_relay to poll and publish across orgs while denying access to all PII/audit tables and immutable columns', async () => {
    if (!relayUrl || !relayPool) {
      if (process.env.CI) {
        throw new Error('OUTBOX_RELAY_DATABASE_URL must be set in CI');
      }
      return;
    }

    const evt = await outboxService.enqueue({
      orgId: orgA,
      eventType: 'branding.updated',
      aggregateType: 'org_branding',
      aggregateId: `brand-relay-${randomUUID()}`,
      availableAt: new Date(0),
    });

    const queueAdd = jest.fn().mockResolvedValue(undefined);
    const config = {
      get: jest.fn((key: string) => (key === 'OUTBOX_RELAY_DATABASE_URL' ? relayUrl : undefined)),
    } as unknown as ConfigService<EnvConfig, true>;
    const relay = new OutboxRelayService(config, {
      add: queueAdd,
    } as unknown as Queue<OutboxJobData>);

    try {
      const published = await relay.pollOnce();
      expect(published).toBeGreaterThanOrEqual(1);
      expect(queueAdd).toHaveBeenCalledWith(
        'branding.updated',
        expect.objectContaining({ outboxEventId: evt.id, orgId: orgA }),
        expect.objectContaining({ jobId: evt.id }),
      );

      const refreshed = await tenantScoped.run(orgA, (tx) =>
        tx.domainOutboxEvent.findUnique({ where: { id: evt.id } }),
      );
      expect(refreshed?.status).toBe('PUBLISHED');
      expect(refreshed?.publishedAt).not.toBeNull();
    } finally {
      await relay.onApplicationShutdown();
    }

    await expect(relayPool.query('SELECT * FROM "audit_logs" LIMIT 1')).rejects.toThrow(
      /permission denied/i,
    );
    await expect(relayPool.query('SELECT * FROM "user" LIMIT 1')).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      relayPool.query(`UPDATE "domain_outbox_events" SET "payload" = '{}' WHERE "id" = $1`, [
        evt.id,
      ]),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      relayPool.query(`DELETE FROM "domain_outbox_events" WHERE "id" = $1`, [evt.id]),
    ).rejects.toThrow(/permission denied/i);
  }, 15_000);
});
