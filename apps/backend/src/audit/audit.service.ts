import { type HttpException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { Effect, Layer } from 'effect';
import { ClsService } from 'nestjs-cls';
import { runEffect } from '../common/effect/run-effect';
import { WideEventService } from '../common/wide-event/wide-event.service';
import type { Prisma } from '../generated/prisma/client';
import { TenantScopedService } from '../prisma/tenant-scoped.service';
import {
  type AuditError,
  type AuditLogEntry,
  type AuditLogPage,
  AuditRepository,
  AuditStoreError,
  type ListAuditLogsFilter,
  type RecordAuditEventInput,
} from './audit.domain';
import { listOrgAuditLogs, recordAuditEvent } from './audit.programs';

function mapAuditError(error: AuditError): HttpException {
  switch (error._tag) {
    case 'AuditStoreError':
      return new InternalServerErrorException(`Audit log storage error during ${error.operation}`, {
        cause: error.cause,
      });
    default: {
      const exhaustive: never = error._tag;
      return new InternalServerErrorException(`Unhandled audit error: ${exhaustive}`);
    }
  }
}

function toAuditLogEntry(row: {
  id: string;
  orgId: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  requestId: string | null;
  metadata: Prisma.JsonValue;
  createdAt: Date;
}): AuditLogEntry {
  const metadata =
    typeof row.metadata === 'object' && row.metadata !== null && !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : {};
  return {
    id: row.id,
    orgId: row.orgId,
    actorUserId: row.actorUserId,
    actorRole: row.actorRole,
    action: row.action,
    resourceType: row.resourceType,
    resourceId: row.resourceId,
    requestId: row.requestId,
    metadata,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class AuditService {
  private readonly repoLayer: Layer.Layer<AuditRepository>;

  constructor(
    private readonly tenantScoped: TenantScopedService,
    private readonly cls: ClsService,
    private readonly wideEvent: WideEventService,
  ) {
    this.repoLayer = Layer.succeed(
      AuditRepository,
      AuditRepository.of({
        insert: (input) =>
          Effect.tryPromise({
            try: () => this.tenantScoped.run(input.orgId, (tx) => this.insertRow(tx, input)),
            catch: (cause) => new AuditStoreError({ operation: 'insert', cause }),
          }),

        list: (orgId, filter) =>
          Effect.tryPromise({
            try: () =>
              this.tenantScoped.run(orgId, async (tx): Promise<AuditLogPage> => {
                const rows = await tx.auditLog.findMany({
                  where: {
                    orgId,
                    ...(filter.action ? { action: filter.action } : {}),
                    ...(filter.resourceType ? { resourceType: filter.resourceType } : {}),
                    ...(filter.resourceId ? { resourceId: filter.resourceId } : {}),
                  },
                  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                  take: filter.limit + 1,
                  ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
                });

                const hasMore = rows.length > filter.limit;
                const slice = hasMore ? rows.slice(0, filter.limit) : rows;
                const items = slice.map(toAuditLogEntry);
                const nextCursor = hasMore ? (items[items.length - 1]?.id ?? null) : null;
                return { items, nextCursor };
              }),
            catch: (cause) => new AuditStoreError({ operation: 'list', cause }),
          }),
      }),
    );
  }

  private resolveRequestId(explicit?: string | null): string | null {
    if (explicit !== undefined) return explicit;
    return this.cls.isActive() ? (this.cls.getId() ?? null) : null;
  }

  private async insertRow(
    tx: Prisma.TransactionClient,
    input: RecordAuditEventInput,
  ): Promise<AuditLogEntry> {
    const created = await tx.auditLog.create({
      data: {
        orgId: input.orgId,
        actorUserId: input.actorUserId ?? null,
        actorRole: input.actorRole ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        requestId: this.resolveRequestId(input.requestId),
        metadata: (input.metadata ?? {}) as Prisma.InputJsonObject,
      },
    });
    return toAuditLogEntry(created);
  }

  /**
   * Append an audit entry inside an already-open tenant-scoped transaction so the domain
   * mutation and its audit record commit or roll back atomically.
   */
  recordInTx(tx: Prisma.TransactionClient, input: RecordAuditEventInput): Promise<AuditLogEntry> {
    return this.insertRow(tx, input);
  }

  record(input: RecordAuditEventInput): Promise<AuditLogEntry> {
    return runEffect(recordAuditEvent(input).pipe(Effect.provide(this.repoLayer)), mapAuditError);
  }

  listForOrg(orgId: string, filter: ListAuditLogsFilter): Promise<AuditLogPage> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      listOrgAuditLogs(orgId, filter).pipe(Effect.provide(this.repoLayer)),
      mapAuditError,
    );
  }
}
