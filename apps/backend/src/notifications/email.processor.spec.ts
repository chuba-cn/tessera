import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import * as Sentry from '@sentry/nestjs';
import { type Job, UnrecoverableError } from 'bullmq';
import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import type { EnvConfig } from '../config/env.schema';
import type { EmailJobData } from './email.domain';
import { EmailProcessor } from './email.processor';

jest.mock('@sentry/nestjs', () => ({
  captureException: jest.fn(),
}));

const mockSendMail = jest.fn();
const mockClose = jest.fn();
jest.mock('nodemailer', () => ({
  __esModule: true,
  default: {
    createTransport: jest.fn(() => ({
      sendMail: mockSendMail,
      close: mockClose,
    })),
  },
}));

const mockResendSend = jest.fn();
jest.mock('resend', () => ({
  Resend: jest.fn(() => ({
    emails: { send: mockResendSend },
  })),
}));

function makeConfig(overrides: Partial<EnvConfig>): ConfigService<EnvConfig, true> {
  const values: Record<string, unknown> = {
    RESEND_API_KEY: undefined,
    SMTP_URL: undefined,
    EMAIL_FROM: 'Tessera <no-reply@tessera.local>',
    SUPPORT_EMAIL: undefined,
    SUPPORT_PHONE: undefined,
    DEPLOY_ENV: 'local',
    ...overrides,
  };
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService<EnvConfig, true>;
}

function makeJob(overrides?: Partial<Job<EmailJobData>>): Job<EmailJobData> {
  return {
    id: 'job-1',
    attemptsMade: 1,
    opts: { attempts: 5 },
    data: {
      to: 'ada@acme.test',
      payload: {
        template: 'two-factor-otp',
        recipientName: 'Ada',
        otpCode: '123456',
      },
    },
    ...overrides,
  } as Job<EmailJobData>;
}

describe('EmailProcessor', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses the safe no-op fallback when neither RESEND_API_KEY nor SMTP_URL is set', async () => {
    const processor = new EmailProcessor(makeConfig({}));
    const result = await processor.process(makeJob());
    expect(result.messageId).toMatch(/^dev-\d+$/);
  });

  it('sends via SMTP (Mailpit) when SMTP_URL is set, honors custom from, and closes on shutdown', async () => {
    mockSendMail.mockResolvedValueOnce({ messageId: '<mailpit-1@localhost>' });
    const processor = new EmailProcessor(
      makeConfig({
        SMTP_URL: 'smtp://localhost:1025',
        SUPPORT_EMAIL: 'support@example.com',
        SUPPORT_PHONE: '+14155550199',
      }),
    );

    expect(nodemailer.createTransport).toHaveBeenCalledWith('smtp://localhost:1025');

    const result = await processor.process(
      makeJob({
        data: {
          to: 'ada@acme.test',
          from: 'Acme <assessments@acme.com>',
          payload: { template: 'two-factor-otp', recipientName: 'Ada', otpCode: '654321' },
        },
      }),
    );

    expect(result).toEqual({ messageId: '<mailpit-1@localhost>' });
    expect(mockSendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Acme <assessments@acme.com>',
        to: 'ada@acme.test',
        replyTo: 'support@example.com',
        subject: 'Your Tessera verification code',
      }),
    );

    processor.onApplicationShutdown();
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it('rethrows a populated error message when SMTP delivery fails so BullMQ retries', async () => {
    mockSendMail.mockRejectedValueOnce(new Error('ECONNREFUSED 127.0.0.1:1025'));
    const processor = new EmailProcessor(makeConfig({ SMTP_URL: 'smtp://localhost:1025' }));

    await expect(processor.process(makeJob())).rejects.toThrow(
      /\[smtp\] ECONNREFUSED 127\.0\.0\.1:1025/,
    );
  });

  it('sends via Resend when RESEND_API_KEY is set and rethrows provider errors', async () => {
    mockResendSend.mockResolvedValueOnce({ data: { id: 're_123' }, error: null });
    const processor = new EmailProcessor(makeConfig({ RESEND_API_KEY: 're_live_key' }));

    expect(Resend).toHaveBeenCalledWith('re_live_key');
    await expect(processor.process(makeJob())).resolves.toEqual({ messageId: 're_123' });

    mockResendSend.mockResolvedValueOnce({ data: null, error: { message: 'rate limited' } });
    await expect(processor.process(makeJob())).rejects.toThrow(/\[resend\] rate limited/);
  });

  it('throws UnrecoverableError on disallowed CTA URL protocol so BullMQ does not retry', async () => {
    const processor = new EmailProcessor(makeConfig({}));
    const badJob = makeJob({
      data: {
        to: 'ada@acme.test',
        payload: {
          template: 'password-reset',
          recipientName: 'Ada',
          resetUrl: 'javascript:alert(1)',
        },
      },
    });

    await expect(processor.process(badJob)).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('captures Sentry exception only on the final retry attempt', () => {
    const processor = new EmailProcessor(makeConfig({}));
    const err = new Error('[resend] 503');

    processor.onFailed(makeJob({ attemptsMade: 1, opts: { attempts: 5 } }), err);
    expect(Sentry.captureException).not.toHaveBeenCalled();

    processor.onFailed(makeJob({ attemptsMade: 5, opts: { attempts: 5 } }), err);
    expect(Sentry.captureException).toHaveBeenCalledWith(
      err,
      expect.objectContaining({
        tags: { queue: 'notifications-email', template: 'two-factor-otp' },
      }),
    );
  });

  it('captures Sentry exception immediately on UnrecoverableError even on attempt 1 of 5', () => {
    const processor = new EmailProcessor(makeConfig({}));
    const err = new UnrecoverableError('Disallowed email action URL protocol');

    processor.onFailed(makeJob({ attemptsMade: 1, opts: { attempts: 5 } }), err);
    expect(Sentry.captureException).toHaveBeenCalledWith(
      err,
      expect.objectContaining({
        tags: { queue: 'notifications-email', template: 'two-factor-otp' },
      }),
    );
  });

  it('suppresses Tessera replyTo header on white-labeled candidate invites', async () => {
    mockSendMail.mockResolvedValueOnce({ messageId: '<mailpit-wl@localhost>' });
    const processor = new EmailProcessor(
      makeConfig({
        SMTP_URL: 'smtp://localhost:1025',
        SUPPORT_EMAIL: 'support@example.com',
      }),
    );

    await processor.process(
      makeJob({
        data: {
          to: 'candidate@example.com',
          payload: {
            template: 'candidate-assessment-invite',
            organizationName: 'Acme Corp',
            candidateName: 'Chuba',
            inviteUrl: 'https://assessments.acme.com/start/abc',
            expiresAtIso: '2026-12-31T00:00:00.000Z',
            branding: { hidePlatformBadge: true },
          },
        },
      }),
    );

    const sentPayload = mockSendMail.mock.calls[0][0] as Record<string, unknown>;
    expect(sentPayload).not.toHaveProperty('replyTo');
  });

  it('logs a startup warning when RESEND_API_KEY is unset outside local DEPLOY_ENV', () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    new EmailProcessor(makeConfig({ DEPLOY_ENV: 'staging' }));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('DEPLOY_ENV=staging'));
    warnSpy.mockRestore();
  });
});
