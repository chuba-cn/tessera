import {
  ForbiddenException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Effect } from 'effect';
import { runEffect } from '../common/effect/run-effect';
import { WideEventService } from '../common/wide-event/wide-event.service';
import { TenantScopedService } from '../prisma/tenant-scoped.service';
import { EntitlementError, OrgEntitlementDomain } from './domain';
import {
  assertFeatureEnabled,
  getOrgEntitlement,
  upsertOrgEntitlement,
} from './entitlements.programs';
import {
  makeLiveEntitlementsRepositoryLayer,
  UpsertEntitlementInput,
} from './entitlements.repository';

function mapEntitlementError(error: EntitlementError): HttpException {
  switch (error._tag) {
    case 'EntitlementNotFoundError':
      return new NotFoundException(`No entitlement configured for org ${error.orgId}`);
    case 'FeatureNotEnabledError':
      return new ForbiddenException(
        `Feature "${error.feature}" not enabled for org "${error.orgId}"`,
      );
    case 'EntitlementCorruptDataError':
      return new InternalServerErrorException(
        `Stored entitlement data for org "${error.orgId}" failed validation`,
      );
    case 'EntitlementStoreError':
      return new InternalServerErrorException(
        `Entitlement storage error during ${error.operation}`,
      );
  }
}

@Injectable()
export class EntitlementsService {
  private readonly repoLayer: ReturnType<typeof makeLiveEntitlementsRepositoryLayer>;

  constructor(
    tenantScoped: TenantScopedService,
    private readonly wideEvent: WideEventService,
  ) {
    this.repoLayer = makeLiveEntitlementsRepositoryLayer(tenantScoped);
  }

  async getForOrg(orgId: string): Promise<OrgEntitlementDomain> {
    this.wideEvent.enrich({ org: { id: orgId } });
    const entitlement = await runEffect(
      getOrgEntitlement(orgId).pipe(Effect.provide(this.repoLayer)),
      mapEntitlementError,
    );
    this.wideEvent.enrich({ org: { tier: entitlement.tier } });

    return entitlement;
  }

  async upsertForOrg(orgId: string, input: UpsertEntitlementInput): Promise<OrgEntitlementDomain> {
    this.wideEvent.enrich({ org: { id: orgId, tier: input.tier } });
    return runEffect(
      upsertOrgEntitlement(orgId, input).pipe(Effect.provide(this.repoLayer)),
      mapEntitlementError,
    );
  }

  async assertFeatureEnabled(orgId: string, feature: string): Promise<OrgEntitlementDomain> {
    this.wideEvent.enrich({ org: { id: orgId } });
    const entitlement = await runEffect(
      assertFeatureEnabled(orgId, feature).pipe(Effect.provide(this.repoLayer)),
      mapEntitlementError,
    );
    this.wideEvent.enrich({ org: { tier: entitlement.tier } });
    return entitlement;
  }
}
