import { InjectQueue } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Sentry from '@sentry/nestjs';
import type { Queue } from 'bullmq';
import { Pool } from 'pg';
import type { EnvConfig } from '../config/env.schema';
import { OUTBOX_MAX_ATTEMPTS, OUTBOX_QUEUE_NAME, type OutboxJobData } from './outbox.domain';

const POLL_INTERVAL_MS = 2_000;
const BATCH_SIZE = 25;
const REDIS_DISPATCH_TIMEOUT_MS = 5_000;

interface RawOutboxRow {
  id: string;
  org_id: string;
  event_type: string;
  schema_version: number;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown> | null;
  attempts: number;
  created_at: Date;
}

export function computeBackoffSeconds(attempts: number): number {
  return Math.min(300, 2 ** Math.min(attempts, 10) * 5);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

@Injectable()
export class OutboxRelayService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxRelayService.name);
  private readonly pool: Pool | null;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<number> | null = null;
  private stopping = false;

  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    @InjectQueue(OUTBOX_QUEUE_NAME)
    private readonly outboxQueue: Queue<OutboxJobData>,
  ) {
    const relayUrl = this.configService.get('OUTBOX_RELAY_DATABASE_URL', {
      infer: true,
    });
    if (relayUrl) {
      this.pool = new Pool({
        connectionString: relayUrl,
        max: 2,
        connectionTimeoutMillis: 5_000,
        idleTimeoutMillis: 30_000,
        query_timeout: 5_000,
      });

      // We need to prevent idle Neon/PgBouncer resets from crashing the process with an unhandled
      // error event.
      this.pool.on('error', (err) => {
        this.logger.warn(`Outbox relay pool idle error: ${err.message}`);
      });
    } else {
      this.pool = null;
    }
  }

  onApplicationBootstrap(): void {
    if (!this.pool) {
      this.logger.warn(
        'OUTBOX_RELAY_DATABASE_URL is not configured; outbox relay poller is disabled',
      );
      return;
    }
    this.scheduleNext(POLL_INTERVAL_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      await this.inFlight.catch(() => undefined);
    }
    if (this.pool) {
      await this.pool.end();
    }
  }

  private scheduleNext(delayMs: number): void {
    if (this.stopping) {
      return;
    }

    this.timer = setTimeout(() => {
      let fetchedFullBatched = false;
      this.inFlight = this.pollOnce()
        .then((processed) => {
          fetchedFullBatched = processed >= BATCH_SIZE;
          return processed;
        })
        .catch((err) => {
          this.logger.error(
            `Outbox relay poll failed: ${err instanceof Error ? err.message : String(err)}`,
          );
          Sentry.captureException(err, { tags: { component: 'outbox' } });
          return 0;
        })
        .finally(() => {
          this.inFlight = null;
          this.scheduleNext(fetchedFullBatched ? 0 : POLL_INTERVAL_MS);
        });
    }, delayMs);
    this.timer.unref();
  }

  async pollOnce(): Promise<number> {
    if (!this.pool) {
      return 0;
    }

    const client = await this.pool.connect();
    let publishedCount = 0;

    try {
      await client.query('BEGIN');
      const result = await client.query<RawOutboxRow>(
        `SELECT "id", "org_id", "event_type", "schema_version", "aggregate_type",
                        "aggregate_id", "payload", "attempts", "created_at"
                 FROM "domain_outbox_events"
                 WHERE "status" = 'PENDING' AND "available_at" <= NOW()
                 ORDER BY "available_at" ASC, "created_at" ASC
                 LIMIT $1
                 FOR UPDATE SKIP LOCKED`,
        [BATCH_SIZE],
      );

      for (const row of result.rows) {
        const jobData: OutboxJobData = {
          outboxEventId: row.id,
          orgId: row.org_id,
          eventType: row.event_type,
          schemaVersion: row.schema_version,
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          payload:
            row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
              ? row.payload
              : {},
          occurredAtIso: new Date(row.created_at).toISOString(),
        };

        let dispatchError: unknown = null;
        try {
          await withTimeout(
            this.outboxQueue.add(row.event_type, jobData, {
              jobId: row.id,
              attempts: 5,
              backoff: { type: 'exponential', delay: 2_000 },
              removeOnComplete: { age: 3_600, count: 1_000 },
              removeOnFail: { age: 604_800 },
            }),
            REDIS_DISPATCH_TIMEOUT_MS,
            `BULLMQ outbox dispatch (${row.id})`,
          );
        } catch (err) {
          dispatchError = err;
        }

        if (dispatchError === null) {
          await client.query(
            `UPDATE "domain_outbox_events"
            SET "status" = 'PUBLISHED', "published_at" = NOW(), "last_error" = NULL
            WHERE "id" = $1`,
            [row.id],
          );

          publishedCount += 1;
        } else {
          const nextAttempts = row.attempts + 1;
          const message =
            dispatchError instanceof Error ? dispatchError.message : String(dispatchError);
          const terminal = nextAttempts >= OUTBOX_MAX_ATTEMPTS;
          const nextStatus = terminal ? 'FAILED' : 'PENDING';
          const backoffSec = computeBackoffSeconds(nextAttempts);

          await client.query(
            `UPDATE "domain_outbox_events"
                       SET "status" = $2,
                           "attempts" = $3,
                           "last_error" = $4,
                           "available_at" = NOW() + ($5 * INTERVAL '1 second')
                       WHERE "id" = $1`,
            [row.id, nextStatus, nextAttempts, message.slice(0, 500), backoffSec],
          );

          if (terminal) {
            this.logger.error(
              `Outbox event ${row.id} (${row.event_type}) exhausted ${OUTBOX_MAX_ATTEMPTS} relay attempts: ${message}`,
            );
            Sentry.captureException(dispatchError, {
              tags: { component: 'outbox-relay', eventType: row.event_type },
            });
          }
        }
      }

      await client.query('COMMIT');
      return publishedCount;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}
