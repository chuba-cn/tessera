import { createHash } from 'node:crypto';
import { Context, type Effect, Schema } from 'effect';

export const CURATED_ORG_ID = '__tessera_curated__' as const;

export const QUESTION_MODALITIES = [
  'MCQ_SINGLE',
  'MCQ_MULTI',
  'NUMERIC_PARAM',
  'SHORT_TEXT',
  'CASE_STUDY',
  'CODING_ALGORITHMIC',
  'CODING_PROJECT',
  'SQL_LIVE',
  'SYSTEM_DESIGN',
  'ASYNC_VIDEO',
] as const;
export type QuestionModality = (typeof QUESTION_MODALITIES)[number];

export const RUBRIC_REQUIRED_MODALITIES: ReadonlySet<QuestionModality> = new Set([
  'SHORT_TEXT',
  'CASE_STUDY',
  'SYSTEM_DESIGN',
  'ASYNC_VIDEO',
]);

export const QUESTION_DOMAINS = [
  'SOFTWARE_ENGINEERING',
  'DATA_SQL',
  'SYSTEM_DESIGN',
  'PRODUCT',
  'FINANCE_BANKING',
  'GENERAL_APTITUDE',
] as const;
export type QuestionDomain = (typeof QUESTION_DOMAINS)[number];

export const QUESTION_DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD', 'EXPERT'] as const;
export type QuestionDifficulty = (typeof QUESTION_DIFFICULTIES)[number];

export const QUESTION_STATUSES = ['DRAFT', 'PUBLISHED', 'RETIRED'] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export const QUESTION_SOURCE_TYPES = [
  'ORIGINAL',
  'AI_GENERATED',
  'AI_ASSISTED',
  'CLIENT_UPLOAD',
  'LICENSED',
  'OPEN_LICENCE',
] as const;
export type QuestionSourceType = (typeof QUESTION_SOURCE_TYPES)[number];

export const QUESTION_QUALITY_LEVELS = [
  'UNREVIEWED',
  'AI_CHECKED',
  'REVIEWED',
  'PILOTED',
  'CALIBRATED',
] as const;
export type QuestionQualityLevel = (typeof QUESTION_QUALITY_LEVELS)[number];

/** Levels earned from real candidate results, so neither an approval nor the seeder sets them. */
export const MEASURED_QUALITY_LEVELS: ReadonlySet<string> = new Set<QuestionQualityLevel>([
  'PILOTED',
  'CALIBRATED',
]);

export const QUESTION_REVIEWER_TYPES = ['AUTOMATED_CHECK', 'AI_MODEL', 'HUMAN'] as const;
export type QuestionReviewerType = (typeof QUESTION_REVIEWER_TYPES)[number];

export const QUESTION_REVIEW_VERDICTS = ['APPROVE', 'REQUEST_CHANGES', 'REJECT'] as const;
export type QuestionReviewVerdict = (typeof QUESTION_REVIEW_VERDICTS)[number];

export interface QuestionSourceInput {
  readonly type: QuestionSourceType;
  readonly reference?: string | null;
  readonly licence?: string | null;
}

export interface QuestionSource {
  readonly type: QuestionSourceType;
  readonly reference: string | null;
  readonly licence: string | null;
}

export function normalizeQuestionSource(input?: QuestionSourceInput): QuestionSource {
  return {
    type: input?.type ?? 'ORIGINAL',
    reference: input?.reference ?? null,
    licence: input?.licence ?? null,
  };
}

export function sourceForNextVersion(
  previous: QuestionSource,
  override?: QuestionSourceInput,
): QuestionSource {
  if (override) return normalizeQuestionSource(override);
  return previous?.type === 'AI_GENERATED' ? { ...previous, type: 'AI_ASSISTED' } : previous;
}

export function qualityAfterHumanReview(
  current: QuestionQualityLevel,
  verdict: QuestionReviewVerdict,
): QuestionQualityLevel {
  if (verdict !== 'APPROVE') return 'UNREVIEWED';
  return MEASURED_QUALITY_LEVELS.has(current) ? current : 'REVIEWED';
}

export interface QuestionActor {
  readonly userId: string;
  readonly role: string;
}

export interface RubricScoringLevel {
  readonly label: string;
  readonly points: number;
  readonly anchorDescription: string;
}

export interface RubricCriterionInput {
  readonly sortOrder: number;
  readonly title: string;
  readonly description: string;
  readonly maxPoints: number;
  readonly scoringLevels: readonly RubricScoringLevel[];
}

export interface RubricInput {
  readonly instructions?: string | null;
  readonly criteria: readonly RubricCriterionInput[];
}

export interface RubricView {
  readonly id: string;
  readonly instructions: string | null;
  readonly criteria: readonly (RubricCriterionInput & {
    readonly id: string;
  })[];
}

export interface QuestionReviewView {
  readonly id: string;
  readonly reviewerType: QuestionReviewerType;
  readonly reviewerUserId: string | null;
  readonly modelName: string | null;
  readonly promptVersion: string | null;
  readonly verdict: QuestionReviewVerdict;
  readonly blindAnswerMatched: boolean | null;
  readonly notes: string | null;
  readonly createdAt: Date;
}

export interface QuestionVersionView {
  readonly id: string;
  readonly questionId: string;
  readonly versionNumber: number;
  readonly title: string;
  readonly promptMarkdown: string;
  readonly maxPoints: number;
  readonly estimatedSeconds: number;
  readonly spec: Record<string, unknown>;
  readonly answerKey: Record<string, unknown>;
  readonly contentHash: string;
  readonly source: QuestionSource;
  readonly createdByUserId: string | null;
  readonly createdAt: Date;
  readonly rubric: RubricView | null;
  readonly reviews: readonly QuestionReviewView[];
}

export interface QuestionSummaryView {
  readonly id: string;
  readonly orgId: string;
  readonly isCurated: boolean;
  readonly slug: string | null;
  readonly externalId: string | null;
  readonly modality: QuestionModality;
  readonly domain: QuestionDomain;
  readonly difficulty: QuestionDifficulty;
  readonly status: QuestionStatus;
  readonly qualityLevel: QuestionQualityLevel;
  readonly tags: readonly string[];
  readonly currentVersionNumber: number;
  readonly exposureCount: number;
  readonly maxExposures: number | null;
  readonly retiredAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly latestTitle: string;
  readonly latestMaxPoints: number;
}

export interface QuestionDetailView
  extends Omit<QuestionSummaryView, 'latestTitle' | 'latestMaxPoints'> {
  readonly currentVersion: QuestionVersionView;
  readonly versionNumbers: readonly number[];
}

export interface QuestionPage {
  readonly items: readonly QuestionSummaryView[];
  readonly nextCursor: string | null;
}

export interface CreateQuestionCommand {
  readonly slug?: string | null;
  readonly externalId?: string | null;
  readonly source?: QuestionSourceInput;
  readonly modality: QuestionModality;
  readonly domain: QuestionDomain;
  readonly difficulty: QuestionDifficulty;
  readonly status: 'DRAFT' | 'PUBLISHED';
  readonly tags: readonly string[];
  readonly maxExposures?: number | null;
  readonly title: string;
  readonly promptMarkdown: string;
  readonly maxPoints: number;
  readonly estimatedSeconds: number;
  readonly spec: Record<string, unknown>;
  readonly answerKey: Record<string, unknown>;
  readonly rubric?: RubricInput | null;
}

export interface CreateVersionCommand {
  readonly source?: QuestionSourceInput;
  readonly domain?: QuestionDomain;
  readonly difficulty?: QuestionDifficulty;
  readonly tags?: readonly string[];
  readonly maxExposures?: number | null;
  readonly title: string;
  readonly promptMarkdown: string;
  readonly maxPoints: number;
  readonly estimatedSeconds: number;
  readonly spec: Record<string, unknown>;
  readonly answerKey: Record<string, unknown>;
  readonly rubric?: RubricInput | null;
}

export interface ReviewQuestionCommand {
  readonly verdict: QuestionReviewVerdict;
  readonly blindAnswerMatched?: boolean | null;
  readonly notes?: string | null;
}

export interface ListQuestionsFilter {
  readonly includeCurated: boolean;
  readonly modality?: QuestionModality;
  readonly domain?: QuestionDomain;
  readonly difficulty?: QuestionDifficulty;
  readonly status?: QuestionStatus;
  readonly tag?: string;
  readonly cursor?: string;
  readonly limit: number;
}

/**
 * Deterministic SHA-256 fingerprint of a version's 8 immutable content fields (excluding parent
 * metadata like tags/difficulty/slug, and where the question came from) with recursively sorted
 * object keys.
 */
export function computeQuestionContentHash(input: {
  readonly modality: QuestionModality;
  readonly title: string;
  readonly promptMarkdown: string;
  readonly maxPoints: number;
  readonly estimatedSeconds: number;
  readonly spec: Record<string, unknown>;
  readonly answerKey: Record<string, unknown>;
  readonly rubric?: RubricInput | null;
}): string {
  const versionPayload = {
    modality: input.modality,
    title: input.title,
    promptMarkdown: input.promptMarkdown,
    maxPoints: input.maxPoints,
    estimatedSeconds: input.estimatedSeconds,
    spec: input.spec,
    answerKey: input.answerKey,
    rubric: input.rubric
      ? {
          instructions: input.rubric.instructions ?? null,
          criteria: input.rubric.criteria,
        }
      : null,
  };

  const canonical = JSON.stringify(versionPayload, (_key, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(value as Record<string, unknown>).sort()) {
        sorted[k] = (value as Record<string, unknown>)[k];
      }
      return sorted;
    }
    return value;
  });
  return createHash('sha256').update(canonical, 'utf-8').digest('hex');
}

export class QuestionNotFoundError extends Schema.TaggedError<QuestionNotFoundError>()(
  'QuestionNotFoundError',
  {
    orgId: Schema.NonEmptyString,
    questionId: Schema.NonEmptyString,
  },
) {}

export class QuestionVersionNotFoundError extends Schema.TaggedError<QuestionVersionNotFoundError>()(
  'QuestionVersionNotFoundError',
  {
    questionId: Schema.NonEmptyString,
    versionNumber: Schema.Number,
  },
) {}

export class CuratedQuestionImmutableError extends Schema.TaggedError<CuratedQuestionImmutableError>()(
  'CuratedQuestionImmutableError',
  {
    questionId: Schema.NonEmptyString,
  },
) {}

export class QuestionValidationError extends Schema.TaggedError<QuestionValidationError>()(
  'QuestionValidationError',
  {
    reason: Schema.NonEmptyString,
  },
) {}

export class QuestionConflictError extends Schema.TaggedError<QuestionConflictError>()(
  'QuestionConflictError',
  {
    reason: Schema.NonEmptyString,
  },
) {}

export class QuestionStoreError extends Schema.TaggedError<QuestionStoreError>()(
  'QuestionStoreError',
  {
    operation: Schema.NonEmptyString,
    cause: Schema.Unknown,
  },
) {}

export type QuestionError =
  | QuestionNotFoundError
  | QuestionVersionNotFoundError
  | CuratedQuestionImmutableError
  | QuestionValidationError
  | QuestionConflictError
  | QuestionStoreError;

export class QuestionsRepository extends Context.Service<
  QuestionsRepository,
  {
    readonly createWithAuditAndOutbox: (
      orgId: string,
      input: CreateQuestionCommand,
      contentHash: string,
      actor: QuestionActor,
    ) => Effect.Effect<QuestionDetailView, QuestionConflictError | QuestionStoreError>;

    readonly list: (
      orgId: string,
      filter: ListQuestionsFilter,
    ) => Effect.Effect<QuestionPage, QuestionStoreError>;

    readonly getDetail: (
      orgId: string,
      questionId: string,
    ) => Effect.Effect<QuestionDetailView, QuestionNotFoundError | QuestionStoreError>;

    readonly getVersion: (
      orgId: string,
      questionId: string,
      versionNumber: number,
    ) => Effect.Effect<
      QuestionVersionView,
      QuestionNotFoundError | QuestionVersionNotFoundError | QuestionStoreError
    >;

    readonly createNextVersionWithAuditAndOutbox: (
      orgId: string,
      questionId: string,
      input: CreateVersionCommand,
      actor: QuestionActor,
    ) => Effect.Effect<
      QuestionDetailView,
      | QuestionNotFoundError
      | CuratedQuestionImmutableError
      | QuestionConflictError
      | QuestionValidationError
      | QuestionStoreError
    >;

    readonly recordHumanReviewWithAuditAndOutbox: (
      orgId: string,
      questionId: string,
      versionNumber: number,
      input: ReviewQuestionCommand,
      actor: QuestionActor,
    ) => Effect.Effect<
      QuestionDetailView,
      | QuestionNotFoundError
      | CuratedQuestionImmutableError
      | QuestionConflictError
      | QuestionStoreError
    >;

    readonly cloneToOrgWithAuditAndOutbox: (
      orgId: string,
      sourceQuestionId: string,
      actor: QuestionActor,
    ) => Effect.Effect<QuestionDetailView, QuestionNotFoundError | QuestionStoreError>;

    readonly transitionStatusWithAuditAndOutbox: (
      orgId: string,
      questionId: string,
      targetStatus: 'PUBLISHED' | 'RETIRED',
      actor: QuestionActor,
    ) => Effect.Effect<
      QuestionDetailView,
      | QuestionNotFoundError
      | CuratedQuestionImmutableError
      | QuestionConflictError
      | QuestionStoreError
    >;
  }
>()('questions/QuestionsRepository') {}
