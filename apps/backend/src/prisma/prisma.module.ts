import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { TenantScopedService } from './tenant-scoped.service';

@Global()
@Module({
  providers: [PrismaService, TenantScopedService],
  exports: [PrismaService, TenantScopedService],
})
export class PrismaModule {}
