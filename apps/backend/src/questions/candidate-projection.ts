import type { QuestionModality } from './questions.domain';

/**
 * The only spec fields a candidate's browser may receive. This is an allowlist on purpose: a field
 * added to a spec later stays hidden until someone decides here that candidates should see it.
 * answerKey is never an input, so it cannot be leaked through this path.
 */
const CANDIDATE_SPEC_FIELDS: Record<QuestionModality, readonly string[]> = {
  MCQ_SINGLE: ['options'],
  MCQ_MULTI: ['options', 'scoringMode'],
  // Candidates get the rendered prompt; parameter ranges stay server-side.
  NUMERIC_PARAM: ['unit', 'displayDecimals'],
  SHORT_TEXT: ['maxWords', 'placeholder'],
  CASE_STUDY: ['scenarioMarkdown', 'maxWords'],
  CODING_ALGORITHMIC: [
    'allowedLanguages',
    'signature',
    'starterCodeByLang',
    'timeLimitMs',
    'memoryLimitMb',
    'sampleTestCases',
  ],
  CODING_PROJECT: ['runtimeStack', 'setupCommand', 'testCommand', 'previewPort', 'timeLimitSec'],
  SQL_LIVE: ['dialect', 'schemaSql', 'seedSql', 'orderSensitive'],
  SYSTEM_DESIGN: ['canvasTool'],
  ASYNC_VIDEO: ['prepSeconds', 'maxDurationSeconds', 'maxRetakes', 'enableTranscript'],
};

export function toCandidateSpec(
  modality: QuestionModality,
  spec: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    CANDIDATE_SPEC_FIELDS[modality]
      .filter((field) => Object.hasOwn(spec, field))
      .map((field) => [field, spec[field]]),
  );
}
