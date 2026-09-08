import { BadRequestException } from '@nestjs/common';
import * as v from 'valibot';
import { ValibotValidationPipe } from './valibot-validation.pipe';

describe('ValibotValidationPipe', () => {
  const schema = v.object({
    name: v.pipe(v.string(), v.minLength(1)),
    age: v.pipe(
      v.string(),
      v.transform((value) => Number(value)),
      v.number(),
    ),
  });

  it('returns the transformed output, not a copy of the raw input', () => {
    const pipe = new ValibotValidationPipe(schema);
    // age arrives as the string '30' and must come out as the number 30 - asserting on the
    // input unchanged would pass even if the pipe stopped calling transform() at all.
    expect(pipe.transform({ name: 'Ada', age: '30' })).toEqual({ name: 'Ada', age: 30 });
  });

  it('throws a BadRequestException carrying every issue, not just the first', () => {
    const pipe = new ValibotValidationPipe(schema);

    expect(() => pipe.transform({ name: '', age: 'not-a-number' })).toThrow(BadRequestException);

    try {
      pipe.transform({ name: '', age: 'not-a-number' });
    } catch (error) {
      const body = (error as BadRequestException).getResponse() as {
        message: string;
        issues: Array<{ path: string; message: string }>;
      };
      expect(body.message).toBe('Validation failed');
      expect(body.issues).toHaveLength(2);
      expect(body.issues.every((issue) => typeof issue.path === 'string')).toBe(true);
    }
  });

  it('gives a root-level issue a stable path instead of leaving it undefined', () => {
    const pipe = new ValibotValidationPipe(schema);

    try {
      pipe.transform('not-an-object');
    } catch (error) {
      const body = (error as BadRequestException).getResponse() as {
        issues: Array<{ path: string }>;
      };
      expect(body.issues[0].path).toBe('');
    }
  });

  it('never echoes the raw received value back into an issue message', () => {
    const pipe = new ValibotValidationPipe(schema);

    try {
      pipe.transform({ name: 'Ada', age: 'super-secret-token-value' });
    } catch (error) {
      const body = (error as BadRequestException).getResponse() as {
        issues: Array<{ message: string }>;
      };
      expect(body.issues.some((issue) => issue.message.includes('super-secret-token-value'))).toBe(
        false,
      );
    }
  });
});
