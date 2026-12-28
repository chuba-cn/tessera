import { Global, Module } from '@nestjs/common';
import { WideEventService } from './wide-event.service';

@Global()
@Module({
  providers: [WideEventService],
  exports: [WideEventService],
})
export class WideEventModule {}
