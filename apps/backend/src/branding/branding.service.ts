import {
  ForbiddenException,
  type HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Effect, Layer } from 'effect';
import { AuditService } from '../audit';
import { runEffect } from '../common/effect/run-effect';
import { WideEventService } from '../common/wide-event/wide-event.service';
import { EntitlementsService } from '../entitlements';
import type { EmailBranding } from '../notifications';
import { OutboxService } from '../outbox';
import { TenantScopedService } from '../prisma/tenant-scoped.service';
import {
  type BrandingActor,
  type BrandingError,
  BrandingGateway,
  BrandingNotEntitledError,
  BrandingStoreError,
  type OrgBrandingView,
  type UpsertOrgBrandingInput,
} from './branding.domain';
import { getEmailBrandingForOrg, getOrgBranding, upsertOrgBranding } from './branding.programs';

function mapBrandingError(error: BrandingError): HttpException {
  switch (error._tag) {
    case 'BrandingNotEntitledError':
      return new ForbiddenException(
        `Custom branding is not enabled on the current plan for organization "${error.orgId}"`,
      );
    case 'BrandingStoreError':
      return new InternalServerErrorException(`Branding storage error during ${error.operation}`, {
        cause: error.cause,
      });
    default: {
      const exhaustive: never = error;
      return new InternalServerErrorException(`Unhandled branding error: ${exhaustive}`);
    }
  }
}

function toBrandingView(row: {
  orgId: string;
  companyName: string | null;
  logoUrl: string | null;
  primaryColor: string;
  accentColor: string;
  welcomeMessage: string | null;
  completionMessage: string | null;
  hidePlatformBadge: boolean;
  updatedAt: Date;
}): OrgBrandingView {
  return {
    orgId: row.orgId,
    isCustom: true,
    companyName: row.companyName,
    logoUrl: row.logoUrl,
    primaryColor: row.primaryColor,
    accentColor: row.accentColor,
    welcomeMessage: row.welcomeMessage,
    completionMessage: row.completionMessage,
    hidePlatformBadge: row.hidePlatformBadge,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class BrandingService {
  private readonly gatewayLayer: Layer.Layer<BrandingGateway>;

  constructor(
    private readonly tenantScoped: TenantScopedService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly wideEvent: WideEventService,
  ) {
    this.gatewayLayer = Layer.succeed(
      BrandingGateway,
      BrandingGateway.of({
        assertCustomBrandingEntitled: (orgId) =>
          Effect.tryPromise({
            try: async () => {
              await this.entitlements.assertFeatureEnabled(orgId, 'customBranding');
            },
            catch: (cause) => {
              if (cause instanceof ForbiddenException || cause instanceof NotFoundException) {
                return new BrandingNotEntitledError({ orgId });
              }
              return new BrandingStoreError({
                operation: 'assertCustomBrandingEntitled',
                cause,
              });
            },
          }),

        findByOrgId: (orgId) =>
          Effect.tryPromise({
            try: async () => {
              const row = await this.tenantScoped.run(orgId, (tx) =>
                tx.orgBranding.findUnique({ where: { orgId } }),
              );
              return row ? toBrandingView(row) : null;
            },
            catch: (cause) => new BrandingStoreError({ operation: 'findByOrgId', cause }),
          }),

        upsertWithAudit: (orgId, input, actor) =>
          Effect.tryPromise({
            try: () =>
              this.tenantScoped.run(orgId, async (tx) => {
                const payload = {
                  companyName: input.companyName ?? null,
                  logoUrl: input.logoUrl ?? null,
                  primaryColor: input.primaryColor,
                  accentColor: input.accentColor,
                  welcomeMessage: input.welcomeMessage ?? null,
                  completionMessage: input.completionMessage ?? null,
                  hidePlatformBadge: input.hidePlatformBadge,
                };
                const saved = await tx.orgBranding.upsert({
                  where: { orgId },
                  create: { orgId, ...payload },
                  update: payload,
                });

                const eventMetadata = {
                  primaryColor: saved.primaryColor,
                  accentColor: saved.accentColor,
                  hidePlatformBadge: saved.hidePlatformBadge,
                  hasLogo: saved.logoUrl !== null,
                };

                await this.audit.recordInTx(tx, {
                  orgId,
                  actorUserId: actor.userId,
                  actorRole: actor.role,
                  action: 'branding.updated',
                  resourceType: 'org_branding',
                  resourceId: saved.id,
                  metadata: eventMetadata,
                });

                await this.outbox.enqueueInTx(tx, {
                  orgId,
                  eventType: 'branding.updated',
                  aggregateType: 'org_branding',
                  aggregateId: saved.id,
                  payload: eventMetadata,
                });

                return toBrandingView(saved);
              }),
            catch: (cause) => new BrandingStoreError({ operation: 'upsertWithAudit', cause }),
          }),
      }),
    );
  }

  getForOrg(orgId: string): Promise<OrgBrandingView> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      getOrgBranding(orgId).pipe(Effect.provide(this.gatewayLayer)),
      mapBrandingError,
    );
  }

  upsertForOrg(
    orgId: string,
    input: UpsertOrgBrandingInput,
    actor: BrandingActor,
  ): Promise<OrgBrandingView> {
    this.wideEvent.enrich({ org: { id: orgId } });
    return runEffect(
      upsertOrgBranding(orgId, input, actor).pipe(Effect.provide(this.gatewayLayer)),
      mapBrandingError,
    );
  }

  getEmailBranding(orgId: string): Promise<EmailBranding | undefined> {
    return runEffect(
      getEmailBrandingForOrg(orgId).pipe(Effect.provide(this.gatewayLayer)),
      mapBrandingError,
    );
  }
}
