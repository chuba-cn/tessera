import * as v from 'valibot';
import { ListAuditLogsQuerySchema } from './schemas';

describe('audit Valibot schemas', () => {
  it('defaults limit to 50 and coerces valid numeric query strings', () => {
    expect(v.parse(ListAuditLogsQuerySchema, {})).toEqual({ limit: 50 });
    expect(
      v.parse(ListAuditLogsQuerySchema, {
        limit: '25',
        action: ' branding.updated ',
        cursor: '550e8400-e29b-41d4-a716-446655440000',
      }),
    ).toEqual({
      limit: 25,
      action: 'branding.updated',
      cursor: '550e8400-e29b-41d4-a716-446655440000',
    });
  });

  it('rejects out-of-bounds limit, non-UUID cursor, array params, and blank filters', () => {
    expect(v.safeParse(ListAuditLogsQuerySchema, { limit: '0' }).success).toBe(false);
    expect(v.safeParse(ListAuditLogsQuerySchema, { limit: '101' }).success).toBe(false);
    expect(v.safeParse(ListAuditLogsQuerySchema, { limit: 'abc' }).success).toBe(false);
    expect(v.safeParse(ListAuditLogsQuerySchema, { limit: ['10', '20'] }).success).toBe(false);
    expect(v.safeParse(ListAuditLogsQuerySchema, { cursor: 'not-a-uuid' }).success).toBe(false);
    expect(v.safeParse(ListAuditLogsQuerySchema, { action: '   ' }).success).toBe(false);
  });
});
