import {
  escapeHtml,
  renderEmailTemplate,
  sanitizeActionUrl,
  sanitizeHeaderValue,
} from './templates';

describe('email templates', () => {
  it('escapes HTML special characters to prevent injection', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;',
    );
  });

  it('allows only http: and https: CTA URLs and rejects javascript:/data: protocols', () => {
    expect(sanitizeActionUrl('https://app.tessera.test/verify?t=1')).toBe(
      'https://app.tessera.test/verify?t=1',
    );
    expect(sanitizeActionUrl('http://localhost:5173/accept?id=1')).toBe(
      'http://localhost:5173/accept?id=1',
    );
    expect(() => sanitizeActionUrl('javascript:alert(1)')).toThrow(/Disallowed/);
    expect(() => sanitizeActionUrl('data:text/html,<script>alert(1)</script>')).toThrow(
      /Disallowed/,
    );
    expect(() => sanitizeActionUrl('not a url')).toThrow(/Invalid/);
  });

  it('strips CRLF and control characters from header values and subjects', () => {
    expect(sanitizeHeaderValue('Acme\r\nBcc: evil@attacker.test')).toBe(
      'Acme Bcc: evil@attacker.test',
    );

    const rendered = renderEmailTemplate({
      template: 'org-invitation',
      organizationName: 'Acme\r\nBcc: evil@attacker.test',
      inviterName: 'Ada',
      role: 'recruiter',
      acceptUrl: 'https://app.tessera.test/accept?id=inv-1',
    });
    expect(rendered.subject).not.toMatch(/[\r\n]/);
  });

  it('renders email-verification and password-reset templates safely', () => {
    const verify = renderEmailTemplate({
      template: 'email-verification',
      recipientName: 'Ada <Admin>',
      verifyUrl: 'https://app.tessera.test/verify?token=abc',
    });
    expect(verify.subject).toContain('Verify');
    expect(verify.html).toContain('Ada &lt;Admin&gt;');
    expect(verify.html).toContain('https://app.tessera.test/verify?token=abc');

    const reset = renderEmailTemplate({
      template: 'password-reset',
      recipientName: 'Ada',
      resetUrl: 'https://app.tessera.test/reset?token=xyz',
    });
    expect(reset.subject).toContain('Reset');
    expect(reset.html).toContain('https://app.tessera.test/reset?token=xyz');
    expect(reset.text).toContain('https://app.tessera.test/reset?token=xyz');
  });

  it('escapes untrusted org and inviter names inside org-invitation HTML', () => {
    const rendered = renderEmailTemplate({
      template: 'org-invitation',
      organizationName: 'Acme <b>Corp</b>',
      inviterName: '<img src=x onerror=alert(1)>',
      role: 'recruiter',
      acceptUrl: 'https://app.tessera.test/accept?id=inv-1',
    });

    expect(rendered.html).toContain('Acme &lt;b&gt;Corp&lt;/b&gt;');
    expect(rendered.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(rendered.html).not.toContain('<img');
  });

  it('renders 2FA OTP code in both HTML and plain text', () => {
    const rendered = renderEmailTemplate({
      template: 'two-factor-otp',
      recipientName: 'Ada',
      otpCode: '482910',
    });

    expect(rendered.subject).toContain('verification code');
    expect(rendered.html).toContain('482910');
    expect(rendered.text).toContain('482910');
  });

  it('sanitizes invalid brand colors and non-HTTPS logo URLs on candidate invites', () => {
    const rendered = renderEmailTemplate({
      template: 'candidate-assessment-invite',
      organizationName: 'Acme Corp',
      candidateName: 'Chuba',
      inviteUrl: 'https://assessments.acme.com/start/abc',
      expiresAtIso: '2026-12-31T00:00:00.000Z',
      branding: {
        companyName: 'Acme',
        logoUrl: 'javascript:alert(1)',
        primaryColor: 'red;background:url(evil)',
        accentColor: '#2563EB',
        hidePlatformBadge: true,
      },
    });

    expect(rendered.html).toContain('#1F4E4A');
    expect(rendered.html).toContain('#2563EB');
    expect(rendered.html).not.toContain('javascript:');
    expect(rendered.html).not.toContain('Powered by Tessera');
  });

  it('renders configurable support email and phone in footer and suppresses them when white-labeled', () => {
    const support = { email: 'support@example.com', phone: '+14155550199' };

    const standard = renderEmailTemplate(
      {
        template: 'two-factor-otp',
        recipientName: 'Ada',
        otpCode: '482910',
      },
      support,
    );
    expect(standard.html).toContain('mailto:support@example.com');
    expect(standard.html).toContain('tel:+14155550199');
    expect(standard.text).toContain('support@example.com | +14155550199');

    const whiteLabeled = renderEmailTemplate(
      {
        template: 'candidate-assessment-invite',
        organizationName: 'Acme Corp',
        candidateName: 'Chuba',
        inviteUrl: 'https://assessments.acme.com/start/abc',
        expiresAtIso: '2026-12-31T00:00:00.000Z',
        branding: { hidePlatformBadge: true },
      },
      support,
    );
    expect(whiteLabeled.html).not.toContain('support@example.com');
    expect(whiteLabeled.html).not.toContain('Tessera');
    expect(whiteLabeled.html).toContain('Acme Corp');
    expect(whiteLabeled.text).not.toContain('+14155550199');
  });
});
