import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { OUTBOX_QUEUE_NAME } from './outbox.domain';
import { OutboxService } from './outbox.service';
import { OutboxRelayService } from './outbox-relay.service';

@Global()
@Module({
  imports: [BullModule.registerQueue({ name: OUTBOX_QUEUE_NAME })],
  providers: [OutboxService, OutboxRelayService],
  exports: [OutboxService],
})
export class OutboxModule {}
