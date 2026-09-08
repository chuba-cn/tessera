import { expect, test } from '@playwright/test';

test('health endpoint is reachable and reports the database check specifically', async ({
  request,
}) => {
  // CI now has a real Postgres reachable via DATABASE_URL (tessera_app), so the health check's
  // Prisma ping should genuinely succeed - a 503 here means the database connection is actually
  // broken, not tolerated as a possible outcome.
  const response = await request.get('/health');
  expect(response.status()).toBe(200);

  const body = await response.json();
  expect(body).toHaveProperty('status');
  // A generic toHaveProperty('details') would pass even against an empty {} - both the 200 and
  // 503 shapes include a 'database' key specifically, which is what actually proves the health
  // check still exercises the real Prisma ping, not just that Terminus's envelope is present.
  expect(body.details).toHaveProperty('database');
});
