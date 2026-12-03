import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests', workers: 1, retries: 0, forbidOnly: true, timeout: 30000,
  outputDir: '../.artifacts/preferences-browser', reporter: [['list']],
  use: { channel: 'chrome', screenshot: 'only-on-failure', trace: 'retain-on-failure', viewport: { width: 1440, height: 1000 } },
  projects: [
    { name: 'management', testMatch: '**/browser/preferences.spec.ts', use: { baseURL: 'http://127.0.0.1:5174' } },
    { name: 'catalog', testMatch: '**/browser-public/preferences.spec.ts', use: { baseURL: 'http://127.0.0.1:5175' } },
  ],
});
