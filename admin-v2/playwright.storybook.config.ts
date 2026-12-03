import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './tests/browser-storybook', workers: 1, retries: 0, forbidOnly: true,
  outputDir: '../.artifacts/storybook-browser', reporter: [['list']], timeout: 30000,
  use: { baseURL: 'http://127.0.0.1:6006', channel: 'chrome', screenshot: 'only-on-failure' },
  webServer: { command: 'npm run storybook', url: 'http://127.0.0.1:6006', reuseExistingServer: false, timeout: 60000 },
});
