import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const python = fileURLToPath(new URL(process.platform === 'win32' ? '../.venv/Scripts/python.exe' : '../.venv/bin/python', import.meta.url));
const fixture = fileURLToPath(new URL('../scripts/serve-public-fixture.py', import.meta.url));

export default defineConfig({
  testDir: './tests/browser-public-real', workers: 1, retries: 0, forbidOnly: true,
  timeout: 30000, outputDir: '../.artifacts/catalog-real-browser', reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:5175', channel: 'chrome', viewport: { width: 390, height: 850 },
    screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: [
    { command: `"${python}" "${fixture}"`,
      url: 'http://127.0.0.1:8767/api/v1/health/ready', reuseExistingServer: false, timeout: 45000 },
    { command: 'node ../catalog-v2/serve.mjs', env: { XPOINT_PUBLIC_TEST_READER: 'http://127.0.0.1:8767' },
      url: 'http://127.0.0.1:5175', reuseExistingServer: false, timeout: 45000 },
  ],
});
