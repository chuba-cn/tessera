import { BadRequestException, type PipeTransform } from '@nestjs/common';
import * as v from 'valibot';

export class ValibotValidationPipe<TSchema extends v.GenericSchema> implements PipeTransform {
  constructor(private readonly schema: TSchema) {}

  transform(value: unknown): v.InferOutput<TSchema> {
    const result = v.safeParse(this.schema, value);

    if (!result.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        issues: result.issues.map((issue) => ({
          path: issue.path?.map((p) => p.key).join('.') ?? '',
          message: issue.expected
            ? `Invalid value for "${issue.type}": expected ${issue.expected}`
            : `Invalid value for "${issue.type}"`,
        })),
      });
    }

    return result.output;
  }
}
