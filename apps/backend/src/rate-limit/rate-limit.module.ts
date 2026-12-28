import { Global, Module } from '@nestjs/common';
import { GcraRedisStore } from './gcra-redis.store';
import { IdentityRateLimitInterceptor } from './identity-rate-limit.interceptor';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimitService } from './rate-limit.service';

@Global()
@Module({
  providers: [GcraRedisStore, RateLimitService, RateLimitGuard, IdentityRateLimitInterceptor],
  exports: [RateLimitService, RateLimitGuard, IdentityRateLimitInterceptor],
})
export class RateLimitModule {}
