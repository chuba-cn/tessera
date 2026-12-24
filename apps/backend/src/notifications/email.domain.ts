import { Context, type Effect, Schema } from 'effect';
import type { EmailTemplatePayload } from './templates';

export const EMAIL_QUEUE_NAME = 'notifications-email';

export type EmailSenderRole = 'noreply' | 'security' | 'billing' | 'info';

export interface EmailJobData {
  readonly to: string;
  readonly from?: string;
  readonly sender?: EmailSenderRole;
  readonly payload: EmailTemplatePayload;
}

export class EmailDeliveryError extends Schema.TaggedError<EmailDeliveryError>()(
  'EmailDeliveryError',
  {
    provider: Schema.NonEmptyString,
    message: Schema.String,
  },
) {}

export class EmailGateway extends Context.Service<
  EmailGateway,
  {
    readonly send: (params: {
      to: string;
      from?: string;
      replyTo?: string;
      subject: string;
      html: string;
      text: string;
    }) => Effect.Effect<{ messageId: string }, EmailDeliveryError>;
  }
>()('notifications/EmailGateway') {}
