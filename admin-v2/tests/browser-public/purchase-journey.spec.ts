import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
const id = (n: number) => `30000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const PHONE = '09999999999'; // Synthetic; no dial/navigation to a telephone URI in tests.
async function fixture(page: Page, mode = 'success') {
  const writes: { path: string; body: any; cookie?: string }[] = [];
  const data = { schema_version: 1, brands: [], categories: [], campaigns: [], products: [1, 2].map(n => ({ id: id(n), sku: `000${n}`, name: `کالای ساختگی ${n}`, brand_id: null, brand_name: null, category_id: null, category_path: [], availability_status: n === 1 ? 'موجود' : 'ناموجود', price_rial: null, price_business_date: null, description: 'اطلاعات واقعی محصول در این قسمت نمایش داده می‌شود.', specifications: {}, tags: ['آزمون'], images: [] })) };
  const bytes = JSON.stringify(data), sha = createHash('sha256').update(bytes).digest('hex'), version = `v1-${sha}`;
  let attempts = 0;
  await page.route('**/api/v1/**', route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (req.method() !== 'GET') writes.push({ path, body: req.postDataJSON(), cookie: req.headers()['cookie'] });
    if (path.endsWith('/current')) return route.fulfill({ json: { format_version: 1, version, data_sha256: sha, product_count: 2, activated_at: '2026-11-30T10:00:00Z', revision: 'a'.repeat(64), data_url: `/api/v1/catalog/versions/${version}/data.json` } });
    if (path.endsWith('/data.json')) return route.fulfill({ body: bytes, contentType: 'application/json' });
    if (path.endsWith('/contact-options')) return route.fulfill({ json: { phone: '0214170300', extension: '2', callback_available: true } });
    if (path.endsWith('/contact-requests')) {
      attempts++;
      if (mode === 'uncertain' && attempts === 1) return route.fulfill({ status: 503, json: { detail: 'synthetic unavailable' } });
      if (mode === 'limited') return route.fulfill({ status: 429, json: { detail: 'limited' } });
      return route.fulfill({ status: 202, json: { received: true, reference: id(80) } });
    }
    return route.fulfill({ status: 204 });
  });
  return { writes, submissions: () => writes.filter(row => row.path.endsWith('/contact-requests')), version };
}
async function openPhone(page: Page) {
  await page.goto('/'); await expect(page.locator('#productGrid .product-card')).toHaveCount(2);
  await page.locator('#productGrid .product-card').first().click();
  await expect(page.locator('.product-modal')).toHaveCSS('opacity', '1');
  await page.getByRole('button', { name: 'ادامه مسیر', exact: true }).click();
  await page.getByRole('button', { name: /تماس تلفنی/ }).click();
  await expect(page.getByLabel('شماره همراه', { exact: true })).toBeVisible();
  await page.getByLabel('نام و نام خانوادگی', { exact: true }).fill('مشتری ساختگی');
}

test('the supplied HTML demonstrates selection, physical and phone routes without sending a real request', async ({ page }) => {
  const reference = new URL('../fixtures/product-journey-reference.html', import.meta.url);
  const original = readFileSync(reference);
  const posts: string[] = []; page.on('request', req => { if (req.method() === 'POST') posts.push(req.url()); });
  await page.route('**/reference-preview', route => route.fulfill({ body: original, contentType: 'text/html; charset=utf-8' }));
  await page.goto('/reference-preview'); await page.getByRole('button', { name: /اسپیکر بلوتوثی/ }).click();
  await page.getByRole('button', { name: 'ادامه مسیر', exact: true }).click();
  await expect(page.locator('#summaryName')).toHaveText('اسپیکر بلوتوثی');
  await page.locator('#physicalBtn').click(); await expect(page.locator('#physicalDetails')).toBeVisible();
  await page.locator('#phoneBtn').click(); await page.locator('#phoneInput').fill(PHONE);
  await page.getByRole('button', { name: 'ثبت شماره', exact: true }).click(); await expect(page.locator('#successMsg')).toBeVisible();
  expect(posts).toEqual([]); expect(readFileSync(reference)).toEqual(original);
});

for (const [width, scheme] of [[375, 'light'], [1440, 'dark']] as const) test(`product journey and a real receipt contract at ${width}px ${scheme}`, async ({ page, context }) => {
  const state = await fixture(page); await context.addCookies([{ name: 'xpoint_admin_session', value: 'synthetic-management-cookie', url: 'http://127.0.0.1:5175' }]);
  await page.emulateMedia({ colorScheme: scheme }); await page.setViewportSize({ width, height: 1000 }); await openPhone(page);
  await expect(page.getByRole('link', { name: /تماس با امور مشتریان/ })).toHaveAttribute('href', 'tel:0214170300;ext=2');
  await expect(page.locator('.journey-direct')).toContainText('داخلی ۲');
  const extensionHint = page.locator('.journey-direct .journey-hint');
  await expect(extensionHint).toHaveText('پس از اتصال، داخلی ۲ را بگیرید.');
  await expect(extensionHint).toHaveCSS('font-weight', '800');
  expect(await extensionHint.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(16);
  await expect(extensionHint).toHaveCSS('border-inline-start-width', '4px');
  await page.getByRole('button', { name: /خرید حضوری/ }).click();
  await expect(page.getByRole('link', { name: 'آدرس و مسیر فروشگاه‌ها', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'آدرس و مسیر فروشگاه‌ها', exact: true })).toHaveAttribute('href', '/branches/');
  await page.getByRole('button', { name: /تماس تلفنی/ }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const axe = await new AxeBuilder({ page }).include('.product-modal').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) }))).toEqual([]);
  await page.screenshot({ path: `../.artifacts/purchase-journey-browser/phone-${width}-${scheme}.png` });
  await page.getByRole('button', { name: 'ثبت درخواست تماس', exact: true }).click();
  await expect(page.locator('#journeyContactResult')).toContainText('شماره همراه ۱۱ رقمی'); expect(state.submissions()).toEqual([]);
  await page.getByLabel('شماره همراه', { exact: true }).fill('۰۹۹۹۹۹۹۹۹۹۹');
  await page.getByLabel('نام و نام خانوادگی', { exact: true }).clear();
  await page.getByRole('button', { name: 'ثبت درخواست تماس', exact: true }).click();
  await expect(page.locator('#journeyContactResult')).toContainText('نام و نام خانوادگی معتبر'); expect(state.submissions()).toEqual([]);
  await page.getByLabel('نام و نام خانوادگی', { exact: true }).fill('مشتری ساختگی');
  await page.getByRole('button', { name: 'ثبت درخواست تماس', exact: true }).click();
  await expect(page.locator('#journeyContactResult')).toContainText('اجازه تماس'); expect(state.submissions()).toEqual([]);
  await page.locator('.journey-consent input').check(); await page.getByRole('button', { name: 'ثبت درخواست تماس', exact: true }).click();
  await expect(page.locator('#journeyContactResult')).toContainText('درخواست تماس درباره «کالای ساختگی 1» ثبت شد');
  expect(state.submissions()).toHaveLength(1);
  expect(state.submissions()[0].body).toMatchObject({ phone: PHONE, product_id: id(1), snapshot_version: state.version, consent: true });
  expect(state.submissions()[0].cookie).toBeUndefined();
  expect(state.writes.filter(row => row.path.includes('/analytics/')).every(row => !JSON.stringify(row.body).includes(PHONE))).toBe(true);
});

test('uncertain submission does not fake success or auto retry; manual recheck keeps the same request ID', async ({ page }) => {
  const state = await fixture(page, 'uncertain'); await openPhone(page);
  await page.getByLabel('شماره همراه', { exact: true }).fill(PHONE); await page.locator('.journey-consent input').check();
  await page.getByRole('button', { name: 'ثبت درخواست تماس', exact: true }).click();
  await expect(page.locator('#journeyContactResult')).toContainText('تأیید ثبت دریافت نشد');
  await expect(page.getByLabel('شماره همراه', { exact: true })).toBeDisabled(); expect(state.submissions()).toHaveLength(1);
  await page.getByRole('button', { name: 'بررسی دوباره ثبت درخواست', exact: true }).click();
  await expect(page.locator('#journeyContactResult')).toContainText('ثبت شد'); expect(state.submissions()).toHaveLength(2);
  expect(state.submissions()[0].body).toEqual(state.submissions()[1].body);
});
test('switching products clears the phone and binds the next request to the newly selected product', async ({ page }) => {
  const state = await fixture(page); await openPhone(page); await page.getByLabel('شماره همراه', { exact: true }).fill(PHONE);
  await page.locator('#modalRelatedProducts button').first().click();
  await expect(page.locator('#modalProductName')).toHaveText('کالای ساختگی 2');
  await page.getByRole('button', { name: 'ادامه مسیر', exact: true }).click(); await page.getByRole('button', { name: /تماس تلفنی/ }).click();
  await expect(page.getByLabel('شماره همراه', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('نام و نام خانوادگی', { exact: true })).toHaveValue('');
  expect(state.submissions()).toEqual([]);
  await page.getByLabel('نام و نام خانوادگی', { exact: true }).fill('مشتری دوم ساختگی');
  await page.getByLabel('شماره همراه', { exact: true }).fill(PHONE); await page.locator('.journey-consent input').check();
  await page.getByRole('button', { name: 'ثبت درخواست تماس', exact: true }).click();
  await expect(page.locator('#journeyContactResult')).toContainText('«کالای ساختگی 2»');
  expect(state.submissions()[0].body.product_id).toBe(id(2));
});
test('rate limiting stays a visible failure with no successful registration message', async ({ page }) => {
  const state = await fixture(page, 'limited'); await openPhone(page);
  await page.getByLabel('شماره همراه', { exact: true }).fill(PHONE); await page.locator('.journey-consent input').check();
  await page.getByRole('button', { name: 'ثبت درخواست تماس', exact: true }).click();
  await expect(page.locator('#journeyContactResult')).toContainText('حد مجاز'); expect(state.submissions()).toHaveLength(1);
  await expect(page.locator('.journey-success')).toHaveCount(0);
});
test('keyboard focus stays inside the product dialog and close clears the contact form', async ({ page }) => {
  await fixture(page); await openPhone(page); await page.getByLabel('شماره همراه', { exact: true }).fill(PHONE);
  const close = page.getByRole('button', { name: 'بستن', exact: true }); await close.focus();
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)).toBe(true);
  await page.keyboard.press('Tab'); await expect(close).toBeFocused();
  await page.keyboard.press('Escape'); await expect(page.locator('#productModal')).toBeHidden();
  await page.locator('#productGrid .product-card').first().click();
  await page.getByRole('button', { name: 'ادامه مسیر', exact: true }).click(); await page.getByRole('button', { name: /تماس تلفنی/ }).click();
  await expect(page.getByLabel('شماره همراه', { exact: true })).toHaveValue('');
});

test('guidance and manual theme actions reach anonymous reporting without contact details', async ({ page }) => {
  const state = await fixture(page); await openPhone(page);
  await page.getByRole('button', { name: /خرید حضوری/ }).click();
  await page.getByRole('link', { name: 'آدرس و مسیر فروشگاه‌ها', exact: true }).evaluate(link => link.addEventListener('click', event => event.preventDefault()));
  await page.getByRole('link', { name: 'آدرس و مسیر فروشگاه‌ها', exact: true }).click();
  await page.getByRole('button', { name: /تماس تلفنی/ }).click();
  const call = page.getByRole('link', { name: /تماس با امور مشتریان/ });
  await call.evaluate(link => link.addEventListener('click', event => event.preventDefault())); await call.click();
  await page.getByLabel('شماره همراه', { exact: true }).fill(PHONE);
  await page.keyboard.press('Escape'); await page.getByLabel('تنظیمات نمایش', { exact: true }).click();
  await page.getByLabel('پوستهٔ نمایش', { exact: true }).selectOption('dark');
  await expect.poll(() => state.writes.filter(row => row.path.endsWith('/analytics/events')).flatMap(row => row.body.events).map(e => e.name)).toEqual(expect.arrayContaining(['journey_start', 'purchase_physical', 'purchase_phone', 'branch_locator_click', 'customer_service_click', 'theme_change']));
  const telemetry = JSON.stringify(state.writes.filter(row => row.path.endsWith('/analytics/events')));
  expect(telemetry).not.toContain(PHONE); expect(telemetry).not.toContain('callback_received');
  expect(telemetry).not.toContain('مشتری ساختگی');
});
