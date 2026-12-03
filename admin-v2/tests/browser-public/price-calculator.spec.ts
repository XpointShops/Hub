import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createHash } from 'node:crypto';

const id = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
async function fixture(page: Page, price = '1000000000') {
  const writes: unknown[] = [];
  const data = { schema_version: 2, brands: [], categories: [], campaigns: [], products: [1, 2, 3].map(n => ({ id: id(n), sku: `C00${n}`, name: `محصول محاسبه ${n}`, brand_id: null, brand_name: null, category_id: null, category_path: [], availability_status: n === 2 ? 'ناموجود' : 'موجود', price_rial: n === 1 ? price : n === 2 ? null : '10000000', price_business_date: null, description: 'فقط تست محلی', specifications: {}, tags: [], images: [], video: null })) };
  const bytes = JSON.stringify(data), sha = createHash('sha256').update(bytes).digest('hex'), version = `v1-${sha}`;
  await page.route('**/api/v1/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (request.method() !== 'GET') writes.push(request.postDataJSON());
    if (path.endsWith('/current')) return route.fulfill({ json: { format_version: 1, version, data_sha256: sha, product_count: 3, activated_at: '2026-12-02T00:00:00Z', revision: 'a'.repeat(64), data_url: `/api/v1/catalog/versions/${version}/data.json` } });
    if (path.endsWith('/data.json')) return route.fulfill({ body: bytes, contentType: 'application/json' });
    if (path.includes('/analytics/')) return route.fulfill({ status: 202, json: { accepted: true } });
    return route.fulfill({ status: 404, json: { detail: 'No calculator endpoint exists' } });
  });
  await page.goto('/'); return writes;
}
async function open(page: Page, n = 1) {
  await page.getByRole('button', { name: `مشاهده جزئیات محصول محاسبه ${n}`, exact: true }).first().click();
  await expect(page.locator('.product-modal')).toHaveCSS('opacity', '1');
  await page.getByRole('button', { name: 'ادامه مسیر', exact: true }).click();
  return page.locator('.price-calculator');
}

for (const width of [320, 375, 768, 1440]) for (const scheme of ['light', 'dark'] as const) test(`supplied one-slider comparison at ${width}px ${scheme}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1100 }); await page.emulateMedia({ colorScheme: scheme });
  const writes = await fixture(page), calculator = await open(page);
  expect(await page.locator('.journey-choices').evaluate(node => Boolean(node.nextElementSibling?.classList.contains('journey-calculator')))).toBe(true);
  await expect(calculator.locator('input')).toHaveCount(1);
  await expect(calculator.locator('select,textarea,button,form')).toHaveCount(0);
  await expect(calculator.locator('.calc-price-number').first()).toHaveText('۱۰۰');
  await expect(calculator.locator('.calc-price-number').last()).toHaveText('۱۳۰');
  await expect(calculator.locator('.calc-difference strong')).toHaveText('۳۰');
  await expect(calculator.locator('.calc-difference .calc-unit')).toHaveText('میلیون تومان');
  const before = await page.evaluate(() => JSON.stringify(localStorage));
  const slider = calculator.getByRole('slider'); await slider.focus(); await slider.press('Home');
  await expect(calculator.locator('.calc-difference strong')).toHaveText('۰');
  await slider.press('End'); await expect(calculator.locator('.calc-price-number').last()).toHaveText('۲۰۰');
  await expect(calculator.locator('.calc-growth-value')).toHaveText('۱۰۰٪');
  await slider.press('Home'); for(let i=0;i<6;i++) await slider.press('ArrowRight');
  await expect(calculator.locator('.calc-growth-value')).toHaveText('۳۰٪');
  const audit = await new AxeBuilder({ page }).include('.product-modal').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(audit.violations.map(item => ({ id: item.id, targets: item.nodes.map(node => node.target) }))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(await calculator.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe(before);
  expect(JSON.stringify(writes)).not.toContain('1000000000');
  await calculator.screenshot({ path: `../.artifacts/price-calculator/simple-${width}-${scheme}.png` });
});

test('missing and zero prices never become invented examples', async ({ page }) => {
  await fixture(page, '0'); let calculator = await open(page);
  await expect(calculator.locator('.calc-results')).toBeHidden(); await expect(calculator.getByRole('slider')).toBeDisabled();
  await expect(calculator).toContainText('قیمت این کالا هنوز ثبت نشده');
  await page.keyboard.press('Escape'); calculator = await open(page, 2);
  await expect(calculator.locator('.calc-results')).toBeHidden(); await expect(calculator.getByRole('slider')).toBeDisabled();
});
test('switching products uses their own price and resets the previous assumption', async ({ page }) => {
  await fixture(page); let calculator = await open(page);
  await calculator.getByRole('slider').focus(); await calculator.getByRole('slider').press('End');
  await page.locator('#modalRelatedProducts').getByRole('button', { name: /محصول محاسبه 2/ }).click();
  await page.getByRole('button', { name: 'ادامه مسیر', exact: true }).click(); calculator = page.locator('.price-calculator');
  await expect(calculator.getByRole('slider')).toHaveValue('30'); await expect(calculator.locator('.calc-results')).toBeHidden();
});
test('BIGINT prices fit narrow screens without floating-point currency conversion', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 1000 }); await fixture(page,'9223372036854775807'); const calculator=await open(page);
  await expect(calculator.locator('.calc-price-number').first()).toContainText('۹۲۲٬۳۳۷٬۲۰۳٬۶۸۵٬۴۷۷٬۵۸۰٫۷');
  await expect(calculator.locator('.calc-price-card').first()).toContainText('تومان');
  expect(await calculator.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
});
