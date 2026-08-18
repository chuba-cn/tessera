import { defineConfig } from '@playwright/test';

const port = Number(process.env.PORT ?? 3000);

export default defineConfig({
  testDir: './test/e2e',
  // CI already runs `pnpm run build` in an earlier step, so start:prod (node dist/main) reuses
  // that output instead of re-running nest's file-watching dev compiler on every single run.
  // Locally, start:dev stays the default so a fresh clone doesn't need a manual build first.
  webServer: {
    command: process.env.CI ? 'node dist/main.js' : 'pnpm run start:dev',
    port,
    reuseExistingServer: !process.env.CI,
    stdout: 'pipe',
  },
  use: {
    baseURL: `http://localhost:${port}`,
  },
  // A committed test.only() would otherwise silently reduce the whole suite to one test and
  // still report green.
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
});
