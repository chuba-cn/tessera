import { expect, test } from '@playwright/test';

test('metrics endpoint serves plain Prometheus text, not the JSON envelope, given a valid scrape token', async ({
  request,
}) => {
  const response = await request.get('/metrics', {
    headers: { authorization: `Bearer ${process.env.METRICS_SCRAPE_TOKEN}` },
  });
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('text/plain');

  const body = await response.text();
  expect(body.startsWith('# HELP')).toBe(true);
});

test('metrics endpoint rejects a request with no scrape token', async ({ request }) => {
  const response = await request.get('/metrics');
  expect(response.status()).toBe(401);
});

test('metrics endpoint rejects a request with the wrong scrape token', async ({ request }) => {
  const response = await request.get('/metrics', {
    headers: { authorization: 'Bearer not-the-real-token' },
  });
  expect(response.status()).toBe(401);
});

test('metrics is not also served under the versioned prefix', async ({ request }) => {
  const response = await request.get('/v1/metrics', {
    headers: { authorization: `Bearer ${process.env.METRICS_SCRAPE_TOKEN}` },
  });
  expect(response.status()).toBe(404);
});
