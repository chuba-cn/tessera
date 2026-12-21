import type { SchemaObject } from '@nestjs/swagger';
import { toJsonSchema } from '@valibot/to-json-schema';
import * as v from 'valibot';

/**
 * Convert a Valibot schema into a JSON Schema for OpenAPI, ignoring any errors during
 * conversion.
 *
 * The target option must stay set to 'openapi-3.0'. Our DocumentBuilder builds documents in
 * OpenAPI version 3.0.0. If we left target unset, this function would produce plain JSON
 * Schema draft-07 output instead, which uses a few things OpenAPI 3.0 does not allow, like
 * writing `"type": "null"` or including a `$schema` field. If that mismatched output ended up
 * in our OpenAPI document, Scalar and any tool that generates code from the document could
 * read a spec that is not actually valid OpenAPI.
 */
export function apischema(schema: v.GenericSchema) {
  return toJsonSchema(schema, { errorMode: 'ignore', target: 'openapi-3.0' });
}

/**
 * Wrap a Valibot response schema in Tessera's standard `{ data, meta: { requestId } }` envelope
 * produced by `EnvelopeInterceptor`.
 */
export function envelopeApiSchema(dataSchema: v.GenericSchema): SchemaObject {
  return {
    type: 'object',
    required: ['data', 'meta'],
    properties: {
      data: apischema(dataSchema) as unknown as SchemaObject,
      meta: {
        type: 'object',
        required: ['requestId'],
        properties: {
          requestId: { type: 'string' },
        },
      },
    },
  };
}

const ProblemDetailsSchema = v.object({
  type: v.string(),
  title: v.string(),
  status: v.pipe(v.number(), v.integer()),
  detail: v.optional(v.string()),
  instance: v.optional(v.string()),
  requestId: v.string(),
  issues: v.optional(
    v.array(
      v.object({
        path: v.string(),
        message: v.string(),
      }),
    ),
  ),
});

export const PROBLEM_DETAILS_API_SCHEMA = apischema(
  ProblemDetailsSchema,
) as unknown as SchemaObject;

export function problemDetailsResponse(description: string) {
  return {
    description,
    content: {
      'application/problem+json': {
        schema: PROBLEM_DETAILS_API_SCHEMA,
      },
    },
  };
}
