import { Module } from '@nestjs/common';
import { ThrottlerRedisStorage } from './throttler-redis.storage';

@Module({
  providers: [ThrottlerRedisStorage],
  exports: [ThrottlerRedisStorage],
})
export class ThrottlerStorageModule {}
