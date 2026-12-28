import * as v from 'valibot';
import { UpsertOrgBrandingSchema } from './schemas';

describe('branding Valibot schemas', () => {
  it('applies default brand colors and hidePlatformBadge: false', () => {
    const parsed = v.parse(UpsertOrgBrandingSchema, { companyName: '  Acme Corp  ' });
    expect(parsed).toEqual({
      companyName: 'Acme Corp',
      primaryColor: '#1F4E4A',
      accentColor: '#C46B4E',
      hidePlatformBadge: false,
    });
  });

  it('rejects invalid hex colors, credentialed/non-https logo URLs, and blank message strings', () => {
    expect(
      v.safeParse(UpsertOrgBrandingSchema, { primaryColor: 'red;background:url(evil)' }).success,
    ).toBe(false);
    expect(v.safeParse(UpsertOrgBrandingSchema, { accentColor: '#FFF' }).success).toBe(false);
    expect(
      v.safeParse(UpsertOrgBrandingSchema, { logoUrl: 'http://cdn.acme.com/logo.png' }).success,
    ).toBe(false);
    expect(
      v.safeParse(UpsertOrgBrandingSchema, { logoUrl: 'https://user:pass@cdn.acme.com/logo.png' })
        .success,
    ).toBe(false);
    expect(v.safeParse(UpsertOrgBrandingSchema, { logoUrl: 'javascript:alert(1)' }).success).toBe(
      false,
    );
    expect(
      v.safeParse(UpsertOrgBrandingSchema, { logoUrl: 'data:image/png;base64,AAAA' }).success,
    ).toBe(false);
    expect(
      v.safeParse(UpsertOrgBrandingSchema, { logoUrl: 'https://cdn.acme.com/lo\r\ngo.png' })
        .success,
    ).toBe(false);
    expect(
      v.safeParse(UpsertOrgBrandingSchema, { logoUrl: 'https://cdn.acme.com/lo\tgo.png' }).success,
    ).toBe(false);
    expect(
      v.safeParse(UpsertOrgBrandingSchema, { logoUrl: 'https://cdn.acme.com/logo.png\u0000' })
        .success,
    ).toBe(false);
    expect(
      v.safeParse(UpsertOrgBrandingSchema, {
        logoUrl: `https://cdn.acme.com/${'a'.repeat(500)}.png`,
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(UpsertOrgBrandingSchema, { logoUrl: 'https://cdn.acme.com/logo.png' }).success,
    ).toBe(true);
    expect(v.safeParse(UpsertOrgBrandingSchema, { welcomeMessage: '' }).success).toBe(false);
    expect(v.safeParse(UpsertOrgBrandingSchema, { welcomeMessage: '   ' }).success).toBe(false);
    expect(v.safeParse(UpsertOrgBrandingSchema, { welcomeMessage: null }).success).toBe(true);
    expect(v.safeParse(UpsertOrgBrandingSchema, { completionMessage: '   ' }).success).toBe(false);
    expect(v.safeParse(UpsertOrgBrandingSchema, { completionMessage: null }).success).toBe(true);
  });
});
