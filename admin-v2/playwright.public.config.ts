import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser-public', workers: 1, retries: 0, fullyParallel: false, forbidOnly: true,
  timeout: 30000, outputDir: '../.artifacts/catalog-browser', reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:5175', channel: 'chrome', viewport: { width: 1440, height: 1000 },
    screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: { command: 'node ../catalog-v2/serve.mjs', url: 'http://127.0.0.1:5175', reuseExistingServer: false, timeout: 45000 },
});
