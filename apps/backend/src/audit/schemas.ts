import * as v from 'valibot';

export const OrgIdParamSchema = v.pipe(
  v.string('orgId must be a string'),
  v.trim(),
  v.minLength(1, 'orgId must not be empty'),
  v.maxLength(128, 'orgId must be at most 128 characters'),
);

export const ListAuditLogsQuerySchema = v.object({
  action: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120))),
  resourceType: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80))),
  resourceId: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(128))),
  cursor: v.optional(v.pipe(v.string(), v.uuid('cursor must be a valid UUID'))),
  limit: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d+$/, 'limit must be a positive integer'),
      v.transform(Number),
      v.number(),
      v.integer(),
      v.minValue(1, 'limit must be at least 1'),
      v.maxValue(100, 'limit must be at most 100'),
    ),
    '50',
  ),
});

export const AuditLogEntryResponseSchema = v.object({
  id: v.pipe(v.string(), v.uuid()),
  orgId: v.string(),
  actorUserId: v.nullable(v.string()),
  actorRole: v.nullable(v.string()),
  action: v.string(),
  resourceType: v.string(),
  resourceId: v.string(),
  requestId: v.nullable(v.string()),
  metadata: v.record(v.string(), v.unknown()),
  createdAt: v.pipe(v.string(), v.isoTimestamp()),
});

export const AuditLogListResponseSchema = v.object({
  items: v.array(AuditLogEntryResponseSchema),
  nextCursor: v.nullable(v.pipe(v.string(), v.uuid())),
});

export type ListAuditLogsQueryDto = v.InferInput<typeof ListAuditLogsQuerySchema>;
export type ListAuditLogsQueryOutput = v.InferOutput<typeof ListAuditLogsQuerySchema>;
