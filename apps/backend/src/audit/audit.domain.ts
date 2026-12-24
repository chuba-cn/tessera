import { Context, type Effect, Schema } from 'effect';

export type AuditMetadata = Record<string, string | number | boolean | null | string[]>;

export interface RecordAuditEventInput {
  readonly orgId: string;
  readonly actorUserId?: string | null;
  readonly actorRole?: string | null;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly requestId?: string | null;
  readonly metadata?: AuditMetadata;
}

export interface AuditLogEntry {
  readonly id: string;
  readonly orgId: string;
  readonly actorUserId: string | null;
  readonly actorRole: string | null;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly requestId: string | null;
  readonly metadata: Record<string, unknown>;
  readonly createdAt: Date;
}

export interface ListAuditLogsFilter {
  readonly action?: string;
  readonly resourceType?: string;
  readonly resourceId?: string;
  readonly cursor?: string;
  readonly limit: number;
}

export interface AuditLogPage {
  readonly items: ReadonlyArray<AuditLogEntry>;
  readonly nextCursor: string | null;
}

export class AuditStoreError extends Schema.TaggedError<AuditStoreError>()('AuditStoreError', {
  operation: Schema.NonEmptyString,
  cause: Schema.Unknown,
}) {}

export type AuditError = AuditStoreError;

export class AuditRepository extends Context.Service<
  AuditRepository,
  {
    readonly insert: (
      input: RecordAuditEventInput,
    ) => Effect.Effect<AuditLogEntry, AuditStoreError>;
    readonly list: (
      orgId: string,
      filter: ListAuditLogsFilter,
    ) => Effect.Effect<AuditLogPage, AuditStoreError>;
  }
>()('audit/AuditRepository') {}
