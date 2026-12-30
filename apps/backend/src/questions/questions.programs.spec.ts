import { Cause, Effect, Exit, Layer, Result } from 'effect';
import {
  CuratedQuestionImmutableError,
  QuestionConflictError,
  type QuestionDetailView,
  QuestionsRepository,
  QuestionValidationError,
  qualityAfterHumanReview,
  sourceForNextVersion,
} from './questions.domain';
import {
  createNextQuestionVersion,
  createQuestion,
  previewNumericQuestion,
  reviewQuestionVersion,
  validateQuestionBusinessRules,
} from './questions.programs';

function makeDetail(overrides: Partial<QuestionDetailView> = {}): QuestionDetailView {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    orgId: 'org-1',
    isCurated: false,
    slug: null,
    externalId: null,
    modality: 'MCQ_SINGLE',
    domain: 'SOFTWARE_ENGINEERING',
    difficulty: 'MEDIUM',
    status: 'PUBLISHED',
    qualityLevel: 'UNREVIEWED',
    tags: ['ts'],
    currentVersionNumber: 1,
    exposureCount: 0,
    maxExposures: 100,
    retiredAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    versionNumbers: [1],
    currentVersion: {
      id: '00000000-0000-4000-8000-000000000002',
      questionId: '00000000-0000-4000-8000-000000000001',
      versionNumber: 1,
      title: 'Sample',
      promptMarkdown: 'Pick one',
      maxPoints: 10,
      estimatedSeconds: 120,
      spec: {
        options: [
          { id: 'a', labelMarkdown: 'A' },
          { id: 'b', labelMarkdown: 'B' },
        ],
      },
      answerKey: { correctOptionId: 'a' },
      contentHash: 'hash',
      source: { type: 'ORIGINAL', reference: null, licence: null },
      createdByUserId: 'u-1',
      createdAt: new Date(),
      rubric: null,
      reviews: [],
    },
    ...overrides,
  };
}

describe('questions.programs', () => {
  it('rejects SHORT_TEXT questions missing a rubric with QuestionValidationError', async () => {
    const repo = Layer.succeed(QuestionsRepository, {
      createWithAuditAndOutbox: jest.fn(),
    } as never);

    const exit = await Effect.runPromiseExit(
      createQuestion(
        'org-1',
        {
          modality: 'SHORT_TEXT',
          domain: 'PRODUCT',
          difficulty: 'MEDIUM',
          status: 'DRAFT',
          tags: [],
          title: 'Explain tradeoffs',
          promptMarkdown: 'Write 200 words.',
          maxPoints: 20,
          estimatedSeconds: 300,
          spec: { maxWords: 300, allowLlmJudge: true },
          answerKey: { sampleAnswerMarkdown: 'Answer', keyPoints: ['Point 1'] },
        },
        { userId: 'u-1', role: 'recruiter' },
      ).pipe(Effect.provide(repo)),
    );

    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = Cause.findError(exit.cause);
      expect(Result.isSuccess(err)).toBe(true);
      if (Result.isSuccess(err)) {
        expect(err.success).toBeInstanceOf(QuestionValidationError);
      }
    }
  });

  it('refuses editing curated questions (403) and retired questions (409)', async () => {
    const curatedRepo = Layer.succeed(QuestionsRepository, {
      getDetail: () =>
        Effect.succeed(makeDetail({ orgId: '__tessera_curated__', isCurated: true })),
    } as never);

    const curatedExit = await Effect.runPromiseExit(
      createNextQuestionVersion(
        'org-1',
        '00000000-0000-4000-8000-000000000001',
        {
          title: 'Tampered',
          promptMarkdown: 'Tampered',
          maxPoints: 10,
          estimatedSeconds: 120,
          spec: {
            options: [
              { id: 'a', labelMarkdown: 'A' },
              { id: 'b', labelMarkdown: 'B' },
            ],
          },
          answerKey: { correctOptionId: 'a' },
        },
        { userId: 'u-1', role: 'owner' },
      ).pipe(Effect.provide(curatedRepo)),
    );

    expect(Exit.isFailure(curatedExit)).toBe(true);
    if (Exit.isFailure(curatedExit)) {
      const err = Cause.findError(curatedExit.cause);
      expect(Result.isSuccess(err)).toBe(true);
      if (Result.isSuccess(err)) {
        expect(err.success).toBeInstanceOf(CuratedQuestionImmutableError);
      }
    }

    const retiredRepo = Layer.succeed(QuestionsRepository, {
      getDetail: () => Effect.succeed(makeDetail({ status: 'RETIRED' })),
    } as never);
    const retiredExit = await Effect.runPromiseExit(
      createNextQuestionVersion(
        'org-1',
        '00000000-0000-4000-8000-000000000001',
        {
          title: 'Re-edited',
          promptMarkdown: 'Re-edited',
          maxPoints: 10,
          estimatedSeconds: 120,
          spec: {
            options: [
              { id: 'a', labelMarkdown: 'A' },
              { id: 'b', labelMarkdown: 'B' },
            ],
          },
          answerKey: { correctOptionId: 'a' },
        },
        { userId: 'u-1', role: 'owner' },
      ).pipe(Effect.provide(retiredRepo)),
    );
    expect(Exit.isFailure(retiredExit)).toBe(true);
    if (Exit.isFailure(retiredExit)) {
      const err = Cause.findError(retiredExit.cause);
      expect(Result.isSuccess(err)).toBe(true);
      if (Result.isSuccess(err)) {
        expect(err.success).toBeInstanceOf(QuestionConflictError);
      }
    }
  });

  it('previews deterministic NUMERIC_PARAM questions', async () => {
    const numericDetail = makeDetail({
      modality: 'NUMERIC_PARAM',
      currentVersion: {
        ...makeDetail().currentVersion,
        promptMarkdown: 'Double {{x}}',
        spec: {
          params: { x: { type: 'integer', min: 5, max: 5, step: 1 } },
          toleranceMode: 'ABSOLUTE',
          tolerance: 0.01,
        },
        answerKey: { formula: 'x * 2' },
      },
    });
    const repo = Layer.succeed(QuestionsRepository, {
      getDetail: () => Effect.succeed(numericDetail),
    } as never);

    const preview = await Effect.runPromise(
      previewNumericQuestion('org-1', numericDetail.id, 'seed-1').pipe(Effect.provide(repo)),
    );
    expect(preview.expectedValue).toBe(10);
    expect(preview.renderedPrompt).toBe('Double 5');
  });

  it('turns an edited AI question into AI_ASSISTED and keeps every other source', () => {
    const ai = { type: 'AI_GENERATED', reference: 'job-1', licence: null } as const;
    const open = {
      type: 'OPEN_LICENCE',
      reference: 'https://example.com',
      licence: 'MIT',
    } as const;
    expect(sourceForNextVersion(ai)).toEqual({ ...ai, type: 'AI_ASSISTED' });
    expect(sourceForNextVersion(open)).toEqual(open);
    expect(sourceForNextVersion(ai, { type: 'ORIGINAL' })).toEqual({
      type: 'ORIGINAL',
      reference: null,
      licence: null,
    });
  });

  it('never lets an approval replace a level earned from real results', () => {
    expect(qualityAfterHumanReview('AI_CHECKED', 'APPROVE')).toBe('REVIEWED');
    expect(qualityAfterHumanReview('CALIBRATED', 'APPROVE')).toBe('CALIBRATED');
    expect(qualityAfterHumanReview('CALIBRATED', 'REJECT')).toBe('UNREVIEWED');
  });

  it('requires a licence and a reference for licensed content', () => {
    const licensed = (source: { reference?: string; licence?: string }) =>
      Effect.runSync(
        Effect.result(
          validateQuestionBusinessRules({
            ...makeDetail().currentVersion,
            modality: 'MCQ_SINGLE',
            source: { type: 'OPEN_LICENCE', ...source },
          }),
        ),
      );
    expect(Result.isFailure(licensed({ licence: 'MIT' }))).toBe(true);
    expect(Result.isFailure(licensed({ reference: 'https://example.com' }))).toBe(true);
    expect(Result.isSuccess(licensed({ licence: 'MIT', reference: 'https://example.com' }))).toBe(
      true,
    );
  });

  it('rejects unexplained and contradictory reviews before touching the database', async () => {
    const recordHumanReviewWithAuditAndOutbox = jest.fn();
    const repo = Layer.succeed(QuestionsRepository, {
      recordHumanReviewWithAuditAndOutbox,
    } as never);
    const actor = { userId: 'u-2', role: 'reviewer' };

    for (const input of [
      { verdict: 'REJECT' },
      { verdict: 'REQUEST_CHANGES' },
      { verdict: 'APPROVE', blindAnswerMatched: false },
    ] as const) {
      const result = await Effect.runPromise(
        Effect.result(
          reviewQuestionVersion('org-1', 'q-1', 1, input, actor).pipe(Effect.provide(repo)),
        ),
      );
      expect(Result.isFailure(result) && result.failure).toBeInstanceOf(QuestionValidationError);
    }
    expect(recordHumanReviewWithAuditAndOutbox).not.toHaveBeenCalled();
  });
});
