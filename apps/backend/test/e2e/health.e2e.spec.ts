import { expect, test } from '@playwright/test';

test('health endpoint is reachable and reports the database check specifically', async ({
  request,
}) => {
  const response = await request.get('/health');
  expect([200, 503]).toContain(response.status());

  const body = await response.json();
  expect(body).toHaveProperty('status');
  // A generic toHaveProperty('details') would pass even against an empty {} - both the 200 and
  // 503 shapes include a 'database' key specifically, which is what actually proves the health
  // check still exercises the real Prisma ping, not just that Terminus's envelope is present.
  expect(body.details).toHaveProperty('database');
});
