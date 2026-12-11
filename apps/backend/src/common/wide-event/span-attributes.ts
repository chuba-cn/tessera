import { trace } from '@opentelemetry/api';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function flattenEvent(
  obj: Record<string, unknown>,
  prefix: string,
  out: Record<string, string | number | boolean>,
): void {
  for (const [key, value] of Object.entries(obj)) {
    const attrKey = `${prefix}.${key}`;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[attrKey] = value;
    } else if (isPlainObject(value)) {
      flattenEvent(value, attrKey, out);
    }
  }
}

export function attachWideEventToActiveSpan(event: Record<string, unknown>): void {
  const span = trace.getActiveSpan();
  if (!span) return;

  const attributes: Record<string, string | number | boolean> = {};
  flattenEvent(event, 'wide_event', attributes);
  span.setAttributes(attributes);
}
