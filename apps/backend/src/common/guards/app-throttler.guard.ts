import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type {
  ThrottlerLimitDetail,
  ThrottlerModuleOptions,
  ThrottlerStorage,
} from '@nestjs/throttler';
import { InjectThrottlerOptions, InjectThrottlerStorage, ThrottlerGuard } from '@nestjs/throttler';
import { WideEventService } from '../wide-event/wide-event.service';

@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    private readonly wideEvent: WideEventService,
  ) {
    super(options, storageService, reflector);
  }

  protected async throwThrottlingException(
    context: ExecutionContext,
    throttlerLimitDetail: ThrottlerLimitDetail,
  ): Promise<void> {
    this.wideEvent.enrich({ rateLimited: true });
    return super.throwThrottlingException(context, throttlerLimitDetail);
  }

  // The default tracker is req.ip, which is the peer address of whoever connected directly to
  // this process. In production that's Railway's own proxy, not the real candidate or client -
  // Express doesn't trust X-Forwarded-For unless told to, and even if it did, correctly counting
  // how many proxy hops sit between Cloudflare and this container is fragile and app-specific.
  // Cloudflare sets CF-Connecting-IP to the real original client IP itself, before anything else
  // touches the request, so reading it directly sidesteps guessing a hop count entirely. Locally
  // and in CI, where there's no Cloudflare in front, this header is simply absent and req.ip (the
  // real peer address in that environment) is used instead.
  protected async getTracker(req: Record<string, unknown>): Promise<string> {
    const headers = req.headers as Record<string, string | string[] | undefined> | undefined;
    const cfConnectingIp = headers?.['cf-connecting-ip'];
    if (typeof cfConnectingIp === 'string' && cfConnectingIp.length > 0) {
      return cfConnectingIp;
    }
    return super.getTracker(req);
  }
}
