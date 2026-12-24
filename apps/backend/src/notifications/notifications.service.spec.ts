import type { Queue } from 'bullmq';
import type { EmailJobData } from './email.domain';
import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  it('enqueues email jobs with exponential backoff, retention policies, and optional jobId/from', async () => {
    const add = jest.fn().mockResolvedValue(undefined);
    const service = new NotificationsService({ add } as unknown as Queue<EmailJobData>);

    await service.enqueueEmail(
      'ada@acme.test',
      {
        template: 'two-factor-otp',
        recipientName: 'Ada',
        otpCode: '123456',
      },
      { jobId: 'otp-1', from: 'Acme <auth@acme.com>' },
    );

    expect(add).toHaveBeenCalledWith(
      'two-factor-otp',
      {
        to: 'ada@acme.test',
        from: 'Acme <auth@acme.com>',
        payload: { template: 'two-factor-otp', recipientName: 'Ada', otpCode: '123456' },
      },
      {
        jobId: 'otp-1',
        attempts: 5,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: { age: 3_600, count: 1_000 },
        removeOnFail: { age: 604_800 },
      },
    );
  });

  it('rejects header-injection characters in `to` or `from` before touching Redis', async () => {
    const add = jest.fn();
    const service = new NotificationsService({ add } as unknown as Queue<EmailJobData>);

    await expect(
      service.enqueueEmail('ada@acme.test\r\nBcc: evil@attacker.test', {
        template: 'two-factor-otp',
        recipientName: 'Ada',
        otpCode: '123456',
      }),
    ).rejects.toThrow(/Invalid email address/);

    await expect(
      service.enqueueEmail(
        'ada@acme.test',
        { template: 'two-factor-otp', recipientName: 'Ada', otpCode: '123456' },
        { from: 'bad\nfrom@acme.com' },
      ),
    ).rejects.toThrow(/Invalid email address/);

    await expect(
      service.enqueueEmail('ada@acme.test,other@acme.test', {
        template: 'two-factor-otp',
        recipientName: 'Ada',
        otpCode: '123456',
      }),
    ).rejects.toThrow(/Invalid email address/);

    expect(add).not.toHaveBeenCalled();
  });

  it('forwards optional sender role into the BullMQ job payload', async () => {
    const add = jest.fn().mockResolvedValue(undefined);
    const service = new NotificationsService({ add } as unknown as Queue<EmailJobData>);

    await service.enqueueEmail(
      'finance@acme.test',
      {
        template: 'email-verification',
        recipientName: 'Ada',
        verifyUrl: 'https://app.example.com/verify?t=1',
      },
      { sender: 'billing' },
    );

    expect(add).toHaveBeenCalledWith(
      'email-verification',
      expect.objectContaining({
        to: 'finance@acme.test',
        sender: 'billing',
      }),
      expect.any(Object),
    );
  });
});
