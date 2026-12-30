import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  type HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Effect, Layer, Result } from 'effect';
import * as v from 'valibot';
import { AuditService } from '../audit';
import { runEffect } from '../common/effect/run-effect';
import { WideEventService } from '../common/wide-event/wide-event.service';
import type { Prisma } from '../generated/prisma/client';
import { OutboxService } from '../outbox';
import { TenantScopedService } from '../prisma/tenant-scoped.service';
import type { RenderedNumericInstance } from './numeric-param.engine';
import {
  type CreateQuestionCommand,
  type CreateVersionCommand,
  CuratedQuestionImmutableError,
  computeQuestionContentHash,
  type ListQuestionsFilter,
  normalizeQuestionSource,
  type QuestionActor,
  QuestionConflictError,
  type QuestionDetailView,
  type QuestionDifficulty,
  type QuestionDomain,
  type QuestionError,
  type QuestionModality,
  QuestionNotFoundError,
  type QuestionPage,
  type QuestionQualityLevel,
  type QuestionReviewerType,
  type QuestionReviewVerdict,
  type QuestionSourceType,
  type QuestionStatus,
  QuestionStoreError,
  type QuestionSummaryView,
  QuestionsRepository,
  QuestionValidationError,
  QuestionVersionNotFoundError,
  type QuestionVersionView,
  qualityAfterHumanReview,
  type ReviewQuestionCommand,
  type RubricInput,
  type RubricScoringLevel,
  type RubricView,
  sourceForNextVersion,
} from './questions.domain';
import {
  cloneQuestionToOrg,
  createNextQuestionVersion,
  createQuestion,
  getQuestionDetail,
  getQuestionVersion,
  listQuestions,
  previewNumericQuestion,
  reviewQuestionVersion,
  transitionQuestionStatus,
  validateQuestionBusinessRules,
} from './questions.programs';
import { CreateQuestionSchema } from './schemas';

function mapQuestionError(error: QuestionError): HttpException {
  switch (error._tag) {
    case 'QuestionNotFoundError':
      return new NotFoundException(`Question "${error.questionId}" was not found`);
    case 'QuestionVersionNotFoundError':
      return new NotFoundException(
        `Version ${error.versionNumber} for question "${error.questionId}" was not found`,
      );
    case 'CuratedQuestionImmutableError':
      return new ForbiddenException(
        `Curated question "${error.questionId}" is read-only. Clone it into your organization to customize it.`,
      );
    case 'QuestionValidationError':
      return new BadRequestException(error.reason);
    case 'QuestionConflictError':
      return new ConflictException(error.reason);
    case 'QuestionStoreError':
      return new InternalServerErrorException(`Question storage error during ${error.operation}`, {
        cause: error.cause,
      });
    default: {
      const exhaustive: never = error;
      return new InternalServerErrorException(`Unhandled question error: ${exhaustive}`);
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function isUniqueViolation(cause: unknown): boolean {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    (cause as { code?: unknown }).code === 'P2002'
  );
}

function toRubricView(
  rubric: {
    id: string;
    instructions: string | null;
    criteria: Array<{
      id: string;
      sortOrder: number;
      title: string;
      description: string;
      maxPoints: number;
      scoringLevels: unknown;
    }>;
  } | null,
): RubricView | null {
  if (!rubric) return null;
  return {
    id: rubric.id,
    instructions: rubric.instructions,
    criteria: rubric.criteria
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => ({
        id: c.id,
        sortOrder: c.sortOrder,
        title: c.title,
        description: c.description,
        maxPoints: c.maxPoints,
        scoringLevels: Array.isArray(c.scoringLevels)
          ? (c.scoringLevels as RubricScoringLevel[])
          : [],
      })),
  };
}

const VERSION_INCLUDE = {
  rubric: { include: { criteria: { orderBy: { sortOrder: 'asc' } } } },
  reviews: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.QuestionVersionInclude;

function toVersionView(
  row: Prisma.QuestionVersionGetPayload<{ include: typeof VERSION_INCLUDE }>,
): QuestionVersionView {
  return {
    id: row.id,
    questionId: row.questionId,
    versionNumber: row.versionNumber,
    title: row.title,
    promptMarkdown: row.promptMarkdown,
    maxPoints: row.maxPoints,
    estimatedSeconds: row.estimatedSeconds,
    spec: asRecord(row.spec),
    answerKey: asRecord(row.answerKey),
    contentHash: row.contentHash,
    source: {
      type: row.sourceType as QuestionSourceType,
      reference: row.sourceReference,
      licence: row.licence,
    },
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
    rubric: toRubricView(row.rubric),
    reviews: row.reviews.map((review) => ({
      id: review.id,
      reviewerType: review.reviewerType as QuestionReviewerType,
      reviewerUserId: review.reviewerUserId,
      modelName: review.modelName,
      promptVersion: review.promptVersion,
      verdict: review.verdict as QuestionReviewVerdict,
      blindAnswerMatched: review.blindAnswerMatched,
      notes: review.notes,
      createdAt: review.createdAt,
    })),
  };
}

async function createRubricInTx(
  tx: Prisma.TransactionClient,
  orgId: string,
  questionVersionId: string,
  rubric: RubricInput | null | undefined,
): Promise<void> {
  if (!rubric) return;
  const createdRubric = await tx.rubric.create({
    data: {
      orgId,
      questionVersionId,
      isCurated: false,
      instructions: rubric.instructions ?? null,
    },
  });

  await tx.rubricCriterion.createMany({
    data: rubric.criteria.map((c) => ({
      orgId,
      rubricId: createdRubric.id,
      isCurated: false,
      sortOrder: c.sortOrder,
      title: c.title,
      description: c.description,
      maxPoints: c.maxPoints,
      scoringLevels: c.scoringLevels as unknown as Prisma.InputJsonValue,
    })),
  });
}

async function loadQuestionDetailInTx(
  tx: Prisma.TransactionClient,
  questionId: string,
): Promise<QuestionDetailView | null> {
  const row = await tx.question.findFirst({
    where: { id: questionId },
    include: {
      versions: {
        orderBy: { versionNumber: 'asc' },
        select: { versionNumber: true },
      },
    },
  });
  if (!row) return null;

  const current = await tx.questionVersion.findFirst({
    where: { questionId, versionNumber: row.currentVersionNumber },
    include: VERSION_INCLUDE,
  });
  if (!current) return null;
  return {
    id: row.id,
    orgId: row.orgId,
    isCurated: row.isCurated,
    slug: row.slug,
    externalId: row.externalId,
    modality: row.modality as QuestionModality,
    domain: row.domain as QuestionDomain,
    difficulty: row.difficulty as QuestionDifficulty,
    status: row.status as QuestionStatus,
    qualityLevel: row.qualityLevel as QuestionQualityLevel,
    tags: row.tags,
    currentVersionNumber: row.currentVersionNumber,
    exposureCount: row.exposureCount,
    maxExposures: row.maxExposures,
    retiredAt: row.retiredAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    currentVersion: toVersionView(current),
    versionNumbers: row.versions.map((version) => version.versionNumber),
  };
}

export interface QuestionExposure {
  readonly questionId: string;
  readonly exposureCount: number;
  readonly autoRetired: boolean;
}

@Injectable()
export class QuestionsService {
  private readonly repoLayer: Layer.Layer<QuestionsRepository>;

  constructor(
    tenantScoped: TenantScopedService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly wideEvent: WideEventService,
  ) {
    this.repoLayer = Layer.succeed(
      QuestionsRepository,
      QuestionsRepository.of({
        createWithAuditAndOutbox: (orgId, input, contentHash, actor) =>
          Effect.tryPromise({
            try: () =>
              tenantScoped.run(orgId, async (tx) => {
                const source = normalizeQuestionSource(input.source);
                const question = await tx.question.create({
                  data: {
                    orgId,
                    isCurated: false,
                    slug: input.slug ?? null,
                    externalId: input.externalId ?? null,
                    modality: input.modality,
                    domain: input.domain,
                    difficulty: input.difficulty,
                    status: input.status,
                    tags: [...input.tags],
                    currentVersionNumber: 1,
                    maxExposures: input.maxExposures ?? null,
                    createdByUserId: actor.userId,
                  },
                });

                const version = await tx.questionVersion.create({
                  data: {
                    orgId,
                    questionId: question.id,
                    isCurated: false,
                    versionNumber: 1,
                    title: input.title,
                    promptMarkdown: input.promptMarkdown,
                    maxPoints: input.maxPoints,
                    estimatedSeconds: input.estimatedSeconds,
                    spec: input.spec as Prisma.InputJsonValue,
                    answerKey: input.answerKey as Prisma.InputJsonValue,
                    contentHash,
                    sourceType: source.type,
                    sourceReference: source.reference,
                    licence: source.licence,
                    createdByUserId: actor.userId,
                  },
                });

                await createRubricInTx(tx, orgId, version.id, input.rubric);

                const metadata = {
                  modality: input.modality,
                  domain: input.domain,
                  difficulty: input.difficulty,
                  status: input.status,
                  sourceType: source.type,
                  versionNumber: 1,
                };

                await audit.recordInTx(tx, {
                  orgId,
                  actorUserId: actor.userId,
                  actorRole: actor.role,
                  action: 'question.created',
                  resourceType: 'question',
                  resourceId: question.id,
                  metadata,
                });

                await outbox.enqueueInTx(tx, {
                  orgId,
                  eventType: 'question.created',
                  aggregateType: 'question',
                  aggregateId: question.id,
                  payload: metadata,
                });

                const detail = await loadQuestionDetailInTx(tx, question.id);
                if (!detail) {
                  throw new Error(`Created question ${question.id} could not be reloaded`);
                }
                return detail;
              }),
            catch: (cause) =>
              isUniqueViolation(cause)
                ? new QuestionConflictError({
                    reason:
                      'A question with this slug or externalId already exists in this organization',
                  })
                : new QuestionStoreError({
                    operation: 'createWithAuditAndOutbox',
                    cause,
                  }),
          }),

        list: (orgId, filter) =>
          Effect.tryPromise({
            try: () =>
              tenantScoped.run(orgId, async (tx) => {
                const scopeFilter: Prisma.QuestionWhereInput = filter.includeCurated
                  ? {}
                  : { isCurated: false, orgId };
                const where: Prisma.QuestionWhereInput = {
                  ...scopeFilter,
                  ...(filter.modality ? { modality: filter.modality } : {}),
                  ...(filter.domain ? { domain: filter.domain } : {}),
                  ...(filter.difficulty ? { difficulty: filter.difficulty } : {}),
                  ...(filter.status ? { status: filter.status } : {}),
                  ...(filter.tag ? { tags: { has: filter.tag } } : {}),
                };

                let cursorCondition: Prisma.QuestionWhereInput | undefined;
                if (filter.cursor) {
                  const anchor = await tx.question.findFirst({
                    where: { ...scopeFilter, id: filter.cursor },
                    select: { id: true, createdAt: true },
                  });
                  // Return empty page on unknown/stale cursor instead of resetting to page 1.
                  if (!anchor) {
                    return { items: [], nextCursor: null };
                  }
                  cursorCondition = {
                    OR: [
                      { createdAt: { lt: anchor.createdAt } },
                      { createdAt: anchor.createdAt, id: { lt: anchor.id } },
                    ],
                  };
                }

                const rows = await tx.question.findMany({
                  where: cursorCondition ? { AND: [where, cursorCondition] } : where,
                  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                  take: filter.limit + 1,
                  include: {
                    versions: {
                      orderBy: { versionNumber: 'desc' },
                      take: 1,
                      select: { title: true, maxPoints: true },
                    },
                  },
                });

                const hasMore = rows.length > filter.limit;
                const pageRows = hasMore ? rows.slice(0, filter.limit) : rows;
                const items: QuestionSummaryView[] = pageRows.map((row) => ({
                  id: row.id,
                  orgId: row.orgId,
                  isCurated: row.isCurated,
                  slug: row.slug,
                  externalId: row.externalId,
                  modality: row.modality as QuestionModality,
                  domain: row.domain as QuestionDomain,
                  difficulty: row.difficulty as QuestionDifficulty,
                  status: row.status as QuestionStatus,
                  qualityLevel: row.qualityLevel as QuestionQualityLevel,
                  tags: row.tags,
                  currentVersionNumber: row.currentVersionNumber,
                  exposureCount: row.exposureCount,
                  maxExposures: row.maxExposures,
                  retiredAt: row.retiredAt,
                  createdAt: row.createdAt,
                  updatedAt: row.updatedAt,
                  latestTitle: row.versions[0]?.title ?? '',
                  latestMaxPoints: row.versions[0]?.maxPoints ?? 0,
                }));

                return {
                  items,
                  nextCursor: hasMore ? pageRows[pageRows.length - 1].id : null,
                };
              }),
            catch: (cause) => new QuestionStoreError({ operation: 'list', cause }),
          }),

        getDetail: (orgId, questionId) =>
          Effect.gen(function* () {
            const detail = yield* Effect.tryPromise({
              try: () => tenantScoped.run(orgId, (tx) => loadQuestionDetailInTx(tx, questionId)),
              catch: (cause) => new QuestionStoreError({ operation: 'getDetail', cause }),
            });
            if (!detail) {
              return yield* Effect.fail(new QuestionNotFoundError({ orgId, questionId }));
            }
            return detail;
          }),

        getVersion: (orgId, questionId, versionNumber) =>
          Effect.gen(function* () {
            const result = yield* Effect.tryPromise({
              try: () =>
                tenantScoped.run(orgId, async (tx) => {
                  const parent = await tx.question.findFirst({
                    where: { id: questionId },
                    select: { id: true },
                  });
                  if (!parent) return { kind: 'no-question' as const };

                  const version = await tx.questionVersion.findFirst({
                    where: { questionId, versionNumber },
                    include: VERSION_INCLUDE,
                  });
                  if (!version) return { kind: 'no-version' as const };
                  return {
                    kind: 'ok' as const,
                    version: toVersionView(version),
                  };
                }),
              catch: (cause) => new QuestionStoreError({ operation: 'getVersion', cause }),
            });

            if (result.kind === 'no-question') {
              return yield* Effect.fail(new QuestionNotFoundError({ orgId, questionId }));
            }
            if (result.kind === 'no-version') {
              return yield* Effect.fail(
                new QuestionVersionNotFoundError({ questionId, versionNumber }),
              );
            }
            return result.version;
          }),

        createNextVersionWithAuditAndOutbox: (orgId, questionId, input, actor) =>
          Effect.gen(function* () {
            const outcome = yield* Effect.tryPromise({
              try: () =>
                tenantScoped.run(orgId, async (tx) => {
                  // Plain SELECT first so curated rows return 403 (FOR UPDATE applies UPDATE RLS
                  // which hides curated rows from tessera_app).
                  const visible = await tx.question.findFirst({
                    where: { id: questionId },
                    select: { id: true, isCurated: true, status: true },
                  });
                  if (!visible) return { kind: 'not-found' as const };
                  if (visible.isCurated) return { kind: 'curated' as const };
                  if (visible.status === 'RETIRED') {
                    return {
                      kind: 'conflict' as const,
                      reason:
                        'Retired questions cannot be edited; clone it to create a fresh editable item',
                    };
                  }

                  // Single-row FOR UPDATE lock serializes concurrent CoW edits cleanly into v2, v3...
                  const locked = await tx.$queryRaw<
                    Array<{
                      id: string;
                      modality: string;
                      status: string;
                      current_version_number: number;
                      domain: string;
                      difficulty: string;
                      tags: string[];
                      max_exposures: number | null;
                    }>
                  >`SELECT "id", "modality", "status", "current_version_number", "domain", "difficulty", "tags", "max_exposures"
                      FROM "questions"
                      WHERE "id" = ${questionId} AND "org_id" = ${orgId}
                      FOR UPDATE`;

                  const parent = locked[0];
                  if (!parent) return { kind: 'not-found' as const };
                  if (parent.status === 'RETIRED') {
                    return {
                      kind: 'conflict' as const,
                      reason:
                        'Retired questions cannot be edited; clone it to create a fresh editable item',
                    };
                  }

                  const previous = await tx.questionVersion.findFirstOrThrow({
                    where: {
                      orgId,
                      questionId,
                      versionNumber: parent.current_version_number,
                    },
                    select: {
                      sourceType: true,
                      sourceReference: true,
                      licence: true,
                    },
                  });
                  const source = sourceForNextVersion(
                    {
                      type: previous.sourceType as QuestionSourceType,
                      reference: previous.sourceReference,
                      licence: previous.licence,
                    },
                    input.source,
                  );

                  // Parse & apply modality defaults FIRST, then run business rules & compute hash
                  // from the exact normalized output that will be stored.
                  const schemaCheck = v.safeParse(CreateQuestionSchema, {
                    modality: parent.modality,
                    source,
                    domain: input.domain ?? parent.domain,
                    difficulty: input.difficulty ?? parent.difficulty,
                    tags: input.tags ?? parent.tags,
                    maxExposures:
                      input.maxExposures === undefined ? parent.max_exposures : input.maxExposures,
                    title: input.title,
                    promptMarkdown: input.promptMarkdown,
                    maxPoints: input.maxPoints,
                    estimatedSeconds: input.estimatedSeconds,
                    spec: input.spec,
                    answerKey: input.answerKey,
                    rubric: input.rubric,
                  });
                  if (!schemaCheck.success) {
                    const details = schemaCheck.issues
                      .map(
                        (issue) =>
                          `${issue.path?.map((p) => p.key).join('.') ?? 'body'}: ${issue.message}`,
                      )
                      .join('; ');
                    return { kind: 'invalid' as const, reason: details };
                  }

                  const ruleResult = Effect.runSync(
                    Effect.result(validateQuestionBusinessRules(schemaCheck.output)),
                  );
                  if (Result.isFailure(ruleResult)) {
                    return {
                      kind: 'invalid' as const,
                      reason: ruleResult.failure.reason,
                    };
                  }

                  const normalizedHash = computeQuestionContentHash(schemaCheck.output);
                  const nextVersion = parent.current_version_number + 1;

                  const createdVersion = await tx.questionVersion.create({
                    data: {
                      orgId,
                      questionId,
                      isCurated: false,
                      versionNumber: nextVersion,
                      title: schemaCheck.output.title,
                      promptMarkdown: schemaCheck.output.promptMarkdown,
                      maxPoints: schemaCheck.output.maxPoints,
                      estimatedSeconds: schemaCheck.output.estimatedSeconds,
                      spec: schemaCheck.output.spec as Prisma.InputJsonValue,
                      answerKey: schemaCheck.output.answerKey as Prisma.InputJsonValue,
                      contentHash: normalizedHash,
                      sourceType: source.type,
                      sourceReference: source.reference,
                      licence: source.licence,
                      createdByUserId: actor.userId,
                    },
                  });

                  await createRubricInTx(tx, orgId, createdVersion.id, schemaCheck.output.rubric);

                  await tx.question.update({
                    where: { orgId_id: { orgId, id: questionId } },
                    data: {
                      currentVersionNumber: nextVersion,
                      // A review covers the exact text that was read, so an edit starts over.
                      qualityLevel: 'UNREVIEWED',
                      ...(input.domain ? { domain: input.domain } : {}),
                      ...(input.difficulty ? { difficulty: input.difficulty } : {}),
                      ...(input.tags ? { tags: [...schemaCheck.output.tags] } : {}),
                      ...(input.maxExposures !== undefined
                        ? { maxExposures: input.maxExposures }
                        : {}),
                    },
                  });

                  const metadata = {
                    modality: parent.modality,
                    previousVersionNumber: parent.current_version_number,
                    versionNumber: nextVersion,
                    previousSourceType: previous.sourceType,
                    sourceType: source.type,
                  };

                  await audit.recordInTx(tx, {
                    orgId,
                    actorUserId: actor.userId,
                    actorRole: actor.role,
                    action: 'question.version_created',
                    resourceType: 'question',
                    resourceId: questionId,
                    metadata,
                  });

                  await outbox.enqueueInTx(tx, {
                    orgId,
                    eventType: 'question.version_created',
                    aggregateType: 'question',
                    aggregateId: questionId,
                    payload: metadata,
                  });

                  const detail = await loadQuestionDetailInTx(tx, questionId);
                  if (!detail) {
                    throw new Error(`Updated question ${questionId} could not be reloaded`);
                  }
                  return { kind: 'ok' as const, detail };
                }),
              catch: (cause) =>
                new QuestionStoreError({
                  operation: 'createNextVersionWithAuditAndOutbox',
                  cause,
                }),
            });

            if (outcome.kind === 'not-found') {
              return yield* Effect.fail(new QuestionNotFoundError({ orgId, questionId }));
            }
            if (outcome.kind === 'curated') {
              return yield* Effect.fail(new CuratedQuestionImmutableError({ questionId }));
            }
            if (outcome.kind === 'conflict') {
              return yield* Effect.fail(new QuestionConflictError({ reason: outcome.reason }));
            }
            if (outcome.kind === 'invalid') {
              return yield* Effect.fail(new QuestionValidationError({ reason: outcome.reason }));
            }
            return outcome.detail;
          }),

        recordHumanReviewWithAuditAndOutbox: (orgId, questionId, versionNumber, input, actor) =>
          Effect.gen(function* () {
            const outcome = yield* Effect.tryPromise({
              try: () =>
                tenantScoped.run(orgId, async (tx) => {
                  const visible = await tx.question.findFirst({
                    where: { id: questionId },
                    select: { isCurated: true },
                  });
                  if (!visible) return { kind: 'not-found' as const };
                  if (visible.isCurated) return { kind: 'curated' as const };

                  // Same row lock as an edit, so nobody can approve text that was just replaced.
                  const locked = await tx.$queryRaw<
                    Array<{
                      status: string;
                      quality_level: string;
                      current_version_number: number;
                    }>
                  >`SELECT "status", "quality_level", "current_version_number"
                      FROM "questions"
                      WHERE "id" = ${questionId} AND "org_id" = ${orgId}
                      FOR UPDATE`;
                  const parent = locked[0];
                  if (!parent) return { kind: 'not-found' as const };
                  if (parent.status === 'RETIRED') {
                    return {
                      kind: 'conflict' as const,
                      reason: 'Retired questions cannot be reviewed',
                    };
                  }
                  if (parent.current_version_number !== versionNumber) {
                    return {
                      kind: 'conflict' as const,
                      reason: `Only the current version (${parent.current_version_number}) can be reviewed`,
                    };
                  }

                  const version = await tx.questionVersion.findFirstOrThrow({
                    where: { orgId, questionId, versionNumber },
                    select: { id: true, contentHash: true },
                  });
                  // The hash also catches an identical copy, such as a clone or an unchanged save.
                  const writtenByReviewer = await tx.questionVersion.findFirst({
                    where: {
                      orgId,
                      contentHash: version.contentHash,
                      createdByUserId: actor.userId,
                    },
                    select: { id: true },
                  });
                  if (writtenByReviewer) {
                    return {
                      kind: 'conflict' as const,
                      reason: 'You wrote this version, so someone else has to review it',
                    };
                  }

                  await tx.questionReview.create({
                    data: {
                      orgId,
                      questionVersionId: version.id,
                      isCurated: false,
                      reviewerType: 'HUMAN',
                      reviewerUserId: actor.userId,
                      verdict: input.verdict,
                      blindAnswerMatched: input.blindAnswerMatched ?? null,
                      notes: input.notes ?? null,
                    },
                  });
                  const qualityLevel = qualityAfterHumanReview(
                    parent.quality_level as QuestionQualityLevel,
                    input.verdict,
                  );
                  await tx.question.update({
                    where: { orgId_id: { orgId, id: questionId } },
                    data: { qualityLevel },
                  });

                  const metadata = {
                    versionNumber,
                    verdict: input.verdict,
                    qualityLevel,
                  };
                  await audit.recordInTx(tx, {
                    orgId,
                    actorUserId: actor.userId,
                    actorRole: actor.role,
                    action: 'question.reviewed',
                    resourceType: 'question',
                    resourceId: questionId,
                    metadata,
                  });
                  await outbox.enqueueInTx(tx, {
                    orgId,
                    eventType: 'question.reviewed',
                    aggregateType: 'question',
                    aggregateId: questionId,
                    payload: metadata,
                  });

                  const detail = await loadQuestionDetailInTx(tx, questionId);
                  if (!detail) throw new Error(`Question ${questionId} could not be reloaded`);
                  return { kind: 'ok' as const, detail };
                }),
              catch: (cause) =>
                new QuestionStoreError({
                  operation: 'recordHumanReviewWithAuditAndOutbox',
                  cause,
                }),
            });

            if (outcome.kind === 'not-found') {
              return yield* Effect.fail(new QuestionNotFoundError({ orgId, questionId }));
            }
            if (outcome.kind === 'curated') {
              return yield* Effect.fail(new CuratedQuestionImmutableError({ questionId }));
            }
            if (outcome.kind === 'conflict') {
              return yield* Effect.fail(new QuestionConflictError({ reason: outcome.reason }));
            }
            return outcome.detail;
          }),

        cloneToOrgWithAuditAndOutbox: (orgId, sourceQuestionId, actor) =>
          Effect.gen(function* () {
            const detail = yield* Effect.tryPromise({
              try: () =>
                tenantScoped.run(orgId, async (tx) => {
                  const source = await loadQuestionDetailInTx(tx, sourceQuestionId);
                  if (!source) return null;

                  const cloned = await tx.question.create({
                    data: {
                      orgId,
                      isCurated: false,
                      slug: null,
                      modality: source.modality,
                      domain: source.domain,
                      difficulty: source.difficulty,
                      status: 'DRAFT',
                      qualityLevel: source.qualityLevel,
                      tags: [...source.tags],
                      currentVersionNumber: 1,
                      maxExposures: source.maxExposures,
                      createdByUserId: actor.userId,
                    },
                  });

                  const srcVer = source.currentVersion;
                  const clonedVer = await tx.questionVersion.create({
                    data: {
                      orgId,
                      questionId: cloned.id,
                      isCurated: false,
                      versionNumber: 1,
                      title: srcVer.title,
                      promptMarkdown: srcVer.promptMarkdown,
                      maxPoints: srcVer.maxPoints,
                      estimatedSeconds: srcVer.estimatedSeconds,
                      spec: srcVer.spec as Prisma.InputJsonValue,
                      answerKey: srcVer.answerKey as Prisma.InputJsonValue,
                      contentHash: srcVer.contentHash,
                      sourceType: srcVer.source.type,
                      sourceReference: srcVer.source.reference,
                      licence: srcVer.source.licence,
                      // Cloning is not writing, so the author of the text stays the same.
                      createdByUserId: srcVer.createdByUserId,
                    },
                  });

                  await createRubricInTx(
                    tx,
                    orgId,
                    clonedVer.id,
                    srcVer.rubric
                      ? {
                          instructions: srcVer.rubric.instructions,
                          criteria: srcVer.rubric.criteria,
                        }
                      : null,
                  );

                  const metadata = {
                    sourceQuestionId,
                    sourceIsCurated: source.isCurated,
                    sourceVersionNumber: srcVer.versionNumber,
                    qualityLevel: source.qualityLevel,
                    modality: source.modality,
                  };

                  await audit.recordInTx(tx, {
                    orgId,
                    actorUserId: actor.userId,
                    actorRole: actor.role,
                    action: 'question.cloned',
                    resourceType: 'question',
                    resourceId: cloned.id,
                    metadata,
                  });

                  await outbox.enqueueInTx(tx, {
                    orgId,
                    eventType: 'question.cloned',
                    aggregateType: 'question',
                    aggregateId: cloned.id,
                    payload: metadata,
                  });

                  return loadQuestionDetailInTx(tx, cloned.id);
                }),
              catch: (cause) =>
                new QuestionStoreError({
                  operation: 'cloneToOrgWithAuditAndOutbox',
                  cause,
                }),
            });

            if (!detail) {
              return yield* Effect.fail(
                new QuestionNotFoundError({
                  orgId,
                  questionId: sourceQuestionId,
                }),
              );
            }
            return detail;
          }),

        transitionStatusWithAuditAndOutbox: (orgId, questionId, targetStatus, actor) =>
          Effect.gen(function* () {
            const outcome = yield* Effect.tryPromise({
              try: () =>
                tenantScoped.run(orgId, async (tx) => {
                  const visible = await tx.question.findFirst({
                    where: { id: questionId },
                    select: { id: true, isCurated: true },
                  });
                  if (!visible) return { kind: 'not-found' as const };
                  if (visible.isCurated) return { kind: 'curated' as const };

                  const locked = await tx.$queryRaw<
                    Array<{ id: string; status: string }>
                  >`SELECT "id", "status" FROM "questions" WHERE "id" = ${questionId} AND "org_id" = ${orgId} FOR UPDATE`;

                  const existing = locked[0];
                  if (!existing) return { kind: 'not-found' as const };
                  if (existing.status === 'RETIRED' && targetStatus === 'PUBLISHED') {
                    return {
                      kind: 'conflict' as const,
                      reason:
                        'Retired questions cannot be re-published; clone it to create a fresh item',
                    };
                  }

                  // Idempotent no-op if already in the target state (preserves original retiredAt
                  // and avoids duplicate audit/outbox events).
                  if (existing.status === targetStatus) {
                    const current = await loadQuestionDetailInTx(tx, questionId);
                    if (!current) throw new Error(`Question ${questionId} could not be reloaded`);
                    return { kind: 'ok' as const, detail: current };
                  }

                  await tx.question.update({
                    where: { orgId_id: { orgId, id: questionId } },
                    data: {
                      status: targetStatus,
                      ...(targetStatus === 'RETIRED' ? { retiredAt: new Date() } : {}),
                    },
                  });

                  const action =
                    targetStatus === 'PUBLISHED' ? 'question.published' : 'question.retired';
                  const metadata = {
                    previousStatus: existing.status,
                    status: targetStatus,
                  };

                  await audit.recordInTx(tx, {
                    orgId,
                    actorUserId: actor.userId,
                    actorRole: actor.role,
                    action,
                    resourceType: 'question',
                    resourceId: questionId,
                    metadata,
                  });

                  await outbox.enqueueInTx(tx, {
                    orgId,
                    eventType: action,
                    aggregateType: 'question',
                    aggregateId: questionId,
                    payload: metadata,
                  });

                  const detail = await loadQuestionDetailInTx(tx, questionId);
                  if (!detail) throw new Error(`Question ${questionId} could not be reloaded`);
                  return { kind: 'ok' as const, detail };
                }),
              catch: (cause) =>
                new QuestionStoreError({
                  operation: 'transitionStatusWithAuditAndOutbox',
                  cause,
                }),
            });

            if (outcome.kind === 'not-found') {
              return yield* Effect.fail(new QuestionNotFoundError({ orgId, questionId }));
            }
            if (outcome.kind === 'curated') {
              return yield* Effect.fail(new CuratedQuestionImmutableError({ questionId }));
            }
            if (outcome.kind === 'conflict') {
              return yield* Effect.fail(new QuestionConflictError({ reason: outcome.reason }));
            }
            return outcome.detail;
          }),
      }),
    );
  }

  create(
    orgId: string,
    input: CreateQuestionCommand,
    actor: QuestionActor,
  ): Promise<QuestionDetailView> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      createQuestion(orgId, input, actor).pipe(Effect.provide(this.repoLayer)),
      mapQuestionError,
    );
  }

  list(orgId: string, filter: ListQuestionsFilter): Promise<QuestionPage> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      listQuestions(orgId, filter).pipe(Effect.provide(this.repoLayer)),
      mapQuestionError,
    );
  }

  getDetail(orgId: string, questionId: string): Promise<QuestionDetailView> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      getQuestionDetail(orgId, questionId).pipe(Effect.provide(this.repoLayer)),
      mapQuestionError,
    );
  }

  getVersion(
    orgId: string,
    questionId: string,
    versionNumber: number,
  ): Promise<QuestionVersionView> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      getQuestionVersion(orgId, questionId, versionNumber).pipe(Effect.provide(this.repoLayer)),
      mapQuestionError,
    );
  }

  createNextVersion(
    orgId: string,
    questionId: string,
    input: CreateVersionCommand,
    actor: QuestionActor,
  ): Promise<QuestionDetailView> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      createNextQuestionVersion(orgId, questionId, input, actor).pipe(
        Effect.provide(this.repoLayer),
      ),
      mapQuestionError,
    );
  }

  review(
    orgId: string,
    questionId: string,
    versionNumber: number,
    input: ReviewQuestionCommand,
    actor: QuestionActor,
  ): Promise<QuestionDetailView> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      reviewQuestionVersion(orgId, questionId, versionNumber, input, actor).pipe(
        Effect.provide(this.repoLayer),
      ),
      mapQuestionError,
    );
  }

  cloneToOrg(
    orgId: string,
    sourceQuestionId: string,
    actor: QuestionActor,
  ): Promise<QuestionDetailView> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      cloneQuestionToOrg(orgId, sourceQuestionId, actor).pipe(Effect.provide(this.repoLayer)),
      mapQuestionError,
    );
  }

  publish(orgId: string, questionId: string, actor: QuestionActor): Promise<QuestionDetailView> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      transitionQuestionStatus(orgId, questionId, 'PUBLISHED', actor).pipe(
        Effect.provide(this.repoLayer),
      ),
      mapQuestionError,
    );
  }

  retire(orgId: string, questionId: string, actor: QuestionActor): Promise<QuestionDetailView> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      transitionQuestionStatus(orgId, questionId, 'RETIRED', actor).pipe(
        Effect.provide(this.repoLayer),
      ),
      mapQuestionError,
    );
  }

  previewNumeric(
    orgId: string,
    questionId: string,
    seed: string,
  ): Promise<RenderedNumericInstance> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      previewNumericQuestion(orgId, questionId, seed).pipe(Effect.provide(this.repoLayer)),
      mapQuestionError,
    );
  }

  /**
   * Counts one exposure for every org-owned question in an attempt and retires those that reach
   * maxExposures. Call it once per attempt from the worker that handles the attempt-started event,
   * never from the attempt-start request: a cohort shares the same questions, so candidates would
   * queue behind each other's row locks. ORDER BY gives all callers the same lock order, which is
   * what prevents deadlocks when attempts drew the same questions in a different order. The
   * retirement decision is made inside the locking SELECT because only that sees the count left by
   * the attempt we waited for; reading the table again would see the count from before the wait.
   */
  async recordExposuresInTx(
    tx: Prisma.TransactionClient,
    orgId: string,
    questionIds: readonly string[],
  ): Promise<QuestionExposure[]> {
    if (questionIds.length === 0) return [];

    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        exposure_count: number;
        max_exposures: number | null;
        auto_retired: boolean;
      }>
    >`WITH locked AS (
          SELECT "id",
                 "exposure_count" + 1 AS next_count,
                 ("status" <> 'RETIRED' AND "exposure_count" + 1 >= "max_exposures") IS TRUE
                   AS auto_retired
          FROM "questions"
          WHERE "org_id" = ${orgId} AND "is_curated" = false AND "id" = ANY(${[...questionIds]})
          ORDER BY "id"
          FOR UPDATE
        )
        UPDATE "questions" q
        SET "exposure_count" = l.next_count,
            "status" = CASE WHEN l.auto_retired THEN 'RETIRED' ELSE q."status" END,
            "retired_at" = CASE WHEN l.auto_retired THEN timezone('utc', now()) ELSE q."retired_at" END,
            "updated_at" = timezone('utc', now())
        FROM locked l
        WHERE q."id" = l."id"
        RETURNING q."id", q."exposure_count", q."max_exposures", l.auto_retired`;

    for (const row of rows) {
      if (!row.auto_retired) continue;
      const metadata = {
        exposureCount: row.exposure_count,
        maxExposures: row.max_exposures,
        reason: 'exposure_cap_reached',
      };
      await this.audit.recordInTx(tx, {
        orgId,
        actorUserId: null,
        actorRole: 'system',
        action: 'question.auto_retired',
        resourceType: 'question',
        resourceId: row.id,
        metadata,
      });
      await this.outbox.enqueueInTx(tx, {
        orgId,
        eventType: 'question.auto_retired',
        aggregateType: 'question',
        aggregateId: row.id,
        payload: metadata,
      });
    }

    return rows.map((row) => ({
      questionId: row.id,
      exposureCount: row.exposure_count,
      autoRetired: row.auto_retired,
    }));
  }
}
