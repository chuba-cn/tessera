import { type HttpException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { Effect, Layer } from 'effect';
import { runEffect } from '../common/effect/run-effect';
import type { Prisma } from '../generated/prisma/client';
import { TenantScopedService } from '../prisma/tenant-scoped.service';
import {
  type EnqueueOutboxEventInput,
  type OutboxError,
  type OutboxEventRecord,
  type OutboxEventStatus,
  OutboxRepository,
  OutboxStoreError,
} from './outbox.domain';
import { enqueueOutboxEvent } from './outbox.programs';

function mapOutboxError(error: OutboxError): HttpException {
  switch (error._tag) {
    case 'OutboxStoreError':
      return new InternalServerErrorException(`Outbox storage error during ${error.operation}`, {
        cause: error.cause,
      });
    default: {
      const exhaustive: never = error._tag;
      return new InternalServerErrorException(`Unhandled outbox error: ${exhaustive}`);
    }
  }
}

function normalizePayload(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function toOutboxRecord(row: {
  id: string;
  orgId: string;
  eventType: string;
  schemaVersion: number;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  status: string;
  attempts: number;
  availableAt: Date;
  createdAt: Date;
}): OutboxEventRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    eventType: row.eventType,
    schemaVersion: row.schemaVersion,
    aggregateType: row.aggregateType,
    aggregateId: row.aggregateId,
    payload: normalizePayload(row.payload),
    status: row.status as OutboxEventStatus,
    attempts: row.attempts,
    availableAt: row.availableAt,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class OutboxService {
  constructor(private readonly tenantScoped: TenantScopedService) {}

  private buildLayer(tx?: Prisma.TransactionClient): Layer.Layer<OutboxRepository> {
    return Layer.succeed(
      OutboxRepository,
      OutboxRepository.of({
        insert: (input) =>
          Effect.tryPromise({
            try: async () => {
              const runInsert = (client: Prisma.TransactionClient) =>
                client.domainOutboxEvent.create({
                  data: {
                    orgId: input.orgId,
                    eventType: input.eventType,
                    schemaVersion: input.schemaVersion ?? 1,
                    aggregateType: input.aggregateType,
                    aggregateId: input.aggregateId,
                    payload: (input.payload ?? {}) as Prisma.InputJsonValue,
                    availableAt: input.availableAt ?? new Date(),
                  },
                });
              const created = tx
                ? await runInsert(tx)
                : await this.tenantScoped.run(input.orgId, runInsert);
              return toOutboxRecord(created);
            },
            catch: (cause) => new OutboxStoreError({ operation: 'insert', cause }),
          }),
      }),
    );
  }

  enqueueInTx(
    tx: Prisma.TransactionClient,
    input: EnqueueOutboxEventInput,
  ): Promise<OutboxEventRecord> {
    return runEffect(
      enqueueOutboxEvent(input).pipe(Effect.provide(this.buildLayer(tx))),
      mapOutboxError,
    );
  }

  enqueue(input: EnqueueOutboxEventInput): Promise<OutboxEventRecord> {
    return runEffect(
      enqueueOutboxEvent(input).pipe(Effect.provide(this.buildLayer())),
      mapOutboxError,
    );
  }
}
