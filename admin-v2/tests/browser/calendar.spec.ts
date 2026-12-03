import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
for (const width of [375, 768, 1440]) test(`calendar uses Tehran instants and opens existing editor without writes at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1000 }); await page.clock.setFixedTime(new Date('2026-11-16T12:00:00Z'));
  const writes: string[] = [], reads: string[] = [];
  const item = { id: '50000000-0000-0000-0000-000000000001', title: 'جشنواره تقویم', description: null, cta_text: null, cta_url: null,
    placement: 'festival', starts_at: '2026-11-16T20:30:00Z', ends_at: '2026-11-17T20:30:00Z', is_enabled: true,
    media_id: null, created_at: '2026-11-16T06:00:00Z', updated_at: '2026-11-16T06:00:00Z', revision: 'a'.repeat(64), state: 'scheduled' };
  await page.route('**/api/v1/**', route => {
    const request = route.request(), url = new URL(request.url()); if (request.method() !== 'GET') writes.push(url.pathname); else reads.push(url.href);
    if (url.pathname.endsWith('/auth/me')) return route.fulfill({ json: { user_id: item.id, username: 'synthetic', display_name: 'آزمون تقویم', is_owner: false, permissions: ['campaigns.manage'], csrf_token: 'e'.repeat(64) } });
    if (url.pathname.endsWith('/admin/campaigns')) return route.fulfill({ json: { items: [item], total: 1, offset: 0, limit: Number(url.searchParams.get('limit') ?? 12) } });
    return route.fulfill({ json: { detail: 'fixture unavailable' }, status: 404 });
  });
  await page.goto('/#/campaigns'); await expect(page.locator('.fc')).toHaveCount(0);
  await page.getByText('تقویم و هم‌پوشانی زمان‌بندی‌ها', { exact: true }).click();
  await expect(page.locator('.fc')).toBeVisible(); await expect(page.locator('.fc-list-event-time').first()).toHaveText(/00:00|۰۰:۰۰/);
  expect(reads.filter(url => url.includes('/admin/campaigns')).map(url => new URL(url).searchParams.get('limit'))).toContain('100');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  await page.locator('.fc-list-event-title').first().click(); await expect(page.getByLabel('عنوان', { exact: true })).toHaveValue(item.title); expect(writes).toEqual([]);
});
