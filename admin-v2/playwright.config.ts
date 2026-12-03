import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false, workers: 1, retries: 0,
  forbidOnly: true, timeout: 30_000,
  outputDir: '../.artifacts/admin-browser',
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5174', channel: 'chrome',
    screenshot: 'only-on-failure', trace: 'retain-on-failure',
    viewport: { width: 1440, height: 1000 },
  },
  webServer: {
    command: 'npm run dev', url: 'http://127.0.0.1:5174',
    reuseExistingServer: false, timeout: 45_000,
  },
});
