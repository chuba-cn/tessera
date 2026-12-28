import { Module } from '@nestjs/common';
import { EntitlementsModule } from '../entitlements';
import { SsoController } from './sso.controller';
import { SsoService } from './sso.service';

@Module({
  imports: [EntitlementsModule],
  controllers: [SsoController],
  providers: [SsoService],
  exports: [SsoService],
})
export class SsoModule {}
