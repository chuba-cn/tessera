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
import { ac, orgRoles } from './permissions';
import {
  decryptSsoQueryResult,
  encryptSsoMutationArgs,
  parseEncryptionKey,
} from './sso-secrets.crypto';

const INCREMENT_TTL_LUA = `
local current = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if current == 1 or ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return current
`;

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
    secondaryStorage: {
      get: async (key) => redis.get(`better-auth:${key}`),
      getAndDelete: async (key) => redis.getdel(`better-auth:${key}`),
      increment: async (key, ttl) => {
        try {
          return Number(await redis.eval(INCREMENT_TTL_LUA, 1, `better-auth:${key}`, ttl));
        } catch (err) {
          logger.warn(
            `better-auth rate-limit redis unavailable, failing open: ${(err as Error).message}`,
          );
          return 0;
        }
      },
      set: async (key, value, ttl) => {
        if (ttl === undefined) {
          await redis.set(`better-auth:${key}`, value);
          return;
        }
        const seconds = Math.floor(ttl);
        if (seconds <= 0) {
          await redis.del(`better-auth:${key}`);
          return;
        }
        await redis.set(`better-auth:${key}`, value, 'EX', seconds);
      },
      delete: async (key) => {
        await redis.del(`better-auth:${key}`);
      },
    },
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
        organizationProvisioning: {
          disabled: false,
          // @better-auth/sso types hardcode "member" | "admin", but at runtime it writes the
          // string directly into member.role (matching our custom 'reviewer' role in permissions.ts).
          defaultRole: 'reviewer' as 'member',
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
