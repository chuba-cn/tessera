import * as v from 'valibot';
import {
  apischema,
  envelopeApiSchema,
  PROBLEM_DETAILS_API_SCHEMA,
  problemDetailsResponse,
} from './schema-ref';

describe('OpenAPI Valibot schema helpers', () => {
  it('wraps a data schema in the standard { data, meta: { requestId } } envelope', () => {
    const itemSchema = v.object({
      id: v.string(),
      active: v.boolean(),
    });

    const wrapped = envelopeApiSchema(itemSchema);

    expect(wrapped.type).toBe('object');
    expect(wrapped.required).toEqual(['data', 'meta']);
    expect(wrapped.properties?.meta).toEqual({
      type: 'object',
      required: ['requestId'],
      properties: {
        requestId: { type: 'string' },
      },
    });
    expect(wrapped.properties?.data).toEqual(apischema(itemSchema));
  });

  it('exposes RFC 9457 Problem Details under application/problem+json', () => {
    expect(PROBLEM_DETAILS_API_SCHEMA.type).toBe('object');
    expect(PROBLEM_DETAILS_API_SCHEMA.required).toEqual(
      expect.arrayContaining(['type', 'title', 'status', 'requestId']),
    );
    expect(PROBLEM_DETAILS_API_SCHEMA.properties).toHaveProperty('detail');
    expect(PROBLEM_DETAILS_API_SCHEMA.properties).toHaveProperty('issues');

    const response = problemDetailsResponse('Validation failed');
    expect(response).toEqual({
      description: 'Validation failed',
      content: {
        'application/problem+json': {
          schema: PROBLEM_DETAILS_API_SCHEMA,
        },
      },
    });
  });
});
