import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
const id = (n: number) => `30000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const now = new Date('2026-11-30T12:00:00Z');
const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
async function fixture(page: Page, placement = 'festival', scheduled = true) {
  await page.clock.install({ time: now });
  const category = { id: id(50), parent_id: null, name: 'لوازم خانگی', slug: 'home', level: 1, sort_order: 0, path: ['لوازم خانگی'], product_count: 2, thumbnail: null };
  const base = { brand_id: null, brand_name: null, category_id: id(50), category_path: ['لوازم خانگی'], availability_status: 'موجود', price_rial: null, price_business_date: null, description: null, specifications: {}, tags: [], images: [], video: null };
  const data = { schema_version: 3, brands: [], categories: [category], campaigns: [{
    id: id(10), title: 'جشنواره منتخب', description: 'انتخاب‌های ویژه', cta_text: 'کالاهای جشنواره', cta_url: `/?festival=${id(10)}#products`, placement,
    starts_at: scheduled ? '2026-11-30T00:00:00Z' : null, ends_at: scheduled ? '2026-12-01T00:00:00Z' : null,
    image: placement === 'banner' ? { id: id(60), width: 1, height: 1, main: `media/${id(60)}/main.webp`, thumbnail: `media/${id(60)}/thumb.webp`, role: 'gallery', alt_text: null } : null,
    product_ids: [id(2)],
  }], products: [
    { ...base, id: id(1), sku: '0001', name: 'کالای معمولی همان دسته' },
    { ...base, id: id(2), sku: '0002', name: 'کالای منتخب جشنواره' },
    { ...base, id: id(3), sku: '0003', name: 'کالای دسته دیگر', category_id: null, category_path: [] },
  ] };
  const bytes = JSON.stringify(data), sha = createHash('sha256').update(bytes).digest('hex'), version = `v1-${sha}`;
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/current')) return route.fulfill({ json: { format_version: 1, version, data_sha256: sha, product_count: 3, activated_at: now.toISOString(), revision: 'a'.repeat(64), data_url: `/api/v1/catalog/versions/${version}/data.json` } });
    if (path.endsWith('/data.json')) return route.fulfill({ body: bytes, contentType: 'application/json' });
    if (path.endsWith('.webp')) return route.fulfill({ body: webp, contentType: 'image/webp' });
    return route.fulfill({ status: 204 });
  });
}
for (const width of [375, 1440]) test(`festival referral opens its category, prioritizes products, keeps other goods and offers the whole catalog at ${width}px`, async ({ page }) => {
  await fixture(page); await page.setViewportSize({ width, height: 1000 }); await page.goto('/');
  await expect(page.locator('.product-card')).toHaveCount(3);
  expect(await page.locator('#festivalTimeline progress').evaluate(node => (node as HTMLProgressElement).value)).toBeCloseTo(50, 1);
  await expect(page.locator('#festivalTimeline [role="timer"]')).toHaveAttribute('aria-label', '۱۲ ساعت تا پایان جشنواره');
  await expect(page.locator('#festivalTimeline .campaign-clock-unit b')).toHaveText(['۰۰', '۱۲', '۰۰']);
  await expect(page.locator('#festivalStrip button')).toHaveCount(0);
  await expect(page.locator('#festivalLink')).not.toContainText('کالاهای جشنواره');
  await page.screenshot({ path: `../.artifacts/campaign-products-browser/scheduled-festival-${width}.png`, fullPage: true });
  await page.getByRole('link', { name: 'کالاهای جشنواره', exact: false }).click();
  await expect(page).toHaveURL(new RegExp(`festival=${id(10)}`));
  await expect(page.locator('.product-card')).toHaveCount(2);
  await expect(page.locator('.product-card').first()).toHaveAttribute('data-code', '0002');
  await expect(page.locator('.product-card').nth(1)).toContainText('کالای معمولی همان دسته');
  await expect(page.locator('.product-card').first().locator('.management-tag')).toHaveText('جشنواره منتخب');
  await expect(page.getByRole('region', { name: 'محصولات جشنواره', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('#campaignReferral').include('#festivalStrip').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  await page.screenshot({ path: `../.artifacts/campaign-products-browser/festival-${width}.png` });
  await page.getByRole('button', { name: 'مشاهده همه محصولات', exact: true }).click();
  await expect(page.locator('.product-card')).toHaveCount(3); await expect(page).not.toHaveURL(/festival=/);
  await expect(page.locator('.product-card').first()).toHaveAttribute('data-code', '0001');
});
test('banner uses the same product referral and its own scheduled timeline', async ({ page }) => {
  await fixture(page, 'banner'); await page.goto('/');
  await expect(page.locator('#bannerTimeline progress')).toBeVisible();
  expect(await page.locator('#bannerTimeline progress').evaluate(node => (node as HTMLProgressElement).value)).toBeCloseTo(50, 1);
  await page.locator('#driveBannerTrack a').click();
  await expect(page.locator('.product-card')).toHaveCount(2);
  await expect(page.locator('.product-card').first()).toHaveAttribute('data-code', '0002');
});
test('expiration removes festival tags and referral without deleting normal products', async ({ page }) => {
  await fixture(page); await page.goto(`/?festival=${id(10)}#products`);
  await expect(page.locator('.product-card').first()).toHaveAttribute('data-code', '0002');
  await page.clock.fastForward(12 * 3600 * 1000 + 31000);
  await expect(page.locator('#festivalStrip')).toBeHidden(); await expect(page.locator('#campaignReferral')).toBeHidden();
  await expect(page.locator('#productGrid .management-tag')).toHaveCount(0);
  await expect(page.locator('.product-card')).toHaveCount(2);
});
test('undated festivals do not invent a countdown or progress bar', async ({ page }) => {
  await fixture(page, 'festival', false); await page.goto('/');
  await expect(page.locator('.product-card')).toHaveCount(3);
  await expect(page.locator('#festivalTimeline')).toBeHidden(); await expect(page.locator('#festivalTimeline progress')).toHaveCount(0);
});
test('scheduled dark theme retains readable timing and normal category navigation', async ({ page }) => {
  await fixture(page); await page.emulateMedia({ colorScheme: 'dark' }); await page.setViewportSize({ width: 375, height: 1000 });
  await page.goto(`/?festival=${id(10)}#products`); await expect(page.locator('.product-card')).toHaveCount(2);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect((await new AxeBuilder({ page }).include('#campaignReferral').include('#festivalStrip').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  await page.screenshot({ path: '../.artifacts/campaign-products-browser/scheduled-dark.png', fullPage: true });
  await page.locator('.category-card[data-category="همه"]').click();
  await expect(page.locator('.product-card')).toHaveCount(3); await expect(page.locator('#campaignReferral')).toBeHidden();
});
