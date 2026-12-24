import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { EMAIL_QUEUE_NAME, type EmailJobData, type EmailSenderRole } from './email.domain';
import type { EmailTemplatePayload } from './templates';

const CRLF_OR_CONTROL_REGEX = /\p{Cc}/u;
const MULTI_RECIPIENT_OR_SPACE_REGEX = /[\s,;]/;

function assertSafeEmailAddress(field: 'to' | 'from', value: string): void {
  if (!value.includes('@') || CRLF_OR_CONTROL_REGEX.test(value)) {
    throw new Error(`Invalid email address for "${field}"`);
  }
  if (field === 'to' && MULTI_RECIPIENT_OR_SPACE_REGEX.test(value)) {
    throw new Error(`Invalid email address for "${field}"`);
  }
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectQueue(EMAIL_QUEUE_NAME)
    private readonly emailQueue: Queue<EmailJobData>,
  ) {}

  async enqueueEmail(
    to: string,
    payload: EmailTemplatePayload,
    options?: { jobId?: string; from?: string; sender?: EmailSenderRole },
  ): Promise<void> {
    assertSafeEmailAddress('to', to);
    if (options?.from !== undefined) {
      assertSafeEmailAddress('from', options.from);
    }

    await this.emailQueue.add(
      payload.template,
      { to, from: options?.from, sender: options?.sender, payload },
      {
        jobId: options?.jobId,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: { age: 3_600, count: 1_000 },
        removeOnFail: { age: 604_800 },
      },
    );
  }
}
