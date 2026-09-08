import { BadRequestException, type PipeTransform } from '@nestjs/common';
import * as v from 'valibot';

export class ValibotValidationPipe<TSchema extends v.GenericSchema> implements PipeTransform {
  constructor(private readonly schema: TSchema) {}

  transform(value: unknown): v.InferOutput<TSchema> {
    const result = v.safeParse(this.schema, value);

    if (!result.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        // We build our own message here instead of using issue.message. Valibot's default
        // message includes the actual value the user sent, for example "Expected string but
        // received 12345". If someone mistypes a password or a token, that real value would
        // get echoed straight back into the error response, and later saved into Sentry or
        // Grafana too. So we only mention what type was expected, never what was actually sent.
        //
        // We also default path to an empty string instead of leaving it undefined. If the
        // whole request body is the wrong shape (say, a string instead of an object), there
        // is no field name to point to, but the client should still always get a path field
        // it can rely on being a string.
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
