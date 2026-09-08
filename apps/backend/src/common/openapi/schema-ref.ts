import { toJsonSchema } from '@valibot/to-json-schema';
import type * as v from 'valibot';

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
