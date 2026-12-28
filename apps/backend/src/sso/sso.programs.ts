import { Effect } from 'effect';
import type { RegisterSsoProviderOutput } from './schemas';
import { SsoGateway } from './sso.domain';

export function registerOrgSsoProvider(
  orgId: string,
  input: RegisterSsoProviderOutput,
  headers: Headers,
) {
  return Effect.gen(function* () {
    const gateway = yield* SsoGateway;
    yield* gateway.assertSsoEntitled(orgId);
    return yield* gateway.registerProvider(orgId, input, headers);
  });
}

export function listOrgSsoProviders(orgId: string) {
  return Effect.gen(function* () {
    const gateway = yield* SsoGateway;
    return yield* gateway.listProviders(orgId);
  });
}

export function verifyOrgSsoDomain(orgId: string, providerId: string, headers: Headers) {
  return Effect.gen(function* () {
    const gateway = yield* SsoGateway;
    yield* gateway.assertSsoEntitled(orgId);
    yield* gateway.assertProviderOwnedByOrg(orgId, providerId);
    return yield* gateway.verifyDomain(providerId, headers);
  });
}
