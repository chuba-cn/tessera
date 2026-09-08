import { expect, test } from '@playwright/test';

test('health endpoint is reachable and reports the database check specifically', async ({
  request,
}) => {
  const response = await request.get('/v1/health');
  expect(response.status()).toBe(200);

  const body = await response.json();
  expect(body).toHaveProperty('status');
  expect(body.details).toHaveProperty('database');
});

test('unversioned /health no longer exists', async ({ request }) => {
  const response = await request.get('/health');
  expect(response.status()).toBe(404);
});
