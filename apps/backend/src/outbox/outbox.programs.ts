import { Effect } from 'effect';
import {
  type EnqueueOutboxEventInput,
  type OutboxEventRecord,
  OutboxRepository,
  type OutboxStoreError,
} from './outbox.domain';

export function enqueueOutboxEvent(
  input: EnqueueOutboxEventInput,
): Effect.Effect<OutboxEventRecord, OutboxStoreError, OutboxRepository> {
  return Effect.gen(function* () {
    const repo = yield* OutboxRepository;
    return yield* repo.insert(input);
  });
}
