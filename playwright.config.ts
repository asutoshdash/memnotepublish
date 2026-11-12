import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/dashboard', testMatch: '**/*.spec.ts',
  fullyParallel: false, workers: 1, retries: 0,
  timeout: 60_000,
  use: { baseURL: 'http://127.0.0.1:43124', browserName: 'chromium', trace: 'off', screenshot: 'only-on-failure' },
  webServer: {
    command: 'node tests/dashboard/server.mjs',
    // Wait for both backends and credential-path metadata, not the first listener alone.
    wait: { stdout: /Synthetic dashboard browser fixtures ready/ }, reuseExistingServer: false,
    timeout: 60_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
});
