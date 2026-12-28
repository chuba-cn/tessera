import * as v from 'valibot';
import { DEFAULT_ACCENT_COLOR, DEFAULT_PRIMARY_COLOR } from './branding.domain';

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

function isSafeHttpsLogoUrl(value: string): boolean {
  // WHATWG URL parsing strips tabs/CR/LF and percent-encodes control chars instead of rejecting.
  if (/\p{Cc}|\s/u.test(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.length > 0 &&
      parsed.username === '' &&
      parsed.password === ''
    );
  } catch {
    return false;
  }
}

export const OrgIdParamSchema = v.pipe(
  v.string('orgId must be a string'),
  v.trim(),
  v.minLength(1, 'orgId must not be empty'),
  v.maxLength(128, 'orgId must be at most 128 characters'),
);

export const UpsertOrgBrandingSchema = v.object({
  companyName: v.optional(
    v.nullable(
      v.pipe(
        v.string(),
        v.trim(),
        v.minLength(1, 'companyName must not be empty'),
        v.maxLength(120, 'companyName must be at most 120 characters'),
      ),
    ),
  ),
  logoUrl: v.optional(
    v.nullable(
      v.pipe(
        v.string(),
        v.trim(),
        v.maxLength(500, 'logoUrl must be at most 500 characters'),
        v.url('logoUrl must be a valid URL'),
        v.check(isSafeHttpsLogoUrl, 'logoUrl must use https://'),
      ),
    ),
  ),
  primaryColor: v.optional(
    v.pipe(
      v.string(),
      v.trim(),
      v.regex(HEX_COLOR_REGEX, 'primaryColor must be a 6-digit hex color (e.g. #1F4E4A)'),
    ),
    DEFAULT_PRIMARY_COLOR,
  ),
  accentColor: v.optional(
    v.pipe(
      v.string(),
      v.trim(),
      v.regex(HEX_COLOR_REGEX, 'accentColor must be a 6-digit hex color (e.g. #C46B4E)'),
    ),
    DEFAULT_ACCENT_COLOR,
  ),
  welcomeMessage: v.optional(
    v.nullable(
      v.pipe(
        v.string(),
        v.trim(),
        v.minLength(1, 'welcomeMessage must not be empty'),
        v.maxLength(1000, 'welcomeMessage must be at most 1000 characters'),
      ),
    ),
  ),
  completionMessage: v.optional(
    v.nullable(
      v.pipe(
        v.string(),
        v.trim(),
        v.minLength(1, 'completionMessage must not be empty'),
        v.maxLength(1000, 'completionMessage must be at most 1000 characters'),
      ),
    ),
  ),
  hidePlatformBadge: v.optional(v.boolean(), false),
});

export const OrgBrandingResponseSchema = v.object({
  orgId: v.string(),
  isCustom: v.boolean(),
  companyName: v.nullable(v.string()),
  logoUrl: v.nullable(v.string()),
  primaryColor: v.string(),
  accentColor: v.string(),
  welcomeMessage: v.nullable(v.string()),
  completionMessage: v.nullable(v.string()),
  hidePlatformBadge: v.boolean(),
  updatedAt: v.nullable(v.pipe(v.string(), v.isoTimestamp())),
});

export type UpsertOrgBrandingDto = v.InferInput<typeof UpsertOrgBrandingSchema>;
export type UpsertOrgBrandingOutput = v.InferOutput<typeof UpsertOrgBrandingSchema>;
