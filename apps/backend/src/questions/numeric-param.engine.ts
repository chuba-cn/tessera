import { createHash } from 'node:crypto';

export type NumericParamSpec =
  | {
      readonly type: 'integer';
      readonly min: number;
      readonly max: number;
      readonly step?: number;
    }
  | {
      readonly type: 'decimal';
      readonly min: number;
      readonly max: number;
      readonly decimals: number;
    }
  | {
      readonly type: 'choice';
      readonly values: readonly number[];
    };

export type NumericToleranceMode = 'ABSOLUTE' | 'RELATIVE_PERCENT';

export interface NumericParamQuestionSpec {
  readonly params: Record<string, NumericParamSpec>;
  readonly unit?: string;
  readonly toleranceMode: NumericToleranceMode;
  readonly tolerance: number;
  readonly displayDecimals?: number;
}

export interface RenderedNumericInstance {
  readonly seed: string;
  readonly params: Record<string, number>;
  readonly renderedPrompt: string;
  readonly expectedValue: number;
  readonly roundedExpectedValue: number;
  readonly toleranceMode: NumericToleranceMode;
  readonly tolerance: number;
  readonly unit: string | null;
}

const MAX_FORMULA_LENGTH = 512;
// One pair of parentheses costs four levels, so 128 allows about 30 nested pairs.
const MAX_RECURSION_DEPTH = 128;
const MAX_EXHAUSTIVE_VARIANTS = 10_000;
const RANDOM_VARIANT_SAMPLES = 2_000;
const MAX_CORNER_PARAMS = 10;
const IDENTIFIER_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PLACEHOLDER_REGEX = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

const ALLOWED_CONSTANTS: Record<string, number> = {
  PI: Math.PI,
  E: Math.E,
};

function requireArity(name: string, args: number[], expected: number): void {
  if (args.length !== expected) {
    throw new Error(`${name} requires exactly ${expected} argument(s), but got ${args.length}`);
  }
}

const ALLOWED_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  abs: (...args) => {
    requireArity('abs', args, 1);
    return Math.abs(args[0]);
  },
  sqrt: (...args) => {
    requireArity('sqrt', args, 1);
    if (args[0] < 0) throw new Error('sqrt domain error: negative input');
    return Math.sqrt(args[0]);
  },
  floor: (...args) => {
    requireArity('floor', args, 1);
    return Math.floor(args[0]);
  },
  ceil: (...args) => {
    requireArity('ceil', args, 1);
    return Math.ceil(args[0]);
  },
  round: (...args) => {
    if (args.length < 1 || args.length > 2) {
      throw new Error(`round requires 1 or 2 arguments, got ${args.length}`);
    }
    const decimals = args[1] ?? 0;
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 10) {
      throw new Error('round decimals must be an integer between 0 and 10');
    }
    const factor = 10 ** decimals;
    return Math.round((args[0] + Number.EPSILON) * factor) / factor;
  },
  min: (...args) => {
    if (args.length < 2) throw new Error('min requires at least 2 arguments');
    return Math.min(...args);
  },
  max: (...args) => {
    if (args.length < 2) throw new Error('max requires at least 2 arguments');
    return Math.max(...args);
  },
  ln: (...args) => {
    requireArity('ln', args, 1);
    if (args[0] <= 0) throw new Error('ln domain error: input must be > 0');
    return Math.log(args[0]);
  },
  log10: (...args) => {
    requireArity('log10', args, 1);
    if (args[0] <= 0) throw new Error('log10 domain error: input must be > 0');
    return Math.log10(args[0]);
  },
  exp: (...args) => {
    requireArity('exp', args, 1);
    return Math.exp(args[0]);
  },
};

/**
 * Deterministic 32-bit Mulberry32 PRNG seeded from SHA-256(seedKey).
 * Identical seedKey always produces the exact same sequence across all platforms.
 */
export function createSeededRng(seedKey: string): () => number {
  const digest = createHash('sha256').update(seedKey, 'utf-8').digest();
  let state = digest.readUint32BE(0);

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministically draws concrete numeric values for each parameter in sorted key order
 * (so JSON key ordering differences never alter generated candidate variants).
 */
export function generateParamValues(
  params: Record<string, NumericParamSpec>,
  seed: string,
): Record<string, number> {
  const rng = createSeededRng(seed);
  const generated: Record<string, number> = {};
  const names = Object.keys(params).sort();

  for (const name of names) {
    if (!IDENTIFIER_REGEX.test(name)) {
      throw new Error(`Invalid parameter name "${name}"`);
    }
    const spec = params[name];
    if (spec.type === 'choice') {
      if (spec.values.length === 0) {
        throw new Error(`Parameter "${name}" choice list must not be empty`);
      }
      const idx = Math.floor(rng() * spec.values.length);
      generated[name] = spec.values[idx];
      continue;
    }

    if (spec.min > spec.max) {
      throw new Error(`Parameter "${name}" min (${spec.min}) exceeds max (${spec.max})`);
    }

    if (spec.type === 'integer') {
      const step = spec.step ?? 1;
      if (!Number.isInteger(step) || step <= 0) {
        throw new Error(`Parameter "${name}" step must be a positive integer`);
      }
      const stepsCount = Math.floor((spec.max - spec.min) / step) + 1;
      generated[name] = spec.min + Math.floor(rng() * stepsCount) * step;
      continue;
    }

    const factor = 10 ** spec.decimals;
    const raw = spec.min + rng() * (spec.max - spec.min);
    generated[name] = Math.round(raw * factor) / factor;
  }

  return generated;
}

class FormulaParser {
  private pos = 0;
  private depth = 0;

  constructor(
    private readonly src: string,
    private readonly vars: Record<string, number>,
  ) {}

  parse(): number {
    const value = this.parseExpression();
    this.skipSpaces();
    if (this.pos < this.src.length) {
      throw new Error(`Unexpected token '${this.src[this.pos]}' at position ${this.pos}`);
    }
    if (!Number.isFinite(value)) {
      throw new Error('Formula evaluated to a non-finite number (NaN or Infinity)');
    }
    return value;
  }

  private enterDepth(): void {
    this.depth += 1;
    if (this.depth > MAX_RECURSION_DEPTH) {
      throw new Error(`Formula exceeds maximum nesting depth (${MAX_RECURSION_DEPTH})`);
    }
  }

  private exitDepth(): void {
    this.depth -= 1;
  }

  private skipSpaces(): void {
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos])) {
      this.pos += 1;
    }
  }

  private eat(ch: string): boolean {
    this.skipSpaces();
    if (this.src[this.pos] === ch) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  private parseExpression(): number {
    this.enterDepth();
    try {
      let left = this.parseTerm();
      while (true) {
        if (this.eat('+')) {
          left += this.parseTerm();
        } else if (this.eat('-')) {
          left -= this.parseTerm();
        } else {
          return left;
        }
      }
    } finally {
      this.exitDepth();
    }
  }

  private parseTerm(): number {
    this.enterDepth();
    try {
      let left = this.parseUnary();
      while (true) {
        if (this.eat('*')) {
          left *= this.parseUnary();
        } else if (this.eat('/')) {
          const right = this.parseUnary();
          if (right === 0) {
            throw new Error('Division by zero in formula');
          }
          left /= right;
        } else {
          return left;
        }
      }
    } finally {
      this.exitDepth();
    }
  }

  private parseUnary(): number {
    this.enterDepth();
    try {
      if (this.eat('+')) return this.parseUnary();
      if (this.eat('-')) return -this.parseUnary();
      return this.parsePower();
    } finally {
      this.exitDepth();
    }
  }

  private parsePower(): number {
    this.enterDepth();
    try {
      const base = this.parsePrimary();
      if (this.eat('^')) {
        const exp = this.parseUnary();
        const powered = base ** exp;
        if (!Number.isFinite(powered)) {
          throw new Error('Exponentiation produced a non-finite number');
        }
        return powered;
      }
      return base;
    } finally {
      this.exitDepth();
    }
  }

  private parsePrimary(): number {
    this.skipSpaces();
    if (this.eat('(')) {
      const inner = this.parseExpression();
      if (!this.eat(')')) {
        throw new Error(`Missing closing parenthesis at position ${this.pos}`);
      }
      return inner;
    }

    const start = this.pos;
    const ch = this.src[this.pos];

    if (ch !== undefined && ((ch >= '0' && ch <= '9') || ch === '.')) {
      while (this.pos < this.src.length && /[0-9.]/.test(this.src[this.pos])) {
        this.pos += 1;
      }
      if (this.src[this.pos] === 'e' || this.src[this.pos] === 'E') {
        this.pos += 1;
        if (this.src[this.pos] === '+' || this.src[this.pos] === '-') {
          this.pos += 1;
        }
        while (this.pos < this.src.length && /[0-9]/.test(this.src[this.pos])) {
          this.pos += 1;
        }
      }
      const raw = this.src.slice(start, this.pos);
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) {
        throw new Error(`Invalid numeric literal "${raw}"`);
      }
      return parsed;
    }

    if (ch !== undefined && /[A-Za-z_]/.test(ch)) {
      while (this.pos < this.src.length && /[A-Za-z0-9_]/.test(this.src[this.pos])) {
        this.pos += 1;
      }
      const ident = this.src.slice(start, this.pos);

      if (this.eat('(')) {
        const args: number[] = [];
        if (!this.eat(')')) {
          do {
            args.push(this.parseExpression());
          } while (this.eat(','));
          if (!this.eat(')')) {
            throw new Error(`Missing closing parenthesis for function "${ident}"`);
          }
        }
        if (!Object.hasOwn(ALLOWED_FUNCTIONS, ident)) {
          throw new Error(`Unknown function "${ident}"`);
        }
        return ALLOWED_FUNCTIONS[ident](...args);
      }

      if (Object.hasOwn(this.vars, ident)) {
        return this.vars[ident];
      }
      if (Object.hasOwn(ALLOWED_CONSTANTS, ident)) {
        return ALLOWED_CONSTANTS[ident];
      }
      throw new Error(`Undefined variable "${ident}"`);
    }

    throw new Error(`Unexpected token at position ${this.pos}`);
  }
}

export function evaluateNumericFormula(formula: string, vars: Record<string, number>): number {
  const trimmed = formula.trim();
  if (trimmed.length === 0) {
    throw new Error('Formula must not be empty');
  }
  if (trimmed.length > MAX_FORMULA_LENGTH) {
    throw new Error(`Formula exceeds maximum length of ${MAX_FORMULA_LENGTH} characters`);
  }
  return new FormulaParser(trimmed, vars).parse();
}

export function renderParamPrompt(promptMarkdown: string, vars: Record<string, number>): string {
  return promptMarkdown.replace(PLACEHOLDER_REGEX, (match, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : match,
  );
}

export function renderNumericInstance(
  promptMarkdown: string,
  spec: NumericParamQuestionSpec,
  formula: string,
  seed: string,
): RenderedNumericInstance {
  const params = generateParamValues(spec.params, seed);
  const expectedValue = evaluateNumericFormula(formula, params);
  const displayDecimals = spec.displayDecimals ?? 2;
  const factor = 10 ** displayDecimals;
  const roundedExpectedValue = Math.round((expectedValue + Number.EPSILON) * factor) / factor;

  return {
    seed,
    params,
    renderedPrompt: renderParamPrompt(promptMarkdown, params),
    expectedValue,
    roundedExpectedValue,
    toleranceMode: spec.toleranceMode,
    tolerance: spec.tolerance,
    unit: spec.unit ?? null,
  };
}

export function gradeNumericAnswer(
  submitted: number,
  expected: number,
  toleranceMode: NumericToleranceMode,
  tolerance: number,
): boolean {
  if (!Number.isFinite(submitted) || !Number.isFinite(expected) || tolerance < 0) {
    return false;
  }
  const diff = Math.abs(submitted - expected);
  if (toleranceMode === 'ABSOLUTE') {
    return diff <= tolerance + 1e-9;
  }
  if (expected === 0) {
    return diff <= 1e-9;
  }
  return diff <= Math.abs(expected) * (tolerance / 100) + 1e-9;
}

function reachableValues(spec: NumericParamSpec): {
  readonly count: number;
  readonly valueAt: (index: number) => number;
} {
  if (spec.type === 'choice') {
    return { count: spec.values.length, valueAt: (i) => spec.values[i] };
  }
  if (spec.type === 'integer') {
    const step = spec.step ?? 1;
    return {
      count: Math.floor((spec.max - spec.min) / step) + 1,
      valueAt: (i) => spec.min + i * step,
    };
  }
  const factor = 10 ** spec.decimals;
  const low = Math.round(spec.min * factor);
  const high = Math.round(spec.max * factor);
  return { count: high - low + 1, valueAt: (i) => (low + i) / factor };
}

/**
 * Rejects a question at authoring time if any candidate could be handed a variant that cannot be
 * graded. Small parameter spaces are checked completely; larger ones by every min/max corner plus
 * a fixed random sample, so a rare failure in a very large space can still slip through.
 */
export function validateNumericParamSpec(
  promptMarkdown: string,
  spec: NumericParamQuestionSpec,
  formula: string,
): void {
  const placeholders = new Set(
    [...promptMarkdown.matchAll(PLACEHOLDER_REGEX)].map((match) => match[1]),
  );
  for (const name of placeholders) {
    if (!Object.hasOwn(spec.params, name)) {
      throw new Error(`Prompt placeholder "{{${name}}}" is not defined in spec.params`);
    }
  }
  const names = Object.keys(spec.params).sort();
  for (const name of names) {
    if (!placeholders.has(name)) {
      throw new Error(
        `Parameter "${name}" never appears in the prompt, so candidates could not know its value`,
      );
    }
  }

  const assertGradable = (vars: Record<string, number>): void => {
    try {
      evaluateNumericFormula(formula, vars);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Formula fails for ${JSON.stringify(vars)}: ${reason}`, { cause });
    }
  };

  // Also validates the parameter ranges themselves, before they are enumerated below.
  assertGradable(generateParamValues(spec.params, 'validation'));

  const domains = names.map((name) => ({ name, ...reachableValues(spec.params[name]) }));
  const totalVariants = domains.reduce((total, domain) => total * domain.count, 1);

  if (totalVariants <= MAX_EXHAUSTIVE_VARIANTS) {
    for (let variant = 0; variant < totalVariants; variant++) {
      let rest = variant;
      const vars: Record<string, number> = {};
      for (const { name, count, valueAt } of domains) {
        vars[name] = valueAt(rest % count);
        rest = Math.floor(rest / count);
      }
      assertGradable(vars);
    }
    return;
  }

  if (domains.length <= MAX_CORNER_PARAMS) {
    for (let corner = 0; corner < 2 ** domains.length; corner++) {
      const vars: Record<string, number> = {};
      domains.forEach(({ name, count, valueAt }, bit) => {
        vars[name] = valueAt(corner & (1 << bit) ? count - 1 : 0);
      });
      assertGradable(vars);
    }
  }
  for (let sample = 0; sample < RANDOM_VARIANT_SAMPLES; sample++) {
    assertGradable(generateParamValues(spec.params, `validation-${sample}`));
  }
}
