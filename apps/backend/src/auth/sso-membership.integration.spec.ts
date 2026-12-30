import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import type { EnvConfig } from '../config/env.schema';
import { PrismaClient } from '../generated/prisma/client';
import type { NotificationsService } from '../notifications';
import { BetterAuthService } from './better-auth.service';

const BASE_URL = 'http://localhost:3000';
const IDP = 'https://idp.example.com';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set for live sign-in tests`);
  return value;
}

/** Google's ID token is only decoded after a direct exchange, so the signature is never read. */
function unsignedJwt(claims: Record<string, unknown>): string {
  const encode = (part: unknown) => Buffer.from(JSON.stringify(part)).toString('base64url');
  return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}.c2ln`;
}

describe('who becomes an organization member after an external sign-in', () => {
  const run = randomUUID().slice(0, 8);
  const orgId = `sso-org-${run}`;
  const domain = `acme-${run}.test`;
  const providerId = `acme-${run}`;
  // A fresh address per run, because Better-Auth's sign-in rate limit is kept in Redis.
  const clientIp = `2001:db8:${run.slice(0, 4)}:${run.slice(4)}::1`;
  const env: Partial<Record<keyof EnvConfig, unknown>> = {
    REDIS_URL: requireEnv('REDIS_URL'),
    BETTER_AUTH_SECRET: 'test-only-better-auth-secret-32-chars',
    BETTER_AUTH_URL: BASE_URL,
    SSO_ENCRYPTION_KEY: 'a'.repeat(64),
    SSO_TRUSTED_OIDC_ORIGINS: [],
    GOOGLE_CLIENT_ID: 'google-client',
    GOOGLE_CLIENT_SECRET: 'google-secret',
    FRONTEND_URL: 'http://localhost:5173',
    DEPLOY_ENV: 'production',
  };
  const config = {
    get: (key: keyof EnvConfig) => env[key],
  } as unknown as ConfigService<EnvConfig, true>;
  const notifications = { enqueueEmail: jest.fn() } as unknown as NotificationsService;

  const pool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  const service = new BetterAuthService(
    prisma as unknown as ConstructorParameters<typeof BetterAuthService>[0],
    config,
    notifications,
  );
  const realFetch = globalThis.fetch;
  let person = { sub: '', email: '', name: '' };

  beforeAll(async () => {
    Logger.overrideLogger(false);
    // Wake Neon scale-to-zero compute before Better-Auth's own transactions run.
    await prisma.$queryRaw`SELECT 1`;
    // Stands in for the client's identity provider and for Google, both reached server-side.
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === `${IDP}/token`) {
        return Response.json({ access_token: 'idp-access', token_type: 'Bearer' });
      }
      if (url === `${IDP}/userinfo`) return Response.json(person);
      if (url === 'https://oauth2.googleapis.com/token') {
        const now = Math.floor(Date.now() / 1000);
        return Response.json({
          access_token: 'google-access',
          token_type: 'Bearer',
          id_token: unsignedJwt({
            ...person,
            email_verified: true,
            iss: 'https://accounts.google.com',
            aud: 'google-client',
            iat: now,
            exp: now + 300,
          }),
        });
      }
      throw new Error(`Unexpected outbound request in test: ${url}`);
    }) as typeof fetch;

    await prisma.organization.create({
      data: { id: orgId, name: 'Acme', slug: orgId, createdAt: new Date() },
    });
    await prisma.ssoProvider.create({
      data: {
        id: randomUUID(),
        providerId,
        issuer: IDP,
        domain,
        domainVerified: true,
        organizationId: orgId,
        oidcConfig: JSON.stringify({
          issuer: IDP,
          clientId: 'tessera',
          clientSecret: 'secret',
          pkce: true,
          discoveryEndpoint: `${IDP}/.well-known/openid-configuration`,
          authorizationEndpoint: `${IDP}/authorize`,
          tokenEndpoint: `${IDP}/token`,
          jwksEndpoint: `${IDP}/jwks`,
          userInfoEndpoint: `${IDP}/userinfo`,
        }),
      },
    });
  }, 30_000);

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await prisma.organization.deleteMany({ where: { id: orgId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${domain}` } } });
    service.onModuleDestroy();
    await prisma.$disconnect();
    await pool.end();
  }, 15_000);

  const call = (path: string, cookie = '', body?: unknown) =>
    service.auth.handler(
      new Request(`${BASE_URL}/api/auth${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          origin: BASE_URL,
          'content-type': 'application/json',
          'cf-connecting-ip': clientIp,
          ...(cookie ? { cookie } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    );

  const cookiesOf = (response: Response) =>
    response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .join('; ');

  async function signIn(via: 'sso' | 'google', localPart: string) {
    person = { sub: `${via}-${localPart}`, email: `${localPart}@${domain}`, name: localPart };
    const start =
      via === 'sso'
        ? await call('/sign-in/sso', '', { providerId, callbackURL: '/done' })
        : await call('/sign-in/social', '', { provider: 'google', callbackURL: '/done' });
    expect(start.status).toBe(200);
    const { url } = (await start.json()) as { url: string };
    const state = new URL(url).searchParams.get('state') ?? '';
    const callback = via === 'sso' ? `/sso/callback/${providerId}` : '/callback/google';
    const finish = await call(
      `${callback}?code=any-code&state=${encodeURIComponent(state)}`,
      cookiesOf(start),
    );
    expect(finish.headers.get('location')).toMatch(/\/done$/);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: person.email } });
    return { userId: user.id, cookie: cookiesOf(finish) };
  }

  const invite = async (localPart: string, role: string) => {
    const inviter = await prisma.user.create({
      data: { id: randomUUID(), name: 'Admin', email: `admin-${randomUUID()}@${domain}` },
    });
    return prisma.invitation.create({
      data: {
        id: randomUUID(),
        organizationId: orgId,
        email: `${localPart}@${domain}`,
        role,
        status: 'pending',
        expiresAt: new Date(Date.now() + 3_600_000),
        inviterId: inviter.id,
      },
    });
  };

  it.each(['sso', 'google'] as const)(
    'signs an uninvited employee in through %s without giving them access',
    async (via) => {
      const { userId } = await signIn(via, `uninvited-${via}`);
      await expect(service.findOrgMembership(orgId, userId)).resolves.toBeNull();
    },
    15_000,
  );

  it('gives an invited person the invited role after they sign in through SSO and accept', async () => {
    const invitation = await invite('invited', 'recruiter');
    const { userId, cookie } = await signIn('sso', 'invited');
    await expect(service.findOrgMembership(orgId, userId)).resolves.toBeNull();

    const accepted = await call('/organization/accept-invitation', cookie, {
      invitationId: invitation.id,
    });
    expect(accepted.status).toBe(200);
    await expect(service.findOrgMembership(orgId, userId)).resolves.toEqual({ role: 'recruiter' });

    await signIn('sso', 'invited');
    await expect(service.findOrgMembership(orgId, userId)).resolves.toEqual({ role: 'recruiter' });
  }, 15_000);

  it("refuses someone who tries to accept another person's invitation", async () => {
    const invitation = await invite('intended', 'admin');
    const { userId, cookie } = await signIn('sso', 'snooper');
    const accepted = await call('/organization/accept-invitation', cookie, {
      invitationId: invitation.id,
    });
    expect(accepted.status).toBe(403);
    await expect(service.findOrgMembership(orgId, userId)).resolves.toBeNull();
  }, 15_000);

  it('lets an admin have 999 pending invitations, then stops at 1,000', async () => {
    const { userId, cookie } = await signIn('sso', 'hr-admin');
    await prisma.member.create({
      data: {
        id: randomUUID(),
        organizationId: orgId,
        userId,
        role: 'admin',
        createdAt: new Date(),
      },
    });
    const alreadyPending = await prisma.invitation.count({
      where: { organizationId: orgId, status: 'pending' },
    });
    await prisma.invitation.createMany({
      data: Array.from({ length: 999 - alreadyPending }, (_, index) => ({
        id: randomUUID(),
        organizationId: orgId,
        email: `pending-${index}@${domain}`,
        role: 'reviewer',
        status: 'pending',
        expiresAt: new Date(Date.now() + 3_600_000),
        inviterId: userId,
      })),
    });
    const send = (localPart: string) =>
      call('/organization/invite-member', cookie, {
        organizationId: orgId,
        email: `${localPart}@${domain}`,
        role: 'reviewer',
      });
    expect((await send('number-1000')).status).toBe(200);
    expect((await send('number-1001')).status).toBe(403);
  }, 15_000);

  it('lets an organization grow past the library default of 100 members', async () => {
    const users = Array.from({ length: 100 }, (_, index) => ({
      id: randomUUID(),
      name: `Member ${index}`,
      email: `member-${index}@${domain}`,
    }));
    await prisma.user.createMany({ data: users });
    await prisma.member.createMany({
      data: users.map((user) => ({
        id: randomUUID(),
        organizationId: orgId,
        userId: user.id,
        role: 'reviewer',
        createdAt: new Date(),
      })),
    });
    const invitation = await invite('late-joiner', 'reviewer');
    const { cookie } = await signIn('sso', 'late-joiner');
    const accepted = await call('/organization/accept-invitation', cookie, {
      invitationId: invitation.id,
    });
    expect(accepted.status).toBe(200);
  }, 15_000);
});
