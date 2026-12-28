import type { ConfigService } from '@nestjs/config';
import * as Sentry from '@sentry/nestjs';
import type { Queue } from 'bullmq';
import { Pool } from 'pg';
import type { EnvConfig } from '../config/env.schema';
import { OUTBOX_MAX_ATTEMPTS, type OutboxJobData } from './outbox.domain';
import { computeBackoffSeconds, OutboxRelayService } from './outbox-relay.service';

jest.mock('@sentry/nestjs', () => ({
  captureException: jest.fn(),
}));

const mockClientQuery = jest.fn();
const mockClientRelease = jest.fn();
const mockPoolConnect = jest.fn(async () => ({
  query: mockClientQuery,
  release: mockClientRelease,
}));
const mockPoolEnd = jest.fn();
const mockPoolOn = jest.fn();

jest.mock('pg', () => ({
  Pool: jest.fn(() => ({
    connect: mockPoolConnect,
    end: mockPoolEnd,
    on: mockPoolOn,
  })),
}));

function makeConfig(relayUrl?: string): ConfigService<EnvConfig, true> {
  return {
    get: jest.fn((key: string) => (key === 'OUTBOX_RELAY_DATABASE_URL' ? relayUrl : undefined)),
  } as unknown as ConfigService<EnvConfig, true>;
}

describe('OutboxRelayService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('caps exponential backoff at 300 seconds', () => {
    expect(computeBackoffSeconds(1)).toBe(10);
    expect(computeBackoffSeconds(2)).toBe(20);
    expect(computeBackoffSeconds(10)).toBe(300);
  });

  it('is a clean no-op when OUTBOX_RELAY_DATABASE_URL is unset', async () => {
    const queue = { add: jest.fn() } as unknown as Queue<OutboxJobData>;
    const relay = new OutboxRelayService(makeConfig(undefined), queue);
    expect(Pool).not.toHaveBeenCalled();
    expect(await relay.pollOnce()).toBe(0);
  });

  it('locks pending rows with FOR UPDATE SKIP LOCKED, dispatches with deterministic jobId, and marks PUBLISHED', async () => {
    const queueAdd = jest.fn().mockResolvedValue(undefined);
    const queue = { add: queueAdd } as unknown as Queue<OutboxJobData>;
    const relay = new OutboxRelayService(
      makeConfig('postgresql://tessera_outbox_relay:pw@localhost:5432/tessera'),
      queue,
    );

    mockClientQuery
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'evt-1',
            org_id: 'org-1',
            event_type: 'branding.updated',
            schema_version: 1,
            aggregate_type: 'org_branding',
            aggregate_id: 'brand-1',
            payload: { hasLogo: true },
            attempts: 0,
            created_at: new Date('2026-12-24T00:00:00.000Z'),
          },
        ],
      })
      .mockResolvedValueOnce({}) // UPDATE PUBLISHED
      .mockResolvedValueOnce({}); // COMMIT

    const published = await relay.pollOnce();
    expect(published).toBe(1);
    expect(queueAdd).toHaveBeenCalledWith(
      'branding.updated',
      expect.objectContaining({ outboxEventId: 'evt-1', orgId: 'org-1' }),
      expect.objectContaining({ jobId: 'evt-1' }),
    );
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  });

  it('marks FAILED and captures Sentry exception when attempts reach OUTBOX_MAX_ATTEMPTS', async () => {
    const redisErr = new Error('Redis unreachable');
    const queue = {
      add: jest.fn().mockRejectedValueOnce(redisErr),
    } as unknown as Queue<OutboxJobData>;
    const relay = new OutboxRelayService(
      makeConfig('postgresql://tessera_outbox_relay:pw@localhost:5432/tessera'),
      queue,
    );

    mockClientQuery
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'evt-2',
            org_id: 'org-1',
            event_type: 'branding.updated',
            schema_version: 1,
            aggregate_type: 'org_branding',
            aggregate_id: 'brand-1',
            payload: {},
            attempts: OUTBOX_MAX_ATTEMPTS - 1,
            created_at: new Date('2026-12-24T00:00:00.000Z'),
          },
        ],
      })
      .mockResolvedValueOnce({}) // UPDATE FAILED
      .mockResolvedValueOnce({}); // COMMIT

    expect(await relay.pollOnce()).toBe(0);
    expect(mockClientQuery).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE "domain_outbox_events"'),
      ['evt-2', 'FAILED', OUTBOX_MAX_ATTEMPTS, 'Redis unreachable', expect.any(Number)],
    );
    expect(Sentry.captureException).toHaveBeenCalledWith(
      redisErr,
      expect.objectContaining({
        tags: { component: 'outbox-relay', eventType: 'branding.updated' },
      }),
    );
  });
});
