import { defineConfig } from 'vitest/config';

export const baseVitestConfig = defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: [],
  },
});
