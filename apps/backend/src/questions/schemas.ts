import * as v from 'valibot';
import {
  QUESTION_DIFFICULTIES,
  QUESTION_DOMAINS,
  QUESTION_MODALITIES,
  QUESTION_QUALITY_LEVELS,
  QUESTION_REVIEW_VERDICTS,
  QUESTION_REVIEWER_TYPES,
  QUESTION_SOURCE_TYPES,
  QUESTION_STATUSES,
} from './questions.domain';

const NonEmptyTrimmed = (field: string, max: number) =>
  v.pipe(
    v.string(`${field} must be a string`),
    v.trim(),
    v.minLength(1, `${field} must not be empty`),
    v.maxLength(max, `${field} must be at most ${max} characters`),
  );

const PositiveInt = (field: string, max: number) =>
  v.pipe(
    v.number(`${field} must be a number`),
    v.integer(`${field} must be an integer`),
    v.minValue(1, `${field} must be at least 1`),
    v.maxValue(max, `${field} must be at most ${max}`),
  );

export const OrgIdParamSchema = NonEmptyTrimmed('orgId', 128);
export const QuestionIdParamSchema = v.pipe(
  v.string('questionId must be a string'),
  v.uuid('questionId must be a valid UUID'),
);
export const VersionNumberParamSchema = v.pipe(
  v.string('versionNumber must be a string'),
  v.regex(/^[1-9]\d*$/, 'versionNumber must be a positive integer'),
  v.transform(Number),
  v.maxValue(2_147_483_647, 'versionNumber is too large'),
);

const McqOptionSchema = v.object({
  id: NonEmptyTrimmed('option.id', 64),
  labelMarkdown: NonEmptyTrimmed('option.labelMarkdown', 4000),
});

const NumericParamDefSchema = v.variant('type', [
  v.object({
    type: v.literal('integer'),
    min: v.pipe(v.number(), v.integer()),
    max: v.pipe(v.number(), v.integer()),
    step: v.optional(PositiveInt('step', 1_000_000)),
  }),
  v.object({
    type: v.literal('decimal'),
    min: v.number(),
    max: v.number(),
    decimals: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6)),
  }),
  v.object({
    type: v.literal('choice'),
    values: v.pipe(v.array(v.number()), v.minLength(1), v.maxLength(100)),
  }),
]);

const FUNCTION_VALUE_TYPES = ['int', 'float', 'string', 'bool'] as const;
const FunctionTypeSchema = v.pipe(
  v.string(),
  v.regex(
    new RegExp(`^(?:${FUNCTION_VALUE_TYPES.join('|')})(?:\\[\\]){0,2}$`),
    'type must be int, float, string or bool, optionally followed by [] or [][]',
  ),
);
const CodeIdentifierSchema = v.pipe(v.string(), v.regex(/^[a-z][A-Za-z0-9]{0,63}$/));
const FunctionSignatureSchema = v.object({
  functionName: CodeIdentifierSchema,
  params: v.pipe(
    v.array(v.object({ name: CodeIdentifierSchema, type: FunctionTypeSchema })),
    v.minLength(1),
    v.maxLength(10),
  ),
  returnType: FunctionTypeSchema,
});

const JsonScalarSchema = v.union([v.number(), v.string(), v.boolean()]);
const JsonValueSchema = v.union([
  JsonScalarSchema,
  v.array(JsonScalarSchema),
  v.array(v.array(JsonScalarSchema)),
]);

export const RubricScoringLevelSchema = v.object({
  label: NonEmptyTrimmed('label', 64),
  points: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(1000)),
  anchorDescription: NonEmptyTrimmed('anchorDescription', 1000),
});

export const RubricCriterionSchema = v.object({
  sortOrder: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100)),
  title: NonEmptyTrimmed('title', 160),
  description: NonEmptyTrimmed('description', 2000),
  maxPoints: PositiveInt('criterion.maxPoints', 1000),
  scoringLevels: v.pipe(v.array(RubricScoringLevelSchema), v.minLength(1), v.maxLength(10)),
});

export const RubricInputSchema = v.object({
  instructions: v.optional(v.nullable(NonEmptyTrimmed('instructions', 4000))),
  criteria: v.pipe(v.array(RubricCriterionSchema), v.minLength(1), v.maxLength(25)),
});

export const QuestionSourceSchema = v.object({
  type: v.picklist(QUESTION_SOURCE_TYPES),
  reference: v.optional(v.nullable(NonEmptyTrimmed('source.reference', 500))),
  licence: v.optional(v.nullable(NonEmptyTrimmed('source.licence', 64))),
});

const BaseQuestionFields = {
  slug: v.optional(
    v.nullable(
      v.pipe(
        v.string(),
        v.trim(),
        v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be lowercase kebab-case'),
        v.maxLength(120),
      ),
    ),
  ),
  externalId: v.optional(v.nullable(NonEmptyTrimmed('externalId', 120))),
  source: v.optional(QuestionSourceSchema, { type: 'ORIGINAL' }),
  domain: v.optional(v.picklist(QUESTION_DOMAINS), 'SOFTWARE_ENGINEERING'),
  difficulty: v.optional(v.picklist(QUESTION_DIFFICULTIES), 'MEDIUM'),
  status: v.optional(v.picklist(['DRAFT', 'PUBLISHED'] as const), 'DRAFT'),
  tags: v.optional(
    v.pipe(
      v.array(
        v.pipe(
          v.string(),
          v.trim(),
          v.minLength(1),
          v.maxLength(40),
          v.transform((s) => s.toLowerCase()),
        ),
      ),
      v.maxLength(20),
    ),
    [],
  ),
  maxExposures: v.optional(v.nullable(PositiveInt('maxExposures', 1_000_000))),
  title: NonEmptyTrimmed('title', 200),
  promptMarkdown: NonEmptyTrimmed('promptMarkdown', 20_000),
  maxPoints: v.optional(PositiveInt('maxPoints', 1000), 10),
  estimatedSeconds: v.optional(PositiveInt('estimatedSeconds', 14_400), 300),
  rubric: v.optional(v.nullable(RubricInputSchema)),
};

export const CreateQuestionSchema = v.variant('modality', [
  v.object({
    ...BaseQuestionFields,
    modality: v.literal('MCQ_SINGLE'),
    spec: v.object({
      options: v.pipe(v.array(McqOptionSchema), v.minLength(2), v.maxLength(10)),
      shuffleOptions: v.optional(v.boolean(), true),
    }),
    answerKey: v.object({
      correctOptionId: NonEmptyTrimmed('correctOptionId', 64),
      explanationMarkdown: v.optional(NonEmptyTrimmed('explanationMarkdown', 4000)),
    }),
  }),
  v.object({
    ...BaseQuestionFields,
    modality: v.literal('MCQ_MULTI'),
    spec: v.object({
      options: v.pipe(v.array(McqOptionSchema), v.minLength(2), v.maxLength(10)),
      shuffleOptions: v.optional(v.boolean(), true),
      scoringMode: v.optional(
        v.picklist(['ALL_OR_NOTHING', 'PARTIAL_CREDIT'] as const),
        'ALL_OR_NOTHING',
      ),
    }),
    answerKey: v.object({
      correctOptionIds: v.pipe(
        v.array(NonEmptyTrimmed('optionId', 64)),
        v.minLength(1),
        v.maxLength(10),
      ),
      explanationMarkdown: v.optional(NonEmptyTrimmed('explanationMarkdown', 4000)),
    }),
  }),
  v.object({
    ...BaseQuestionFields,
    modality: v.literal('NUMERIC_PARAM'),
    spec: v.object({
      params: v.record(
        v.pipe(v.string(), v.regex(/^[A-Za-z_][A-Za-z0-9_]*$/)),
        NumericParamDefSchema,
      ),
      unit: v.optional(NonEmptyTrimmed('unit', 32)),
      toleranceMode: v.optional(v.picklist(['ABSOLUTE', 'RELATIVE_PERCENT'] as const), 'ABSOLUTE'),
      tolerance: v.pipe(v.number(), v.minValue(0), v.maxValue(1_000_000)),
      displayDecimals: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6)), 2),
    }),
    answerKey: v.object({
      formula: NonEmptyTrimmed('formula', 512),
      referenceExplanation: v.optional(NonEmptyTrimmed('referenceExplanation', 4000)),
    }),
  }),
  v.object({
    ...BaseQuestionFields,
    modality: v.literal('SHORT_TEXT'),
    spec: v.object({
      maxWords: v.optional(PositiveInt('maxWords', 5000), 500),
      placeholder: v.optional(NonEmptyTrimmed('placeholder', 300)),
      allowLlmJudge: v.optional(v.boolean(), true),
    }),
    answerKey: v.object({
      sampleAnswerMarkdown: NonEmptyTrimmed('sampleAnswerMarkdown', 10_000),
      keyPoints: v.pipe(v.array(NonEmptyTrimmed('keyPoint', 500)), v.minLength(1), v.maxLength(20)),
    }),
  }),
  v.object({
    ...BaseQuestionFields,
    modality: v.literal('CASE_STUDY'),
    spec: v.object({
      scenarioMarkdown: NonEmptyTrimmed('scenarioMarkdown', 20_000),
      maxWords: v.optional(PositiveInt('maxWords', 10_000), 1500),
      allowLlmJudge: v.optional(v.boolean(), true),
    }),
    answerKey: v.object({
      sampleAnswerMarkdown: NonEmptyTrimmed('sampleAnswerMarkdown', 15_000),
      keyPoints: v.pipe(v.array(NonEmptyTrimmed('keyPoint', 500)), v.minLength(1), v.maxLength(25)),
    }),
  }),
  v.object({
    ...BaseQuestionFields,
    modality: v.literal('CODING_ALGORITHMIC'),
    spec: v.object({
      allowedLanguages: v.pipe(
        v.array(NonEmptyTrimmed('language', 32)),
        v.minLength(1),
        v.maxLength(20),
      ),
      signature: FunctionSignatureSchema,
      starterCodeByLang: v.record(v.string(), v.string()),
      timeLimitMs: v.optional(PositiveInt('timeLimitMs', 30_000), 2000),
      memoryLimitMb: v.optional(PositiveInt('memoryLimitMb', 1024), 256),
      sampleTestCases: v.pipe(
        v.array(
          v.object({
            args: v.array(JsonValueSchema),
            expected: JsonValueSchema,
            explanation: v.optional(v.string()),
          }),
        ),
        v.minLength(1),
        v.maxLength(20),
      ),
    }),
    answerKey: v.object({
      referenceSolutionByLang: v.optional(v.record(v.string(), v.string())),
      hiddenTestCases: v.pipe(
        v.array(
          v.object({
            args: v.array(JsonValueSchema),
            expected: JsonValueSchema,
            weight: v.optional(PositiveInt('weight', 100), 1),
          }),
        ),
        v.minLength(1),
        v.maxLength(100),
      ),
    }),
  }),
  v.object({
    ...BaseQuestionFields,
    modality: v.literal('CODING_PROJECT'),
    spec: v.object({
      templateRepoRef: NonEmptyTrimmed('templateRepoRef', 300),
      runtimeStack: NonEmptyTrimmed('runtimeStack', 64),
      setupCommand: v.optional(NonEmptyTrimmed('setupCommand', 300)),
      testCommand: NonEmptyTrimmed('testCommand', 300),
      previewPort: v.optional(PositiveInt('previewPort', 65535)),
      timeLimitSec: v.optional(PositiveInt('timeLimitSec', 600), 120),
    }),
    answerKey: v.object({
      hiddenGradingScript: NonEmptyTrimmed('hiddenGradingScript', 20_000),
      expectedPassCriteria: v.pipe(
        v.array(NonEmptyTrimmed('criterion', 300)),
        v.minLength(1),
        v.maxLength(30),
      ),
    }),
  }),
  v.object({
    ...BaseQuestionFields,
    modality: v.literal('SQL_LIVE'),
    spec: v.object({
      dialect: v.optional(v.picklist(['POSTGRESQL', 'SQLITE'] as const), 'POSTGRESQL'),
      schemaSql: NonEmptyTrimmed('schemaSql', 20_000),
      seedSql: NonEmptyTrimmed('seedSql', 50_000),
      orderSensitive: v.optional(v.boolean(), false),
    }),
    answerKey: v.object({
      referenceQuerySql: NonEmptyTrimmed('referenceQuerySql', 10_000),
      hiddenSeedSql: NonEmptyTrimmed('hiddenSeedSql', 50_000),
      expectedColumns: v.optional(v.array(NonEmptyTrimmed('column', 64))),
    }),
  }),
  v.object({
    ...BaseQuestionFields,
    modality: v.literal('SYSTEM_DESIGN'),
    spec: v.object({
      canvasTool: v.optional(v.picklist(['EXCALIDRAW', 'TLDRAW'] as const), 'EXCALIDRAW'),
      allowVisionLlmJudge: v.optional(v.boolean(), true),
    }),
    answerKey: v.object({
      referenceArchitectureNotes: NonEmptyTrimmed('referenceArchitectureNotes', 15_000),
      requiredComponents: v.pipe(
        v.array(NonEmptyTrimmed('component', 120)),
        v.minLength(1),
        v.maxLength(20),
      ),
      expectedTradeoffs: v.pipe(
        v.array(NonEmptyTrimmed('tradeoff', 400)),
        v.minLength(1),
        v.maxLength(20),
      ),
    }),
  }),
  v.object({
    ...BaseQuestionFields,
    modality: v.literal('ASYNC_VIDEO'),
    spec: v.object({
      prepSeconds: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(600)), 60),
      maxDurationSeconds: v.optional(PositiveInt('maxDurationSeconds', 900), 180),
      maxRetakes: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(5)), 1),
      enableTranscript: v.optional(v.boolean(), true),
    }),
    answerKey: v.object({
      evaluationGuideMarkdown: NonEmptyTrimmed('evaluationGuideMarkdown', 10_000),
      keySignals: v.pipe(v.array(NonEmptyTrimmed('signal', 300)), v.minLength(1), v.maxLength(20)),
    }),
  }),
]);

export const UpdateQuestionVersionSchema = v.object({
  source: v.optional(QuestionSourceSchema),
  domain: v.optional(v.picklist(QUESTION_DOMAINS)),
  difficulty: v.optional(v.picklist(QUESTION_DIFFICULTIES)),
  tags: v.optional(
    v.pipe(
      v.array(
        v.pipe(
          v.string(),
          v.trim(),
          v.minLength(1),
          v.maxLength(40),
          v.transform((s) => s.toLowerCase()),
        ),
      ),
      v.maxLength(20),
    ),
  ),
  maxExposures: v.optional(v.nullable(PositiveInt('maxExposures', 1_000_000))),
  title: NonEmptyTrimmed('title', 200),
  promptMarkdown: NonEmptyTrimmed('promptMarkdown', 20_000),
  maxPoints: PositiveInt('maxPoints', 1000),
  estimatedSeconds: PositiveInt('estimatedSeconds', 14_400),
  spec: v.record(v.string(), v.unknown()),
  answerKey: v.record(v.string(), v.unknown()),
  rubric: v.optional(v.nullable(RubricInputSchema)),
});

export const ReviewQuestionSchema = v.object({
  verdict: v.picklist(QUESTION_REVIEW_VERDICTS),
  blindAnswerMatched: v.optional(v.nullable(v.boolean())),
  notes: v.optional(v.nullable(NonEmptyTrimmed('notes', 4000))),
});

export const ListQuestionsQuerySchema = v.object({
  includeCurated: v.optional(
    v.pipe(
      v.picklist(['true', 'false'] as const),
      v.transform((val) => val === 'true'),
    ),
    'true',
  ),
  modality: v.optional(v.picklist(QUESTION_MODALITIES)),
  domain: v.optional(v.picklist(QUESTION_DOMAINS)),
  difficulty: v.optional(v.picklist(QUESTION_DIFFICULTIES)),
  status: v.optional(v.picklist(QUESTION_STATUSES)),
  tag: v.optional(
    v.pipe(
      v.string(),
      v.trim(),
      v.minLength(1),
      v.maxLength(40),
      v.transform((s) => s.toLowerCase()),
    ),
  ),
  cursor: v.optional(v.pipe(v.string(), v.uuid('cursor must be a valid UUID'))),
  limit: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d+$/, 'limit must be an integer'),
      v.transform(Number),
      v.number(),
      v.minValue(1),
      v.maxValue(100),
    ),
    '25',
  ),
});

export const PreviewNumericSchema = v.object({
  seed: NonEmptyTrimmed('seed', 128),
});

export const RubricViewResponseSchema = v.object({
  id: v.string(),
  instructions: v.nullable(v.string()),
  criteria: v.array(
    v.object({
      id: v.string(),
      sortOrder: v.number(),
      title: v.string(),
      description: v.string(),
      maxPoints: v.number(),
      scoringLevels: v.array(RubricScoringLevelSchema),
    }),
  ),
});

export const QuestionReviewResponseSchema = v.object({
  id: v.string(),
  reviewerType: v.picklist(QUESTION_REVIEWER_TYPES),
  reviewerUserId: v.nullable(v.string()),
  modelName: v.nullable(v.string()),
  promptVersion: v.nullable(v.string()),
  verdict: v.picklist(QUESTION_REVIEW_VERDICTS),
  blindAnswerMatched: v.nullable(v.boolean()),
  notes: v.nullable(v.string()),
  createdAt: v.pipe(v.string(), v.isoTimestamp()),
});

export const QuestionVersionResponseSchema = v.object({
  id: v.string(),
  questionId: v.string(),
  versionNumber: v.number(),
  title: v.string(),
  promptMarkdown: v.string(),
  maxPoints: v.number(),
  estimatedSeconds: v.number(),
  spec: v.record(v.string(), v.unknown()),
  answerKey: v.record(v.string(), v.unknown()),
  contentHash: v.string(),
  source: v.object({
    type: v.picklist(QUESTION_SOURCE_TYPES),
    reference: v.nullable(v.string()),
    licence: v.nullable(v.string()),
  }),
  createdByUserId: v.nullable(v.string()),
  createdAt: v.pipe(v.string(), v.isoTimestamp()),
  rubric: v.nullable(RubricViewResponseSchema),
  reviews: v.array(QuestionReviewResponseSchema),
});

export const QuestionDetailResponseSchema = v.object({
  id: v.string(),
  orgId: v.string(),
  isCurated: v.boolean(),
  slug: v.nullable(v.string()),
  externalId: v.nullable(v.string()),
  modality: v.picklist(QUESTION_MODALITIES),
  domain: v.picklist(QUESTION_DOMAINS),
  difficulty: v.picklist(QUESTION_DIFFICULTIES),
  status: v.picklist(QUESTION_STATUSES),
  qualityLevel: v.picklist(QUESTION_QUALITY_LEVELS),
  tags: v.array(v.string()),
  currentVersionNumber: v.number(),
  exposureCount: v.number(),
  maxExposures: v.nullable(v.number()),
  retiredAt: v.nullable(v.pipe(v.string(), v.isoTimestamp())),
  createdAt: v.pipe(v.string(), v.isoTimestamp()),
  updatedAt: v.pipe(v.string(), v.isoTimestamp()),
  currentVersion: QuestionVersionResponseSchema,
  versionNumbers: v.array(v.number()),
});

export const QuestionListResponseSchema = v.object({
  items: v.array(
    v.object({
      id: v.string(),
      orgId: v.string(),
      isCurated: v.boolean(),
      slug: v.nullable(v.string()),
      externalId: v.nullable(v.string()),
      modality: v.picklist(QUESTION_MODALITIES),
      domain: v.picklist(QUESTION_DOMAINS),
      difficulty: v.picklist(QUESTION_DIFFICULTIES),
      status: v.picklist(QUESTION_STATUSES),
      qualityLevel: v.picklist(QUESTION_QUALITY_LEVELS),
      tags: v.array(v.string()),
      currentVersionNumber: v.number(),
      exposureCount: v.number(),
      maxExposures: v.nullable(v.number()),
      retiredAt: v.nullable(v.pipe(v.string(), v.isoTimestamp())),
      createdAt: v.pipe(v.string(), v.isoTimestamp()),
      updatedAt: v.pipe(v.string(), v.isoTimestamp()),
      latestTitle: v.string(),
      latestMaxPoints: v.number(),
    }),
  ),
  nextCursor: v.nullable(v.string()),
});

export const NumericPreviewResponseSchema = v.object({
  seed: v.string(),
  params: v.record(v.string(), v.number()),
  renderedPrompt: v.string(),
  expectedValue: v.number(),
  roundedExpectedValue: v.number(),
  toleranceMode: v.picklist(['ABSOLUTE', 'RELATIVE_PERCENT'] as const),
  tolerance: v.number(),
  unit: v.nullable(v.string()),
});

export type CreateQuestionDto = v.InferInput<typeof CreateQuestionSchema>;
export type CreateQuestionOutput = v.InferOutput<typeof CreateQuestionSchema>;
export type UpdateQuestionVersionDto = v.InferInput<typeof UpdateQuestionVersionSchema>;
export type UpdateQuestionVersionOutput = v.InferOutput<typeof UpdateQuestionVersionSchema>;
export type ReviewQuestionDto = v.InferInput<typeof ReviewQuestionSchema>;
export type ReviewQuestionOutput = v.InferOutput<typeof ReviewQuestionSchema>;
export type ListQuestionsQueryOutput = v.InferOutput<typeof ListQuestionsQuerySchema>;
export type PreviewNumericOutput = v.InferOutput<typeof PreviewNumericSchema>;
