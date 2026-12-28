import { Context, type Effect, Schema } from 'effect';

export const OUTBOX_QUEUE_NAME = 'domain-outbox-events';
export const OUTBOX_MAX_ATTEMPTS = 10;

export type OutboxEventStatus = 'PENDING' | 'PUBLISHED' | 'FAILED';

export interface EnqueueOutboxEventInput {
  readonly orgId: string;
  readonly eventType: string;
  readonly schemaVersion?: number;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly payload?: Record<string, unknown>;
  readonly availableAt?: Date;
}

export interface OutboxEventRecord {
  readonly id: string;
  readonly orgId: string;
  readonly eventType: string;
  readonly schemaVersion: number;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly payload: Record<string, unknown>;
  readonly status: OutboxEventStatus;
  readonly attempts: number;
  readonly availableAt: Date;
  readonly createdAt: Date;
}

export interface OutboxJobData {
  readonly outboxEventId: string;
  readonly orgId: string;
  readonly eventType: string;
  readonly schemaVersion: number;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly payload: Record<string, unknown>;
  readonly occurredAtIso: string;
}

export class OutboxStoreError extends Schema.TaggedError<OutboxStoreError>()('OutboxStoreError', {
  operation: Schema.NonEmptyString,
  cause: Schema.Unknown,
}) {}

export type OutboxError = OutboxStoreError;

export class OutboxRepository extends Context.Service<
  OutboxRepository,
  {
    readonly insert: (
      input: EnqueueOutboxEventInput,
    ) => Effect.Effect<OutboxEventRecord, OutboxStoreError>;
  }
>()('outbox/OutboxRepository') {}
