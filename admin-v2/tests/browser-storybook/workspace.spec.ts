import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
for (const width of [375, 768, 1440]) test(`isolated Persian stories render without APIs at ${width}px`, async ({ page }) => {
  const writes: string[] = [], external: string[] = [];
  page.on('request', request => { if (request.url().includes('/api/')) writes.push(request.url()); if (/^https?:/.test(request.url()) && new URL(request.url()).hostname !== '127.0.0.1') external.push(request.url()); });
  await page.setViewportSize({ width, height: 1000 });
  await page.goto('/iframe.html?id=پنل-حالت‌های-واقعی-اجزا--products&viewMode=story');
  await expect(page.getByRole('table')).toBeVisible(); await expect(page.getByText('00000123', { exact: true })).toBeVisible();
  await page.getByLabel('انتخاب کالای 00000123', { exact: true }).check();
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  expect(writes).toEqual([]); expect(external).toEqual([]);
});
