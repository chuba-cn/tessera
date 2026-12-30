import { Effect } from 'effect';
import * as v from 'valibot';
import { apischema } from '../common/openapi/schema-ref';
import { toCandidateSpec } from './candidate-projection';
import { buildCuratedQuestionCatalog } from './curated-seed-catalog';
import { QUESTION_MODALITIES } from './questions.domain';
import { validateQuestionBusinessRules } from './questions.programs';
import {
  CreateQuestionSchema,
  ListQuestionsQuerySchema,
  QuestionDetailResponseSchema,
  VersionNumberParamSchema,
} from './schemas';

describe('questions/schemas & curated catalog validation', () => {
  it('validates every curated seed item across all 10 V1 modalities with unique slugs', () => {
    const catalog = buildCuratedQuestionCatalog();

    const slugs = new Set<string>();
    const modalitiesSeen = new Set<string>();

    for (const item of catalog) {
      const parsed = v.safeParse(CreateQuestionSchema, item);
      expect(parsed.success).toBe(true);
      if (!parsed.success) continue;

      expect(parsed.output.slug).toBeTruthy();
      expect(slugs.has(parsed.output.slug as string)).toBe(false);
      slugs.add(parsed.output.slug as string);
      modalitiesSeen.add(parsed.output.modality);

      Effect.runSync(validateQuestionBusinessRules(parsed.output));
    }

    for (const modality of QUESTION_MODALITIES) {
      expect(modalitiesSeen.has(modality)).toBe(true);
    }
  });

  it('contains no renamed copies of the same question', () => {
    const normalise = (prompt: string) =>
      prompt.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
    const prompts = buildCuratedQuestionCatalog().map((item) => normalise(item.promptMarkdown));
    expect(new Set(prompts).size).toBe(prompts.length);
  });

  it('does not reveal the correct option through its id or position', () => {
    const positions = new Set<number>();
    for (const item of buildCuratedQuestionCatalog()) {
      if (item.modality !== 'MCQ_SINGLE') continue;
      const ids = item.spec.options.map((option) => option.id);
      expect(ids.every((id) => /^opt_[0-9a-f]{10}$/.test(id))).toBe(true);
      positions.add(ids.indexOf(item.answerKey.correctOptionId));
    }
    expect(positions.size).toBeGreaterThan(1);
  });

  it('never exposes grading material through the candidate projection', () => {
    for (const item of buildCuratedQuestionCatalog()) {
      const parsed = v.parse(CreateQuestionSchema, item);
      const visible = Object.keys(toCandidateSpec(parsed.modality, parsed.spec));
      const secret = [...Object.keys(parsed.answerKey), 'params', 'tolerance', 'templateRepoRef'];
      expect(visible.filter((field) => secret.includes(field))).toEqual([]);
      expect(visible.length).toBeGreaterThan(0);
    }
  });

  it('labels every curated item with its source and never claims measured quality', () => {
    for (const item of buildCuratedQuestionCatalog()) {
      expect(item.source.type).toBeTruthy();
      expect(['UNREVIEWED', 'AI_CHECKED', 'REVIEWED']).toContain(item.qualityLevel);
    }
  });

  it('parses query defaults, boolean coercion, lowercase tags, and positive versionNumber params', () => {
    const defaults = v.parse(ListQuestionsQuerySchema, {});
    expect(defaults).toEqual({ includeCurated: true, limit: 25 });

    const filtered = v.parse(ListQuestionsQuerySchema, {
      includeCurated: 'false',
      tag: '  PostgreSQL ',
      limit: '50',
    });
    expect(filtered).toEqual({ includeCurated: false, tag: 'postgresql', limit: 50 });

    expect(v.parse(VersionNumberParamSchema, '3')).toBe(3);
    expect(() => v.parse(VersionNumberParamSchema, '0')).toThrow();
    expect(() => v.parse(VersionNumberParamSchema, '99999999999')).toThrow('too large');
  });

  it('drops fields a client must not control', () => {
    const parsed = v.parse(CreateQuestionSchema, {
      ...buildCuratedQuestionCatalog()[0],
      qualityLevel: 'CALIBRATED',
      isCurated: true,
    });
    expect(parsed).not.toHaveProperty('qualityLevel');
    expect(parsed).not.toHaveProperty('isCurated');
  });

  it('converts discriminated-union CreateQuestionSchema and response schemas cleanly to OpenAPI 3.0', () => {
    const createOpenApi = apischema(CreateQuestionSchema);
    expect(createOpenApi).toHaveProperty('oneOf');
    const detailOpenApi = apischema(QuestionDetailResponseSchema);
    expect(detailOpenApi).toHaveProperty('properties');
  });
});
