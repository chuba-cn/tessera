import * as v from 'valibot';

export const HealthCheckQuerySchema = v.object({
  compact: v.optional(
    v.pipe(
      v.picklist(['true', 'false']),
      v.transform((value) => value === 'true'),
    ),
    'false',
  ),
});

export type HealthCheckQueryDto = v.InferInput<typeof HealthCheckQuerySchema>;
export type HealthCheckQueryOutput = v.InferOutput<typeof HealthCheckQuerySchema>;
