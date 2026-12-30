import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from './prisma.service';

@Injectable()
export class TenantScopedService {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(
    orgId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    options?: { readonly maxWait?: number; readonly timeout?: number },
  ): Promise<T> {
    // A reused pooled connection's leftover GUC resets to '' (not NULL) after commit, per
    // docs/adrs/0004-multi-tenant-isolation.md - that's only safe because no real orgId is ever
    // the empty string. Accepting '' here would write a row every unscoped connection can read.
    if (!orgId.trim()) {
      throw new Error('TenantScopedService.run() requires a non-empty orgId');
    }

    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_org_id', ${orgId}, true)`;
        return fn(tx);
      },
      { maxWait: options?.maxWait ?? 2000, timeout: options?.timeout ?? 5000 },
    );
  }
}
