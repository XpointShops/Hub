import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
const tags = ['مناسب هدیه', 'ویژه نمایندگی', 'سری تابستان', 'نسخه سازمانی', 'برچسب اختصاصی نیما'];
async function fixture(page: Page) {
  const data = { schema_version: 1, brands: [], categories: [], campaigns: [], products: [{
    id: '30000000-0000-0000-0000-000000000001', sku: '0001', name: 'کالای آزمایشی تگ دلخواه', brand_id: null, brand_name: null, category_id: null, category_path: [], availability_status: 'موجود', price_rial: null, price_business_date: null, description: 'محصول ساختگی تست', specifications: {}, tags, images: [],
  }] };
  const bytes = JSON.stringify(data), sha = createHash('sha256').update(bytes).digest('hex'), version = 'v1-' + sha;
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/current')) return route.fulfill({ json: { format_version: 1, version, data_sha256: sha, product_count: 1, activated_at: '2026-11-30T10:00:00Z', revision: 'b'.repeat(64), data_url: `/api/v1/catalog/versions/${version}/data.json` } });
    if (path.endsWith('/data.json')) return route.fulfill({ body: bytes, contentType: 'application/json' });
    return route.fulfill({ status: 204 });
  });
}
for (const width of [375, 768, 1440]) test(`catalog dark theme and arbitrary product tags at ${width}px`, async ({ page }) => {
  await fixture(page); await page.emulateMedia({ colorScheme: 'dark' }); await page.setViewportSize({ width, height: 1000 });
  await page.goto('/'); await expect(page.locator('.product-card')).toHaveCount(1);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('.product-card').click();
  await expect(page.locator('.product-modal')).toHaveCSS('opacity', '1');
  await expect(page.locator('.modal-copy')).toHaveCSS('background-color', 'rgb(29, 36, 44)');
  await expect(page.locator('.modal-description-section')).toHaveCSS('background-color', 'rgb(37, 46, 56)');
  await expect(page.locator('#modalProductTags .management-tag')).toHaveText(tags);
  await page.getByRole('button', { name: 'ادامه مسیر', exact: true }).click();
  await page.getByRole('button', { name: /خرید حضوری/ }).click();
  await expect(page.getByRole('link', { name: 'آدرس و مسیر فروشگاه‌ها', exact: true })).toHaveAttribute('href', '/branches/');
  await expect(page.locator('.product-modal .locator-pin')).toHaveCount(1);
  const result = await new AxeBuilder({ page }).include('.product-modal').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(result.violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) }))).toEqual([]);
  await page.screenshot({ path: `../.artifacts/preferences-browser/catalog-dark-${width}.png` });
});
test('manual preference persists, device changes update automatic mode, tabs synchronize', async ({ page, context }) => {
  await fixture(page); await page.emulateMedia({ colorScheme: 'dark' }); await page.goto('/');
  const picker = page.getByLabel('پوستهٔ نمایش');
  await page.locator('.theme-menu > summary').click();
  await picker.selectOption('light'); await page.reload(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const second = await context.newPage(); await fixture(second); await second.goto('/');
  await expect(second.getByLabel('پوستهٔ نمایش')).toHaveValue('light');
  await second.locator('.theme-menu > summary').click();
  await second.getByLabel('پوستهٔ نمایش').selectOption('dark'); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('.theme-menu > summary').click(); await picker.selectOption('system'); await page.emulateMedia({ colorScheme: 'light' }); await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await second.close();
});
test('locator shares the device theme and uses an unframed readable logo', async ({ page }) => {
  const seed = JSON.parse(readFileSync(new URL('../../../branches-v2/seed.json', import.meta.url), 'utf8'));
  await page.route('**/api/v1/branches', route => route.fulfill({ json: seed }));
  await page.emulateMedia({ colorScheme: 'dark' }); await page.setViewportSize({ width: 375, height: 1000 });
  await page.goto('/branches/'); await expect(page.locator('#map-loading')).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.brand img')).toHaveAttribute('src', '../assets/xpoint-on-dark.svg');
  expect(await page.locator('.brand img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('.theme-menu > summary').click(); await page.getByLabel('پوستهٔ نمایش').selectOption('light');
  await expect(page.locator('.brand img')).toHaveAttribute('src', 'assets/xpoint.svg');
});
test('display settings stay inside the three-dot menu and close by Escape or outside click', async ({ page }) => {
  await fixture(page); await page.setViewportSize({ width: 375, height: 1000 }); await page.goto('/');
  const summary = page.locator('.theme-menu > summary'), picker = page.getByLabel('پوستهٔ نمایش');
  await expect(picker).toBeHidden(); await summary.click(); await expect(picker).toBeVisible();
  await expect.poll(() => page.locator('.theme-menu-popover').evaluate(node => { const box = node.getBoundingClientRect(); return box.left >= 11 && box.right <= innerWidth - 11; })).toBe(true);
  await picker.selectOption('dark'); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Escape'); await expect(picker).toBeHidden(); await expect(summary).toBeFocused();
  await summary.click(); await page.locator('#category-title').click(); await expect(picker).toBeHidden();
});
