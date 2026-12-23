import { Effect } from 'effect';
import {
  AuditRepository,
  type ListAuditLogsFilter,
  type RecordAuditEventInput,
} from './audit.domain';

export function recordAuditEvent(input: RecordAuditEventInput) {
  return Effect.gen(function* () {
    const repo = yield* AuditRepository;
    return yield* repo.insert(input);
  });
}

export function listOrgAuditLogs(orgId: string, filter: ListAuditLogsFilter) {
  return Effect.gen(function* () {
    const repo = yield* AuditRepository;
    return yield* repo.list(orgId, filter);
  });
}
