import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
const id = '30000000-0000-0000-0000-000000000001';
for (const [width, scheme] of [[375, 'dark'], [1440, 'light']] as const) test(`purchase aggregates remain separate and readable at ${width} ${scheme}`, async ({ page }) => {
  const periods: string[] = [], privateReads: string[] = [];
  const metric = (label: string, count: number) => ({ id: label, label, count, seconds: 0 });
  await page.route('**/api/v1/**', route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (path.endsWith('/auth/me')) return route.fulfill({ json: { user_id: id, username: 'synthetic', display_name: 'گزارش آزمون', is_owner: false, permissions: ['reports.view'], csrf_token: 'e'.repeat(64) } });
    if (path.includes('contact-requests')) privateReads.push(path);
    if (path.endsWith('/analytics/report.csv')) return route.fulfill({ contentType: 'text/csv', body: '\ufeffنوع گزارش,عنوان,تعداد,ثانیه\nدرخواست تماس ثبت‌شده,همه,2,0' });
    if (path.endsWith('/analytics')) {
      periods.push(url.searchParams.get('period')!);
      return route.fulfill({ json: { period: periods.at(-1), page_views: 10, product_views: 5, searches: 2, events: 20, engagement_percent: 60,
        products: [], categories: [], searches_top: [], sources: [], devices: [], campaigns: [metric('جشنواره آزمون', 4)], utm_campaigns: [], branches: [], section_times: [], daily: [], theme_preferences: [metric('dark', 3)],
        purchase: { actions: [metric('ادامه مسیر محصول', 7), metric('کلیک تماس امور مشتریان', 3)], callback_requests: 2, open_callbacks: 1, callback_statuses: [metric('جدید', 1), metric('بسته‌شده', 1)], products: [{ id, label: 'یخچال آزمون', sku: '00001', journey_start: 7, purchase_physical: 2, purchase_phone: 3, branch_locator_click: 2, customer_service_click: 3, callback_requests: 2 }] },
      } });
    }
    return route.fulfill({ json: { items: [], total: 0 } });
  });
  await page.emulateMedia({ colorScheme: scheme }); await page.setViewportSize({ width, height: 1000 }); await page.goto('/#/analytics');
  await expect(page.getByRole('heading', { name: 'از بررسی محصول تا درخواست راهنمایی' })).toBeVisible();
  const table = page.getByRole('region', { name: 'جدول مسیر انتخاب محصولات' });
  await expect(table.getByRole('rowheader')).toContainText('یخچال آزمون');
  await expect(table.locator('tbody td')).toHaveText(['۷', '۲', '۳', '۲', '۳', '۲']);
  await expect(page.getByText('این‌ها تعداد کلیک‌اند', { exact: false })).toBeVisible();
  await expect(page.getByText('جشنواره آزمون', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'امروز', exact: true }).click();
  await expect.poll(() => periods.at(-1)).toBe('today');
  await expect(table.getByRole('rowheader')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(privateReads).toEqual([]); await expect(page.getByRole('link', { name: 'درخواست‌های تماس', exact: true })).toHaveCount(0);
  expect((await new AxeBuilder({ page }).include('.usage-purchase').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  await page.screenshot({ path: `../.artifacts/purchase-journey-browser/report-${width}-${scheme}.png` });
  const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name: 'دریافت CSV' }).click();
  expect((await downloaded).suggestedFilename()).toBe('xpoint-usage.csv');
});
