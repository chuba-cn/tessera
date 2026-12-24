import { ExecutionContext } from '@nestjs/common';
import { WideEventService } from '../wide-event/wide-event.service';
import { AppThrottlerGuard } from './app-throttler.guard';

function fakeWideEventService(): WideEventService & { enrich: jest.Mock } {
  return { enrich: jest.fn() } as unknown as WideEventService & { enrich: jest.Mock };
}

describe('AppThrottlerGuard', () => {
  it('enriches the wide event with rateLimited: true before throwing', async () => {
    const wideEvent = fakeWideEventService();
    // Constructing directly with fake args, bypassing Nest DI, is deliberate here. Only
    // throwThrottlingException's own behavior is under test.
    const guard = new AppThrottlerGuard({} as never, {} as never, {} as never, wideEvent);

    await expect(
      // @ts-expect-error: throwThrottlingException is protected; this test calls it directly
      // to verify what it does, the same way the parent class's own tests would.
      guard.throwThrottlingException({} as ExecutionContext, {} as never),
    ).rejects.toThrow();

    expect(wideEvent.enrich).toHaveBeenCalledWith({ rateLimited: true });
  });

  it('tracks by CF-Connecting-IP when Cloudflare set it, not the proxy peer address', async () => {
    const wideEvent = fakeWideEventService();
    const guard = new AppThrottlerGuard({} as never, {} as never, {} as never, wideEvent);
    const req = { ip: '10.0.0.1', headers: { 'cf-connecting-ip': '203.0.113.7' } };

    // @ts-expect-error: getTracker is protected; this test calls it directly, the same reason
    // throwThrottlingException is called directly above.
    const tracker = await guard.getTracker(req);

    expect(tracker).toBe('203.0.113.7');
  });

  it('falls back to req.ip when there is no CF-Connecting-IP header, e.g. local dev with no Cloudflare in front', async () => {
    const wideEvent = fakeWideEventService();
    const guard = new AppThrottlerGuard({} as never, {} as never, {} as never, wideEvent);
    const req = { ip: '127.0.0.1', headers: {} };

    // @ts-expect-error: getTracker is protected, called directly for the same reason as above.
    const tracker = await guard.getTracker(req);

    expect(tracker).toBe('127.0.0.1');
  });
});
