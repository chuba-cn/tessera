import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Sentry from '@sentry/nestjs';
import { type Job, UnrecoverableError } from 'bullmq';
import { Effect, Layer } from 'effect';
import nodemailer, { type Transporter } from 'nodemailer';
import { Resend } from 'resend';
import type { EnvConfig } from '../config/env.schema';
import {
  EMAIL_QUEUE_NAME,
  EmailDeliveryError,
  EmailGateway,
  type EmailJobData,
} from './email.domain';
import { type RenderedEmail, renderEmailTemplate, type SupportContact } from './templates';

@Processor(EMAIL_QUEUE_NAME)
export class EmailProcessor extends WorkerHost implements OnApplicationShutdown {
  private readonly logger = new Logger(EmailProcessor.name);
  private readonly gatewayLayer: Layer.Layer<EmailGateway>;
  private readonly smtpTransport?: Transporter;
  private readonly supportContact: SupportContact;

  constructor(configService: ConfigService<EnvConfig, true>) {
    super();
    const apiKey = configService.get('RESEND_API_KEY', { infer: true });
    const smtpUrl = configService.get('SMTP_URL', { infer: true });
    const from = configService.get('EMAIL_FROM', { infer: true });
    const deployEnv = configService.get('DEPLOY_ENV', { infer: true });
    this.supportContact = {
      email: configService.get('SUPPORT_EMAIL', { infer: true }),
      phone: configService.get('SUPPORT_PHONE', { infer: true }),
    };

    if (apiKey) {
      const resend = new Resend(apiKey);
      this.gatewayLayer = Layer.succeed(
        EmailGateway,
        EmailGateway.of({
          send: ({ to, from: customFrom, replyTo, subject, html, text }) =>
            Effect.tryPromise({
              try: async () => {
                const { data, error } = await resend.emails.send({
                  from: customFrom ?? from,
                  to,
                  ...(replyTo ? { replyTo } : {}),
                  subject,
                  html,
                  text,
                });
                if (error || !data) {
                  throw new Error(error?.message ?? 'Resend returned no message id');
                }
                return { messageId: data.id };
              },
              catch: (cause) => {
                const reason = cause instanceof Error ? cause.message : String(cause);
                return new EmailDeliveryError({
                  provider: 'resend',
                  message: `[resend] ${reason}`,
                });
              },
            }),
        }),
      );
    } else if (smtpUrl) {
      if (deployEnv !== 'local') {
        this.logger.warn(
          `RESEND_API_KEY is unset in DEPLOY_ENV=${deployEnv}; falling back to SMTP_URL`,
        );
      }
      const transporter = nodemailer.createTransport(smtpUrl);
      this.smtpTransport = transporter;
      this.gatewayLayer = Layer.succeed(
        EmailGateway,
        EmailGateway.of({
          send: ({ to, from: customFrom, replyTo, subject, html, text }) =>
            Effect.tryPromise({
              try: async () => {
                const info = await transporter.sendMail({
                  from: customFrom ?? from,
                  to,
                  ...(replyTo ? { replyTo } : {}),
                  subject,
                  html,
                  text,
                });
                return { messageId: info.messageId };
              },
              catch: (cause) => {
                const reason = cause instanceof Error ? cause.message : String(cause);
                return new EmailDeliveryError({
                  provider: 'smtp',
                  message: `[smtp] ${reason}`,
                });
              },
            }),
        }),
      );
    } else {
      if (deployEnv !== 'local') {
        this.logger.warn(
          `RESEND_API_KEY and SMTP_URL are unset in DEPLOY_ENV=${deployEnv}; outbound emails will be dropped`,
        );
      }
      this.gatewayLayer = Layer.succeed(
        EmailGateway,
        EmailGateway.of({
          send: ({ subject }) =>
            Effect.sync(() => {
              this.logger.log(
                `[dev-email] RESEND_API_KEY and SMTP_URL unset; skipped sending "${subject}"`,
              );
              return { messageId: `dev-${Date.now()}` };
            }),
        }),
      );
    }
  }

  onApplicationShutdown() {
    this.smtpTransport?.close();
  }

  async process(job: Job<EmailJobData>): Promise<{ messageId: string }> {
    let rendered: RenderedEmail;
    try {
      rendered = renderEmailTemplate(job.data.payload, this.supportContact);
    } catch (error) {
      // Malformed template payloads (e.g. invalid CTA URL scheme) will never succeed on retry.
      throw new UnrecoverableError(error instanceof Error ? error.message : String(error));
    }

    const isWhiteLabeled =
      job.data.payload.template === 'candidate-assessment-invite' &&
      job.data.payload.branding?.hidePlatformBadge === true;
    const replyTo = isWhiteLabeled ? undefined : this.supportContact.email;

    const program = Effect.gen(function* () {
      const gateway = yield* EmailGateway;
      return yield* gateway.send({
        to: job.data.to,
        from: job.data.from,
        replyTo,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      });
    });

    // Reject on delivery failure so BullMQ's exponential-backoff retry policy triggers automatically.
    return Effect.runPromise(program.pipe(Effect.provide(this.gatewayLayer)));
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<EmailJobData> | undefined, err: Error) {
    const attemptsMade = job?.attemptsMade ?? 0;
    const maxAttempts = job?.opts.attempts ?? 1;
    this.logger.error(
      `Email job ${job?.id ?? 'unknown'} (${job?.data.payload.template ?? 'unknown'}) failed attempt ${attemptsMade}/${maxAttempts}: ${err.message}`,
    );
    if (err instanceof UnrecoverableError || attemptsMade >= maxAttempts || !job) {
      Sentry.captureException(err, {
        tags: {
          queue: EMAIL_QUEUE_NAME,
          template: job?.data.payload.template ?? 'unknown',
        },
      });
    }
  }
}
