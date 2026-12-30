import {
  evaluateNumericFormula,
  generateParamValues,
  gradeNumericAnswer,
  renderNumericInstance,
  validateNumericParamSpec,
} from './numeric-param.engine';

describe('numeric-param.engine', () => {
  it('generates identical parameter sets for the same seed and different sets across seeds', () => {
    const params = {
      revenue: { type: 'integer' as const, min: 100_000, max: 900_000, step: 50_000 },
      taxRate: { type: 'decimal' as const, min: 0.1, max: 0.35, decimals: 2 },
      months: { type: 'choice' as const, values: [12, 24, 36, 48] },
    };

    const run1 = generateParamValues(params, 'attempt-1:q-42');
    const run2 = generateParamValues(params, 'attempt-1:q-42');
    const other = generateParamValues(params, 'attempt-2:q-42');

    expect(run1).toEqual(run2);
    expect(run1.revenue % 50_000).toBe(0);
    expect([12, 24, 36, 48]).toContain(run1.months);
    expect(other).not.toEqual(run1);
  });

  it('evaluates arithmetic with proper precedence, right-associative powers, and safe math functions', () => {
    expect(evaluateNumericFormula('2 + 3 * 4', {})).toBe(14);
    expect(evaluateNumericFormula('2 ^ 3 ^ 2', {})).toBe(512);
    expect(evaluateNumericFormula('-5 + round(sqrt(2), 3)', {})).toBeCloseTo(-3.586, 3);
    expect(
      evaluateNumericFormula('(revenue - opex) * (1 - tax)', {
        revenue: 1000,
        opex: 400,
        tax: 0.25,
      }),
    ).toBe(450);
  });

  it('blocks code injection, prototype access, wrong arity, division by zero, and excessive nesting', () => {
    expect(() => evaluateNumericFormula('process.exit(1)', {})).toThrow();
    expect(() => evaluateNumericFormula('constructor', {})).toThrow(/Undefined variable/);
    expect(() => evaluateNumericFormula('__proto__', {})).toThrow(/Undefined variable/);
    expect(() => evaluateNumericFormula('abs(1, 2)', {})).toThrow(/requires exactly 1/);
    expect(() => evaluateNumericFormula('round(1.5, 2, 3)', {})).toThrow(/1 or 2 arguments/);
    expect(() => evaluateNumericFormula('10 / (5 - 5)', {})).toThrow(/Division by zero/);
    expect(() => evaluateNumericFormula(`${'('.repeat(40)}1${')'.repeat(40)}`, {})).toThrow(
      /depth/,
    );
  });

  it('renders parameterized prompt and grades with ABSOLUTE and RELATIVE_PERCENT tolerance', () => {
    const rendered = renderNumericInstance(
      'Compute net income for {{rev}} at {{tax}}% tax.',
      {
        params: {
          rev: { type: 'integer', min: 1000, max: 1000, step: 1 },
          tax: { type: 'integer', min: 20, max: 20, step: 1 },
        },
        unit: 'USD',
        toleranceMode: 'RELATIVE_PERCENT',
        tolerance: 1,
        displayDecimals: 2,
      },
      'rev * (1 - tax / 100)',
      'seed-a',
    );
    expect(rendered.renderedPrompt).toBe('Compute net income for 1000 at 20% tax.');
    expect(rendered.expectedValue).toBe(800);
    expect(gradeNumericAnswer(807.5, 800, 'RELATIVE_PERCENT', 1)).toBe(true);
    expect(gradeNumericAnswer(810, 800, 'RELATIVE_PERCENT', 1)).toBe(false);
    expect(gradeNumericAnswer(800.05, 800, 'ABSOLUTE', 0.1)).toBe(true);
    expect(gradeNumericAnswer(800.2, 800, 'ABSOLUTE', 0.1)).toBe(false);
  });

  it('rejects undeclared placeholders, undefined variables, and parameters hidden from the prompt', () => {
    const spec = {
      params: { x: { type: 'integer' as const, min: 1, max: 10 } },
      toleranceMode: 'ABSOLUTE' as const,
      tolerance: 0.01,
    };
    expect(() => validateNumericParamSpec('{{missing}}', spec, 'x * 2')).toThrow(
      /Prompt placeholder/,
    );
    expect(() => validateNumericParamSpec('{{x}}', spec, 'x + missingVar')).toThrow(
      /Undefined variable/,
    );
    expect(() => validateNumericParamSpec('What is the interest?', spec, 'x * 2')).toThrow(
      /never appears in the prompt/,
    );
  });

  it('rejects formulas that fail for only some parameter combinations', () => {
    const tolerance = { toleranceMode: 'ABSOLUTE' as const, tolerance: 0.01 };
    const int = (min: number, max: number) => ({ type: 'integer' as const, min, max });

    expect(() =>
      validateNumericParamSpec(
        '{{a}} {{b}} {{c}}',
        { ...tolerance, params: { a: int(1, 100), b: int(1, 10), c: int(1, 10) } },
        'a / (b - c)',
      ),
    ).toThrow(/Formula fails for .*Division by zero/);
    // Too many combinations to enumerate: only the corner a=min, b=max is guaranteed to be tried.
    expect(() =>
      validateNumericParamSpec(
        '{{a}} {{b}}',
        { ...tolerance, params: { a: int(1000, 1_000_000), b: int(1, 1001) } },
        'sqrt(a - b)',
      ),
    ).toThrow(/sqrt domain error/);
  });
});
