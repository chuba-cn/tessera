export interface RenderedEmail {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export interface EmailBranding {
  readonly companyName?: string;
  readonly logoUrl?: string;
  readonly primaryColor?: string;
  readonly accentColor?: string;
  readonly hidePlatformBadge?: boolean;
}

export interface SupportContact {
  readonly email?: string;
  readonly phone?: string;
}

export type EmailTemplatePayload =
  | {
      readonly template: 'email-verification';
      readonly recipientName: string;
      readonly verifyUrl: string;
    }
  | {
      readonly template: 'password-reset';
      readonly recipientName: string;
      readonly resetUrl: string;
    }
  | {
      readonly template: 'two-factor-otp';
      readonly recipientName: string;
      readonly otpCode: string;
    }
  | {
      readonly template: 'org-invitation';
      readonly organizationName: string;
      readonly inviterName: string;
      readonly role: string;
      readonly acceptUrl: string;
    }
  | {
      readonly template: 'candidate-assessment-invite';
      readonly organizationName: string;
      readonly candidateName: string;
      readonly inviteUrl: string;
      readonly expiresAtIso: string;
      readonly branding?: EmailBranding;
    };

const SAFE_HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function sanitizeColor(color: string | undefined, fallback: string): string {
  return color && SAFE_HEX_COLOR.test(color) ? color : fallback;
}

function sanitizeLogoUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function sanitizeActionUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid email action URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Disallowed email action URL protocol: ${parsed.protocol}`);
  }
  return parsed.toString();
}

export function sanitizeHeaderValue(input: string): string {
  return input.replace(/\p{Cc}+/gu, ' ').trim();
}

export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderSupportFooterHtml(supportContact?: SupportContact): string {
  const parts: string[] = [];
  if (supportContact?.email) {
    const safeEmail = escapeHtml(sanitizeHeaderValue(supportContact.email));
    parts.push(`<a href="mailto:${safeEmail}" style="color:#1F4E4A;">${safeEmail}</a>`);
  }
  if (supportContact?.phone) {
    const safePhone = escapeHtml(sanitizeHeaderValue(supportContact.phone));
    parts.push(`<a href="tel:${safePhone}" style="color:#1F4E4A;">${safePhone}</a>`);
  }
  if (parts.length === 0) return '';
  return `<p style="text-align:center;font-size:12px;color:#777;margin-top:8px;">Need help? Contact ${parts.join(' &middot; ')}</p>`;
}

function renderSupportFooterText(supportContact?: SupportContact): string {
  const parts = [supportContact?.email, supportContact?.phone].filter(Boolean);
  return parts.length > 0 ? `\n\nNeed help? Contact ${parts.join(' | ')}` : '';
}

function wrapLayout(
  title: string,
  bodyHtml: string,
  branding?: EmailBranding,
  supportContact?: SupportContact,
): string {
  const primary = sanitizeColor(branding?.primaryColor, '#1F4E4A');
  const brandName = escapeHtml(branding?.companyName ?? 'Tessera');
  const safeLogo = sanitizeLogoUrl(branding?.logoUrl);
  const headerContent = safeLogo
    ? `<img src="${escapeHtml(safeLogo)}" alt="${brandName}" style="max-height:32px;display:block;" />`
    : brandName;
  const footer = branding?.hidePlatformBadge
    ? ''
    : `<p style="text-align:center;font-size:12px;color:#777;margin-top:16px;">Powered by Tessera</p>${renderSupportFooterHtml(supportContact)}`;

  return `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#FAF7F2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1A1A1A;">
    <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:8px;overflow:hidden;border:1px solid #E8DCC8;">
      <div style="background:${primary};padding:20px 24px;color:#FAF7F2;font-size:18px;font-weight:600;">
        ${headerContent}
      </div>
      <div style="padding:24px;line-height:1.6;">
        <h2 style="margin-top:0;color:${primary};">${escapeHtml(title)}</h2>
        ${bodyHtml}
      </div>
    </div>
    ${footer}
  </body>
</html>`;
}

function ctaButton(label: string, href: string, accentColor?: string): string {
  const safeHref = sanitizeActionUrl(href);
  const accent = sanitizeColor(accentColor, '#C46B4E');
  return `<p style="margin:24px 0;"><a href="${escapeHtml(safeHref)}" style="display:inline-block;padding:12px 20px;background:${accent};color:#FFFFFF;text-decoration:none;border-radius:6px;font-weight:600;">${escapeHtml(label)}</a></p>`;
}

export function renderEmailTemplate(
  payload: EmailTemplatePayload,
  supportContact?: SupportContact,
): RenderedEmail {
  const supportText = renderSupportFooterText(supportContact);

  switch (payload.template) {
    case 'email-verification': {
      const name = escapeHtml(payload.recipientName);
      const safeUrl = sanitizeActionUrl(payload.verifyUrl);
      return {
        subject: 'Verify your Tessera email address',
        html: wrapLayout(
          'Verify your email',
          `<p>Hi ${name},</p><p>Confirm your email address to activate your Tessera account.</p>${ctaButton('Verify Email', safeUrl)}`,
          undefined,
          supportContact,
        ),
        text: `Hi ${payload.recipientName},\n\nVerify your Tessera email: ${safeUrl}${supportText}`,
      };
    }

    case 'password-reset': {
      const name = escapeHtml(payload.recipientName);
      const safeUrl = sanitizeActionUrl(payload.resetUrl);
      return {
        subject: 'Reset your Tessera password',
        html: wrapLayout(
          'Password reset',
          `<p>Hi ${name},</p><p>Use the link below to reset your password. If you did not request this, you can safely ignore this email.</p>${ctaButton('Reset Password', safeUrl)}`,
          undefined,
          supportContact,
        ),
        text: `Hi ${payload.recipientName},\n\nReset your Tessera password: ${safeUrl}${supportText}`,
      };
    }

    case 'two-factor-otp': {
      const name = escapeHtml(payload.recipientName);
      const otp = escapeHtml(payload.otpCode);
      return {
        subject: 'Your Tessera verification code',
        html: wrapLayout(
          'Two-factor verification code',
          `<p>Hi ${name},</p><p>Enter this one-time code to finish signing in:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px;color:#1F4E4A;">${otp}</p><p>This code expires shortly and can only be used once.</p>`,
          undefined,
          supportContact,
        ),
        text: `Hi ${payload.recipientName},\n\nYour Tessera verification code is: ${payload.otpCode}${supportText}`,
      };
    }

    case 'org-invitation': {
      const org = escapeHtml(payload.organizationName);
      const inviter = escapeHtml(payload.inviterName);
      const role = escapeHtml(payload.role);
      const safeUrl = sanitizeActionUrl(payload.acceptUrl);
      return {
        subject: sanitizeHeaderValue(
          `You have been invited to join ${payload.organizationName} on Tessera`,
        ),
        html: wrapLayout(
          `Join ${payload.organizationName}`,
          `<p>${inviter} invited you to join <strong>${org}</strong> on Tessera as <strong>${role}</strong>.</p>${ctaButton('Accept Invitation', safeUrl)}`,
          undefined,
          supportContact,
        ),
        text: `${payload.inviterName} invited you to join ${payload.organizationName} on Tessera as ${payload.role}.\n\nAccept: ${safeUrl}${supportText}`,
      };
    }

    case 'candidate-assessment-invite': {
      const org = escapeHtml(payload.organizationName);
      const candidate = escapeHtml(payload.candidateName);
      const expires = escapeHtml(payload.expiresAtIso);
      const safeUrl = sanitizeActionUrl(payload.inviteUrl);
      const branding = payload.branding?.hidePlatformBadge
        ? {
            ...payload.branding,
            companyName: payload.branding.companyName ?? payload.organizationName,
          }
        : payload.branding;
      const candidateSupportText = branding?.hidePlatformBadge ? '' : supportText;
      return {
        subject: sanitizeHeaderValue(
          `${payload.organizationName} invited you to complete an assessment`,
        ),
        html: wrapLayout(
          'Assessment invitation',
          `<p>Hi ${candidate},</p><p><strong>${org}</strong> has invited you to complete an online assessment.</p>${ctaButton('Start Assessment', safeUrl, branding?.accentColor ?? branding?.primaryColor)}<p style="font-size:13px;color:#555;">This single-use link expires on ${expires}.</p>`,
          branding,
          supportContact,
        ),
        text: `Hi ${payload.candidateName},\n\n${payload.organizationName} invited you to complete an assessment: ${safeUrl}\n\nExpires: ${payload.expiresAtIso}${candidateSupportText}`,
      };
    }
  }
}
