import { sso } from '@better-auth/sso';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { openAPI, organization, twoFactor } from 'better-auth/plugins';
import Redis from 'ioredis';
import { shouldEnableApiDocs } from '../common/http/docs-auth.middleware';
import type { EnvConfig } from '../config/env.schema';
import { NotificationsService } from '../notifications';
import { PrismaService } from '../prisma/prisma.service';
import { createBetterAuthRedisStorage } from './better-auth-redis.storage';
import { ac, orgRoles } from './permissions';
import {
  decryptSsoQueryResult,
  encryptSsoMutationArgs,
  parseEncryptionKey,
} from './sso-secrets.crypto';

// Safety ceilings, not plan limits. Better-Auth stops at 100 of each unless told otherwise.
const MAX_MEMBERS_PER_ORG = 5_000;
const MAX_PENDING_INVITATIONS_PER_ORG = 1_000;

function createEncryptedSsoPrisma(prisma: PrismaService, key: Buffer) {
  return prisma.$extends({
    query: {
      ssoProvider: {
        async $allOperations({ operation, args, query }) {
          const nextArgs = encryptSsoMutationArgs(operation, args, key);
          const result = await query(nextArgs);
          return decryptSsoQueryResult(result, key);
        },
      },
    },
  });
}

function createBetterAuth(
  prisma: PrismaService,
  redis: Redis,
  configService: ConfigService<EnvConfig, true>,
  notifications: NotificationsService,
  logger: Logger,
) {
  const googleClientId = configService.get('GOOGLE_CLIENT_ID', { infer: true });
  const googleClientSecret = configService.get('GOOGLE_CLIENT_SECRET', {
    infer: true,
  });
  const microsoftClientId = configService.get('MICROSOFT_CLIENT_ID', {
    infer: true,
  });
  const microsoftClientSecret = configService.get('MICROSOFT_CLIENT_SECRET', {
    infer: true,
  });
  const githubClientId = configService.get('GITHUB_CLIENT_ID', { infer: true });
  const githubClientSecret = configService.get('GITHUB_CLIENT_SECRET', {
    infer: true,
  });
  const ssoEncryptionKey = parseEncryptionKey(
    configService.get('SSO_ENCRYPTION_KEY', { infer: true }),
  );
  const trustedOidcOrigins = configService.get('SSO_TRUSTED_OIDC_ORIGINS', {
    infer: true,
  });
  const encryptedPrisma = createEncryptedSsoPrisma(prisma, ssoEncryptionKey);

  return betterAuth({
    appName: 'Tessera',
    secret: configService.get('BETTER_AUTH_SECRET', { infer: true }),
    baseURL: configService.get('BETTER_AUTH_URL', { infer: true }),
    basePath: '/api/auth',
    // Return SSO_TRUSTED_OIDC_ORIGINS only for in-process context (request === undefined) so
    // OIDC discovery works without granting IdP origins CSRF or redirect trust on HTTP requests.
    ...(trustedOidcOrigins.length > 0
      ? {
          trustedOrigins: (request) => (request ? [] : trustedOidcOrigins),
        }
      : {}),
    database: prismaAdapter(encryptedPrisma, {
      provider: 'postgresql',
    }),
    emailAndPassword: {
      enabled: true,
      sendResetPassword: async ({ user, url }) => {
        await notifications.enqueueEmail(user.email, {
          template: 'password-reset',
          recipientName: user.name.trim() || 'there',
          resetUrl: url,
        });
      },
    },
    emailVerification: {
      sendVerificationEmail: async ({ user, url }) => {
        await notifications.enqueueEmail(user.email, {
          template: 'email-verification',
          recipientName: user.name.trim() || 'there',
          verifyUrl: url,
        });
      },
    },
    socialProviders: {
      ...(googleClientId && googleClientSecret
        ? {
            google: {
              clientId: googleClientId,
              clientSecret: googleClientSecret,
            },
          }
        : {}),
      ...(microsoftClientId && microsoftClientSecret
        ? {
            microsoft: {
              clientId: microsoftClientId,
              clientSecret: microsoftClientSecret,
              tenantId: 'common',
            },
          }
        : {}),
      ...(githubClientId && githubClientSecret
        ? {
            github: {
              clientId: githubClientId,
              clientSecret: githubClientSecret,
            },
          }
        : {}),
    },
    secondaryStorage: createBetterAuthRedisStorage(redis, logger),
    session: {
      storeSessionInDatabase: true,
    },
    // Required alongside secondaryStorage so SAML assertion replay IDs, AuthnRequest InResponseTo
    // records, and 7-day DNS domain verification tokens persist in Postgres across Redis restarts.
    verification: {
      storeInDatabase: true,
    },
    rateLimit: {
      enabled: true,
      storage: 'secondary-storage',
      window: 60,
      max: 120,
      customRules: {
        '/sign-in/**': { window: 60, max: 20 },
        '/sign-up/**': { window: 60, max: 15 },
        '/two-factor/**': { window: 60, max: 15 },
        '/change-password': { window: 60, max: 10 },
        '/change-email': { window: 60, max: 10 },
        '/request-password-reset': { window: 60, max: 10 },
        '/forget-password/**': { window: 60, max: 10 },
        '/send-verification-email': { window: 60, max: 10 },
      },
    },
    // Block direct HTTP access to @better-auth/sso management endpoints so all provider
    // mutations and reads must go through SsoController (which enforces Entitlements + RBAC).
    // In-process auth.api.* calls and SSO login/callback/SP-metadata routes stay active.
    disabledPaths: [
      '/sso/register',
      '/sso/verify-domain',
      '/sso/request-domain-verification',
      '/sso/update-provider',
      '/sso/delete-provider',
      '/sso/providers',
      '/sso/get-provider',
    ],
    advanced: {
      ipAddress: {
        // we only trust Cloudflare's single-value header (never multi-hop x-forwarded-for without
        // trustedProxies, which causes Better-Auth to fall back to one global 'no-trusted-ip' bucket).
        ipAddressHeaders: ['cf-connecting-ip'],
      },
    },
    plugins: [
      organization({
        ac,
        roles: orgRoles,
        // A function, because Better-Auth also uses a plain number as the page size when it lists
        // members, and would then load thousands of rows at once.
        membershipLimit: () => MAX_MEMBERS_PER_ORG,
        // Better-Auth never counts past 100 rows here, so a plain number above 100 would not stop
        // anyone. We count for ourselves and answer with "none left" or "no limit".
        invitationLimit: async ({ organization: org }) => {
          const pending = await prisma.invitation.count({
            where: { organizationId: org.id, status: 'pending', expiresAt: { gt: new Date() } },
          });
          return pending >= MAX_PENDING_INVITATIONS_PER_ORG ? 0 : Number.POSITIVE_INFINITY;
        },
        schema: {
          organization: {
            additionalFields: {
              countryCode: {
                type: 'string',
                required: false,
                defaultValue: 'US',
              },
              billingCurrency: {
                type: 'string',
                required: false,
                defaultValue: 'USD',
              },
            },
          },
        },
        sendInvitationEmail: async ({
          id,
          email,
          role,
          inviter,
          organization: org,
          invitation,
        }) => {
          const frontendUrl = configService.get('FRONTEND_URL', {
            infer: true,
          });
          const acceptUrl = new URL('/accept-invitation', frontendUrl);
          acceptUrl.searchParams.set('id', id);

          await notifications.enqueueEmail(
            email,
            {
              template: 'org-invitation',
              organizationName: org.name,
              inviterName: inviter.user.name.trim() || inviter.user.email || 'A teammate',
              role,
              acceptUrl: acceptUrl.toString(),
            },
            { jobId: `org-invite-${id}-${invitation.expiresAt.getTime()}` },
          );
        },
      }),
      sso({
        domainVerification: {
          enabled: true,
        },
        // Signing in proves who someone is, not that they should see hiring data. An admin decides
        // that by sending an invitation.
        organizationProvisioning: {
          disabled: true,
        },
      }),
      twoFactor({
        issuer: 'Tessera',
        otpOptions: {
          sendOTP: async ({ user, otp }) => {
            await notifications.enqueueEmail(user.email, {
              template: 'two-factor-otp',
              recipientName: user.name.trim() || 'there',
              otpCode: otp,
            });
          },
        },
      }),
      ...(shouldEnableApiDocs(configService) ? [openAPI({ disableDefaultReference: true })] : []),
    ],
  });
}

export type BetterAuthInstance = ReturnType<typeof createBetterAuth>;

@Injectable()
export class BetterAuthService implements OnModuleDestroy {
  private readonly logger = new Logger(BetterAuthService.name);
  private readonly redis: Redis;
  readonly auth: BetterAuthInstance;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService<EnvConfig, true>,
    notifications: NotificationsService,
  ) {
    this.redis = new Redis(configService.get('REDIS_URL', { infer: true }), {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: 500,
    });

    this.redis.on('error', (err) => {
      this.logger.warn(`better-auth redis connection error: ${err.message}`);
    });

    this.auth = createBetterAuth(prisma, this.redis, configService, notifications, this.logger);
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }

  async findOrgMembership(orgId: string, userId: string): Promise<{ role: string } | null> {
    return this.prisma.member.findUnique({
      where: {
        organizationId_userId: {
          organizationId: orgId,
          userId,
        },
      },
      select: { role: true },
    });
  }

  async listOrgSsoProviders(orgId: string) {
    const rows = await this.prisma.ssoProvider.findMany({
      where: { organizationId: orgId },
      select: {
        id: true,
        providerId: true,
        issuer: true,
        domain: true,
        domainVerified: true,
        samlConfig: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => ({
      id: row.id,
      providerId: row.providerId,
      issuer: row.issuer,
      domain: row.domain,
      protocol: row.samlConfig ? ('saml' as const) : ('oidc' as const),
      domainVerified: row.domainVerified ?? false,
      createdAt: row.createdAt,
    }));
  }

  async findOrgSsoProvider(orgId: string, providerId: string) {
    return this.prisma.ssoProvider.findFirst({
      where: { organizationId: orgId, providerId },
      select: { id: true, providerId: true, domain: true },
    });
  }
}
