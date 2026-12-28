import type { ClsService } from 'nestjs-cls';
import { buildBaseWideEvent } from './base-wide-event';

function fakeCls(): ClsService {
  return { getId: () => 'req-1' } as unknown as ClsService;
}

describe('buildBaseWideEvent', () => {
  it('matches the locked wide-event base shape', () => {
    const event = buildBaseWideEvent(fakeCls(), {
      method: 'GET',
      path: '/v1/health',
    });

    // Asserting the full object, not just its key names, is deliberate. A keys-only assertion
    // would pass even if a value were wrong (schemaVersion silently becoming 2, or service
    // carrying a typo). This catches both a renamed field and a corrupted value.
    expect(event).toEqual({
      schemaVersion: 1,
      requestId: 'req-1',
      timestamp: expect.any(String),
      method: 'GET',
      path: '/v1/health',
      service: 'tessera-backend',
    });
  });
});
