import { Effect } from 'effect';
import {
  type NumericParamQuestionSpec,
  type RenderedNumericInstance,
  renderNumericInstance,
  validateNumericParamSpec,
} from './numeric-param.engine';
import {
  type CreateQuestionCommand,
  type CreateVersionCommand,
  CuratedQuestionImmutableError,
  computeQuestionContentHash,
  type ListQuestionsFilter,
  type QuestionActor,
  QuestionConflictError,
  type QuestionDetailView,
  type QuestionModality,
  type QuestionNotFoundError,
  type QuestionPage,
  type QuestionSourceInput,
  type QuestionStoreError,
  QuestionsRepository,
  QuestionValidationError,
  type QuestionVersionNotFoundError,
  type QuestionVersionView,
  type ReviewQuestionCommand,
  RUBRIC_REQUIRED_MODALITIES,
  type RubricInput,
} from './questions.domain';

interface AlgorithmicSpec {
  readonly allowedLanguages: readonly string[];
  readonly starterCodeByLang: Record<string, string>;
  readonly signature: { readonly params: readonly unknown[] };
  readonly sampleTestCases: ReadonlyArray<{
    readonly args: readonly unknown[];
  }>;
}

export function validateQuestionBusinessRules(input: {
  readonly modality: QuestionModality;
  readonly promptMarkdown: string;
  readonly maxPoints: number;
  readonly spec: Record<string, unknown>;
  readonly answerKey: Record<string, unknown>;
  readonly rubric?: RubricInput | null;
  readonly source?: QuestionSourceInput;
}): Effect.Effect<void, QuestionValidationError> {
  return Effect.try({
    try: () => {
      const source = input.source;
      if (source?.type === 'LICENSED' || source?.type === 'OPEN_LICENCE') {
        if (!source.licence || !source.reference) {
          throw new Error(
            `Source ${source.type} requires both source.licence and source.reference`,
          );
        }
      }

      if (input.modality === 'MCQ_SINGLE') {
        const options = (input.spec.options as Array<{ id: string }> | undefined) ?? [];
        const ids = new Set(options.map((o) => o.id));
        if (ids.size !== options.length) {
          throw new Error('MCQ_SINGLE option IDs must be unique');
        }
        const correctId = input.answerKey.correctOptionId as string | undefined;
        if (!correctId || !ids.has(correctId)) {
          throw new Error('MCQ_SINGLE answerKey.correctOptionId must match one of spec.options');
        }
      }

      if (input.modality === 'MCQ_MULTI') {
        const options = (input.spec.options as Array<{ id: string }> | undefined) ?? [];
        const ids = new Set(options.map((o) => o.id));
        if (ids.size !== options.length) {
          throw new Error('MCQ_MULTI option IDs must be unique');
        }
        const correctIds = (input.answerKey.correctOptionIds as string[] | undefined) ?? [];
        const uniqueCorrect = new Set(correctIds);
        if (uniqueCorrect.size !== correctIds.length || correctIds.length === 0) {
          throw new Error('MCQ_MULTI answerKey.correctOptionIds must be non-empty and unique');
        }
        for (const id of correctIds) {
          if (!ids.has(id)) {
            throw new Error(`MCQ_MULTI correctOptionId "${id}" does not exist in spec.options`);
          }
        }
      }

      if (input.modality === 'NUMERIC_PARAM') {
        validateNumericParamSpec(
          input.promptMarkdown,
          input.spec as unknown as NumericParamQuestionSpec,
          input.answerKey.formula as string,
        );
      }

      if (input.modality === 'CODING_ALGORITHMIC') {
        const spec = input.spec as unknown as AlgorithmicSpec;
        for (const language of spec.allowedLanguages) {
          if (!Object.hasOwn(spec.starterCodeByLang, language)) {
            throw new Error(`CODING_ALGORITHMIC language "${language}" has no starter code`);
          }
        }
        const hidden = input.answerKey.hiddenTestCases as AlgorithmicSpec['sampleTestCases'];
        for (const testCase of [...spec.sampleTestCases, ...hidden]) {
          if (testCase.args.length !== spec.signature.params.length) {
            throw new Error(
              `Test case ${JSON.stringify(testCase.args)} must pass exactly ${spec.signature.params.length} argument(s)`,
            );
          }
        }
      }

      if (RUBRIC_REQUIRED_MODALITIES.has(input.modality)) {
        if (!input.rubric || input.rubric.criteria.length === 0) {
          throw new Error(
            `Modality ${input.modality} requires a rubric with at least one scoring criterion`,
          );
        }
      }

      if (input.rubric) {
        const sortOrders = new Set(input.rubric.criteria.map((c) => c.sortOrder));
        if (sortOrders.size !== input.rubric.criteria.length) {
          throw new Error('Rubric criteria sortOrder values must be unique');
        }
        const totalPoints = input.rubric.criteria.reduce((sum, c) => sum + c.maxPoints, 0);
        if (totalPoints !== input.maxPoints) {
          throw new Error(
            `Sum of rubric criteria maxPoints (${totalPoints}) must equal question maxPoints (${input.maxPoints})`,
          );
        }
        for (const c of input.rubric.criteria) {
          for (const level of c.scoringLevels) {
            if (level.points > c.maxPoints) {
              throw new Error(
                `Rubric criterion "${c.title}" level "${level.label}" points (${level.points}) cannot exceed criterion maxPoints (${c.maxPoints})`,
              );
            }
          }
        }
      }
    },
    catch: (cause) =>
      new QuestionValidationError({
        reason: cause instanceof Error ? cause.message : String(cause),
      }),
  });
}

export function createQuestion(
  orgId: string,
  input: CreateQuestionCommand,
  actor: QuestionActor,
): Effect.Effect<
  QuestionDetailView,
  QuestionValidationError | QuestionConflictError | QuestionStoreError,
  QuestionsRepository
> {
  return Effect.gen(function* () {
    yield* validateQuestionBusinessRules(input);
    const contentHash = computeQuestionContentHash(input);
    const repo = yield* QuestionsRepository;
    return yield* repo.createWithAuditAndOutbox(orgId, input, contentHash, actor);
  });
}

export function listQuestions(
  orgId: string,
  filter: ListQuestionsFilter,
): Effect.Effect<QuestionPage, QuestionStoreError, QuestionsRepository> {
  return Effect.gen(function* () {
    const repo = yield* QuestionsRepository;
    return yield* repo.list(orgId, filter);
  });
}

export function getQuestionDetail(
  orgId: string,
  questionId: string,
): Effect.Effect<
  QuestionDetailView,
  QuestionNotFoundError | QuestionStoreError,
  QuestionsRepository
> {
  return Effect.gen(function* () {
    const repo = yield* QuestionsRepository;
    return yield* repo.getDetail(orgId, questionId);
  });
}

export function getQuestionVersion(
  orgId: string,
  questionId: string,
  versionNumber: number,
): Effect.Effect<
  QuestionVersionView,
  QuestionNotFoundError | QuestionVersionNotFoundError | QuestionStoreError,
  QuestionsRepository
> {
  return Effect.gen(function* () {
    const repo = yield* QuestionsRepository;
    return yield* repo.getVersion(orgId, questionId, versionNumber);
  });
}

export function createNextQuestionVersion(
  orgId: string,
  questionId: string,
  input: CreateVersionCommand,
  actor: QuestionActor,
): Effect.Effect<
  QuestionDetailView,
  | QuestionNotFoundError
  | CuratedQuestionImmutableError
  | QuestionConflictError
  | QuestionValidationError
  | QuestionStoreError,
  QuestionsRepository
> {
  return Effect.gen(function* () {
    const repo = yield* QuestionsRepository;
    const existing = yield* repo.getDetail(orgId, questionId);
    if (existing.isCurated) {
      return yield* Effect.fail(new CuratedQuestionImmutableError({ questionId }));
    }
    if (existing.status === 'RETIRED') {
      return yield* Effect.fail(
        new QuestionConflictError({
          reason: 'Retired questions cannot be edited; clone it to create a fresh editable item',
        }),
      );
    }
    return yield* repo.createNextVersionWithAuditAndOutbox(orgId, questionId, input, actor);
  });
}

export function reviewQuestionVersion(
  orgId: string,
  questionId: string,
  versionNumber: number,
  input: ReviewQuestionCommand,
  actor: QuestionActor,
): Effect.Effect<
  QuestionDetailView,
  | QuestionNotFoundError
  | CuratedQuestionImmutableError
  | QuestionConflictError
  | QuestionValidationError
  | QuestionStoreError,
  QuestionsRepository
> {
  return Effect.gen(function* () {
    if (input.verdict !== 'APPROVE' && !input.notes) {
      return yield* Effect.fail(
        new QuestionValidationError({
          reason: `A ${input.verdict} review must explain why in notes`,
        }),
      );
    }
    if (input.verdict === 'APPROVE' && input.blindAnswerMatched === false) {
      return yield* Effect.fail(
        new QuestionValidationError({
          reason:
            'A question cannot be approved while your own answer disagrees with its answer key',
        }),
      );
    }
    const repo = yield* QuestionsRepository;
    return yield* repo.recordHumanReviewWithAuditAndOutbox(
      orgId,
      questionId,
      versionNumber,
      input,
      actor,
    );
  });
}

export function cloneQuestionToOrg(
  orgId: string,
  sourceQuestionId: string,
  actor: QuestionActor,
): Effect.Effect<
  QuestionDetailView,
  QuestionNotFoundError | QuestionStoreError,
  QuestionsRepository
> {
  return Effect.gen(function* () {
    const repo = yield* QuestionsRepository;
    return yield* repo.cloneToOrgWithAuditAndOutbox(orgId, sourceQuestionId, actor);
  });
}

export function transitionQuestionStatus(
  orgId: string,
  questionId: string,
  targetStatus: 'PUBLISHED' | 'RETIRED',
  actor: QuestionActor,
): Effect.Effect<
  QuestionDetailView,
  | QuestionNotFoundError
  | CuratedQuestionImmutableError
  | QuestionConflictError
  | QuestionStoreError,
  QuestionsRepository
> {
  return Effect.gen(function* () {
    const repo = yield* QuestionsRepository;
    return yield* repo.transitionStatusWithAuditAndOutbox(orgId, questionId, targetStatus, actor);
  });
}

export function previewNumericQuestion(
  orgId: string,
  questionId: string,
  seed: string,
): Effect.Effect<
  RenderedNumericInstance,
  QuestionNotFoundError | QuestionValidationError | QuestionStoreError,
  QuestionsRepository
> {
  return Effect.gen(function* () {
    const repo = yield* QuestionsRepository;
    const detail = yield* repo.getDetail(orgId, questionId);
    if (detail.modality !== 'NUMERIC_PARAM') {
      return yield* Effect.fail(
        new QuestionValidationError({
          reason: `Preview is only supported for NUMERIC_PARAM questions (got ${detail.modality})`,
        }),
      );
    }
    return yield* Effect.try({
      try: () =>
        renderNumericInstance(
          detail.currentVersion.promptMarkdown,
          detail.currentVersion.spec as unknown as NumericParamQuestionSpec,
          detail.currentVersion.answerKey.formula as string,
          seed,
        ),
      catch: (cause) =>
        new QuestionValidationError({
          reason: cause instanceof Error ? cause.message : String(cause),
        }),
    });
  });
}
