/** Browser contract tests with an explicitly mocked HTTP boundary, not PostgreSQL E2E proof. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const browserErrors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  browserErrors.set(page, errors);
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== 'http://127.0.0.1:5174') errors.push(`Unexpected external request: ${url.origin}`);
  });
  page.on('response', response => {
    if (response.status() >= 400 && !response.url().includes('/api/v1/')) errors.push(`Asset ${response.status()}: ${response.url()}`);
  });
});
test.afterEach(async ({ page }) => { expect(browserErrors.get(page)).toEqual([]); });

const userId = '00000000-0000-0000-0000-000000000001';
const batchId = '00000000-0000-0000-0000-000000000002';
const session = {
  user_id: userId, username: 'test.owner', display_name: 'مدیر آزمایشی',
  csrf_token: 'b'.repeat(64), is_owner: true,
  permissions: ['imports.add', 'imports.prices', 'imports.inventory', 'imports.categories', 'audit.view'],
};
const batch = {
  id: batchId, mode: 'prices', status: 'previewed', original_filename: 'daily.csv',
  created_by_id: userId, file_checksum: 'f'.repeat(64), currency_unit: 'rial',
  created_at: '2026-11-02T10:00:00Z', applied_at: null, rolled_back_at: null,
  scope_json: { price_date: '2026-11-02' }, mapping_json: { sku: 'sku', price: 'price' },
  summary_json: { add: 0, update: 1, unchanged: 0, skipped: 0, error: 0, preview_digest: 'a'.repeat(64) },
};
const row = { row_number: 1, sku: '001', action: 'update', errors: [],
  normalized_data: { source_row: 2, changes: { price_rial: 1000 }, warnings: [] },
  before_data: null, after_data: null, applied_at: null };

for (const width of [375, 768, 1440]) {
  test(`UX import receipt preserves long SKU and explains rollback at ${width}px`, async ({ page }, testInfo) => {
    const writes = await fixture(page);
    const sku = '0000-RC-89ff6ab17ac24634';
    await page.route(`**/api/v1/admin/imports/${batchId}**`, route => route.fulfill({ json: {
      batch: { ...batch, status: 'rolled_back', original_filename: 'آزمون-محصول-و-برگشت.xlsx',
        summary_json: { ...batch.summary_json, add: 1, update: 0 } },
      items: [{ ...row, sku, action: 'add', normalized_data: { source_row: 2,
        changes: { name: 'کالای ساختگی آزمون؛ منتشر نشود', is_draft: true, availability: 'عدم نمایش' },
        warnings: [{ message: 'دسته مشخص نیست؛ نیاز به بررسی انسانی دارد.' }] } }],
      total: 1, offset: 0, limit: 100, can_apply: false,
    } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/#/history/${batchId}`);
    await expect(page.getByRole('heading', { name: 'خلاصه طرح اولیه فایل؛ تغییرات برگشت داده شده‌اند' })).toBeVisible();
    await expect(page.getByText('تغییرات این فایل برگشت داده شدند.', { exact: false })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'عملیات اولیه', exact: true })).toBeVisible();
    const code = page.locator('.import-sku');
    await expect(code).toHaveText(sku);
    expect(await code.evaluate(element => ({
      direction: getComputedStyle(element).direction, whiteSpace: getComputedStyle(element).whiteSpace,
    }))).toEqual({ direction: 'ltr', whiteSpace: 'nowrap' });
    const region = page.getByRole('region', { name: 'ردیف‌های فایل؛ قابل پیمایش افقی با صفحه‌کلید و لمس' });
    await region.focus();
    await expect(region).toBeFocused();
    await expect(page.getByRole('button', { name: 'اعمال تغییرات تأییدشده' })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(writes).toEqual([]);
    if (width <= 760) {
      expect(await page.locator('.sidebar nav a.active').evaluate(element => {
        const row = element.getBoundingClientRect(), nav = element.parentElement!.getBoundingClientRect();
        return row.left >= nav.left - 1 && row.right <= nav.right + 1;
      })).toBe(true);
    }
    await page.screenshot({ path: testInfo.outputPath(`import-ux-${width}.png`), fullPage: true });
  });
}

async function fixture(page: Page, { owner = true, loggedIn = true } = {}) {
  let authenticated = loggedIn;
  let status = 'previewed';
  const accounts = [{ id: userId, username: 'test.owner', display_name: 'مدیر آزمایشی', is_owner: true,
    is_active: true, permissions: [] as string[], last_login_at: null, updated_at: '2026-11-02T10:00:00Z', revision: 'd'.repeat(64) }];
  const writes: { path: string; body: string | null; csrf: string | undefined }[] = [];
  const campaigns: Record<string, unknown>[] = [];
  const pageData = () => ({ batch: { ...batch, status }, items: [row], total: 1, offset: 0,
    limit: 100, can_apply: status === 'previewed' });
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const fulfill = (json: unknown, code = 200) => route.fulfill({ status: code, json });
    if (request.method() === 'POST') writes.push({ path, body: request.postData(), csrf: request.headers()['x-csrf-token'] });
    if (path.endsWith('/auth/me')) return fulfill(authenticated ? { ...session, is_owner: owner,
      permissions: owner ? session.permissions : ['imports.prices', 'imports.inventory'] } : { detail: 'ابتدا وارد شوید.' }, authenticated ? 200 : 401);
    if (path.endsWith('/admin/system/status')) return fulfill({ environment: 'staging', database: 'available', schema_revision: '0007',
      media: { state: 'available', active_version: null, product_count: null, activation_pending: null },
      publication: { state: 'available', active_version: null, product_count: null, activation_pending: false },
      recovery: { state: 'not_configured', backup: null, restore: null }, session_ttl_seconds: 28800,
      secure_cookies: true, timezone: 'Asia/Tehran', storage_currency: 'rial', public_currency: 'toman' });
    if (path.endsWith('/auth/login')) { authenticated = true; return fulfill(session); }
    if (path.endsWith('/auth/logout')) return route.fulfill({ status: 204 });
    if (path.endsWith('/admin/access-profiles')) return fulfill([
      { id: 'supply', label: 'تأمین کالا', description: 'به‌روزرسانی بدون انتشار', permissions: ['imports.add', 'imports.prices', 'imports.inventory', 'imports.categories', 'products.manage', 'media.manage'] },
      { id: 'marketing', label: 'مدیر بازاریابی', description: 'تأیید و انتشار', permissions: ['catalog.publish', 'reports.view', 'audit.view', 'campaigns.manage', 'media.manage'] },
    ]);
    if (path.endsWith('/imports/inspect')) return fulfill({ headers: ['sku', 'price'], row_count: 1,
      sheet_name: null, sheet_names: [], file_checksum: 'f'.repeat(64), sample: [{ sku: '001', price: 1000 }] });
    if (path.endsWith('/imports/preview')) return fulfill(pageData(), 201);
    if (path.endsWith('/apply')) { status = 'applied'; return fulfill({ ...batch, status }); }
    if (path.endsWith('/rollback')) { status = 'rolled_back'; return fulfill({ ...batch, status }); }
    if (path.endsWith(`/imports/${batchId}`)) return fulfill(pageData());
    if (path.endsWith('/imports')) return fulfill({ items: [{ ...batch, status }], total: 1, offset: 0, limit: 25 });
    if (path.endsWith('/users') && request.method() === 'POST') {
      const payload = request.postDataJSON();
      const created = { id: '00000000-0000-0000-0000-000000000003', username: payload.username,
        display_name: payload.display_name, is_owner: false, is_active: true,
        permissions: payload.permissions, last_login_at: null, updated_at: '2026-11-02T10:00:00Z', revision: 'e'.repeat(64) };
      accounts.push(created); return fulfill(created, 201);
    }
    if (path.endsWith('/users')) return fulfill({ items: accounts, total: accounts.length });
    if (path.endsWith('/audit')) return fulfill({ items: [], total: 0 });
    if (path.endsWith('/analytics')) {
      const period = new URL(request.url()).searchParams.get('period');
      return fulfill({ period, page_views: 2, product_views: 1, searches: 1, events: 4, engagement_percent: 50,
        categories: [{ id: userId, label: 'لوازم خانگی', count: 1, seconds: 0 }],
        products: [], searches_top: [], sources: [], devices: [], campaigns: [], utm_campaigns: [], branches: [], section_times: [], daily: [] });
    }
    if (path.endsWith('/campaigns')) {
      if (request.method() === 'POST') {
        const row = { ...request.postDataJSON(), id: batchId, state: 'disabled', revision: 'c'.repeat(64),
          created_at: '2026-11-02T10:00:00Z', updated_at: '2026-11-02T10:00:00Z' };
        campaigns.push(row); return fulfill(row);
      }
      return fulfill({ items: campaigns, total: campaigns.length, offset: 0, limit: 12 });
    }
    return fulfill({ detail: `Unmocked contract path: ${path}` }, 404);
  });
  return writes;
}

for (const width of [375, 768, 1440]) {
  test(`UX all administrative sections remain readable and read-only at ${width}px`, async ({ page }, testInfo) => {
    const writes = await fixture(page);
    await page.setViewportSize({ width, height: 960 });
    const screens = [
      ['imports', 'مرکز به‌روزرسانی هوشمند'], ['history', 'تاریخچه ورود اطلاعات'],
      ['users', 'مدیران و دسترسی‌ها'], ['audit', 'گزارش فعالیت مدیران'],
      ['campaigns', 'جشنواره‌ها و بنرها'], ['analytics', 'گزارش کاتالوگ هوشمند'],
      ['system', 'وضعیت سیستم و پشتیبان'],
    ];
    for (const [route, heading] of screens) {
      await page.goto(`/#/${route}`);
      await expect(page.locator('main h1')).toHaveText(heading);
      await page.evaluate(() => document.fonts.ready);
      if (route === 'campaigns') {
        await page.getByRole('button', { name: 'افزودن بنر یا جشنواره', exact: true }).click();
        await page.getByRole('button', { name: 'نوار جشنواره', exact: true }).click();
      }
      await expect(page.getByText('در حال دریافت اطلاعات…', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(await page.locator('html').getAttribute('dir')).toBe('rtl');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      const missingLabels = await page.locator('main input, main select, main textarea').evaluateAll(elements =>
        elements.filter(node => {
          const element = node as HTMLInputElement;
          return element.type !== 'hidden' && !element.labels?.length && !element.getAttribute('aria-label') && !element.getAttribute('aria-labelledby');
        }).length);
      expect(missingLabels, `${route}: every form control needs a label`).toBe(0);
      await page.screenshot({ path: testInfo.outputPath(`${route}-${width}.png`), fullPage: true });
      if (route === 'campaigns') {
        page.once('dialog', dialog => dialog.accept());
        await page.getByRole('button', { name: 'بستن ویرایشگر', exact: true }).click();
      }
    }
    expect(writes).toEqual([]);
  });
}

test('UX key text and primary hover retain readable contrast', async ({ page }) => {
  await fixture(page);
  await page.goto('/#/campaigns');
  const primary = page.getByRole('button', { name: 'افزودن بنر یا جشنواره', exact: true });
  await expect(primary).toBeVisible();
  async function ratios() {
    return page.evaluate(() => {
      const lum = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(value => {
        const v = value / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
      }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + .05) / (Math.min(lum(a), lum(b)) + .05);
      const button = getComputedStyle(document.querySelector('.primary')!);
      const text = getComputedStyle(document.querySelector('.page-heading p')!);
      return { button: ratio(button.color, button.backgroundColor),
        text: ratio(text.color, getComputedStyle(document.documentElement).backgroundColor) };
    });
  }
  expect((await ratios()).text).toBeGreaterThanOrEqual(4.5);
  expect((await ratios()).button).toBeGreaterThanOrEqual(4.5);
  await primary.hover();
  await expect.poll(async () => (await ratios()).button).toBeGreaterThanOrEqual(4.5);
});

test('Persian login clears password and stores no credentials in browser storage', async ({ page }) => {
  await fixture(page, { loggedIn: false });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ورود به پنل مدیریت' })).toBeVisible();
  await page.getByLabel('نام کاربری', { exact: true }).fill('test.owner');
  await page.getByLabel('رمز عبور', { exact: true }).fill('test-only-password-123');
  await page.getByRole('button', { name: 'ورود به پنل', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'مرکز به‌روزرسانی هوشمند' })).toBeVisible();
  await page.evaluate(() => document.fonts.load('14px Vazirmatn'));
  expect(await page.evaluate(() => document.fonts.check('14px Vazirmatn'))).toBe(true);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
});

test('owner sees real system settings and explicitly unconfigured recovery on mobile without writes', async ({ page }, testInfo) => {
  const writes = await fixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/system');
  await expect(page.getByRole('heading', { name: 'وضعیت سیستم و پشتیبان', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'تنظیمات فعلی', exact: true })).toBeVisible();
  await expect(page.getByText('اتصال گزارش پشتیبان تنظیم نشده است.', { exact: true })).toBeVisible();
  await expect(page.getByText('گزارشی ثبت نشده', { exact: true })).toHaveCount(2);
  await page.getByRole('button', { name: 'بازخوانی وضعیت سیستم', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'تنظیمات فعلی', exact: true })).toBeVisible();
  expect(writes).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('system-390px.png'), fullPage: true });
});

test('ordinary operators cannot fetch the owner system status route', async ({ page }) => {
  await fixture(page, { owner: false });
  const reads: string[] = [];
  page.on('request', request => { if (request.url().includes('/admin/system/status')) reads.push(request.url()); });
  await page.goto('/#/system');
  await expect(page.getByText('این بخش فقط در اختیار مدیرکل است.', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'وضعیت سیستم و پشتیبان', exact: true })).toHaveCount(0);
  expect(reads).toEqual([]);
});

test('malformed system report never becomes a successful recovery card', async ({ page }) => {
  await fixture(page);
  await page.route('**/api/v1/admin/system/status', route => route.fulfill({ json: { recovery: { state: 'reported' } } }));
  await page.goto('/#/system');
  await expect(page.getByRole('alert')).toContainText('گزارش وضعیت سیستم معتبر نیست');
  await expect(page.getByRole('heading', { name: 'تنظیمات فعلی', exact: true })).toHaveCount(0);
});

test('price preview does not apply until explicit confirmation; refresh clears confirmation', async ({ page }) => {
  const writes = await fixture(page);
  await page.goto('/');
  await page.getByRole('button', { name: /^قیمت روز/ }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'daily.csv', mimeType: 'text/csv', buffer: Buffer.from('sku,price\n001,1000\n') });
  await page.getByLabel('واحد قیمت داخل فایل').selectOption('rial');
  await page.getByRole('button', { name: 'ساخت پیش‌نمایش، بدون تغییر محصولات' }).click();
  const apply = page.getByRole('button', { name: 'اعمال تغییرات تأییدشده' });
  await expect(apply).toBeDisabled();
  expect(writes.filter(item => item.path.endsWith('/apply'))).toHaveLength(0);
  await page.getByRole('checkbox', { name: /پیش‌نمایش، واحد قیمت/ }).check();
  await expect(apply).toBeEnabled();
  await page.getByRole('button', { name: 'بازخوانی نتیجه' }).click();
  await expect(apply).toBeDisabled();
  await page.getByRole('checkbox', { name: /پیش‌نمایش، واحد قیمت/ }).check();
  await apply.click();
  await expect(page.getByText('تغییرات در دیتابیس ذخیره شدند.', { exact: false })).toBeVisible();
  const request = writes.find(item => item.path.endsWith('/apply'))!;
  expect(JSON.parse(request.body!)).toMatchObject({ confirmed: true, preview_digest: 'a'.repeat(64) });
  expect(request.csrf).toBe('b'.repeat(64));
  await expect(page.getByRole('button', { name: 'برگشت تغییرات این فایل' })).toBeDisabled();
  await page.screenshot({ path: '../.artifacts/admin-import-desktop.png', fullPage: true });
});

test('ordinary operators see only granted update modes and cannot navigate to accounts', async ({ page }) => {
  await fixture(page, { owner: false });
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'مدیران و دسترسی‌ها', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^محصول جدید/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^موجودی تعداد/ }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'stock.csv', mimeType: 'text/csv', buffer: Buffer.from('sku,quantity\n001,1\n') });
  await expect(page.getByLabel('روش تغییر موجودی')).toBeVisible();
  // No complete-snapshot choice is offered to a daily stock updater, even with stock access.
  await expect(page.getByRole('option', { name: 'جایگزینی کامل موجودی در محدوده مشخص' })).toHaveCount(0);
  await page.goto('/#/users');
  await expect(page.getByText('این بخش فقط در اختیار مدیرکل است.', { exact: true })).toBeVisible();
});

test('owner can open the real-account editor and activity report routes', async ({ page }) => {
  await fixture(page);
  await page.goto('/#/users');
  await expect(page.getByRole('heading', { name: 'تعریف مدیر جدید' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'به‌روزرسانی قیمت', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'افزودن محصول از فایل', exact: true })).not.toBeChecked();
  await page.getByRole('link', { name: 'گزارش‌ها', exact: true }).click();
  await page.getByRole('link', { name: 'گزارش فعالیت مدیران', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'گزارش فعالیت مدیران' })).toBeVisible();
});

test('usage report displays categories on a mobile viewport and excludes the removed cards', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page);
  await page.goto('/#/analytics');
  await expect(page.getByRole('heading', { name: 'گزارش کاتالوگ هوشمند' })).toBeVisible();
  await expect(page.getByText('لوازم خانگی', { exact: true })).toBeVisible();
  await expect(page.getByText('بازدیدهای جداگانه')).toHaveCount(0);
  const change = page.waitForResponse(row => row.url().includes('/admin/analytics?period=7d'));
  await page.getByRole('button', { name: '۷ روز', exact: true }).click();
  expect((await change).status()).toBe(200);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('campaign explicit save registers settings without preparing or publishing', async ({ page }) => {
  const writes = await fixture(page);
  await page.goto('/#/campaigns');
  await page.getByRole('button', { name: 'افزودن بنر یا جشنواره' }).click();
  await page.getByRole('button', { name: 'نوار جشنواره', exact: true }).click();
  await page.getByLabel('عنوان', { exact: true }).fill('جشنواره تست');
  const save = page.getByRole('button', { name: 'ذخیره جشنواره', exact: true });
  expect(writes).toEqual([]);
  await save.click();
  await expect(page.getByText('«جشنواره تست» ذخیره شد', { exact: false })).toBeVisible();
  expect(writes.map(row => row.path)).toEqual(['/api/v1/admin/campaigns']);
  expect(JSON.parse(writes[0].body!)).toMatchObject({ confirmed: true, is_enabled: false });
});

test('mobile RTL layout fits viewport and makes history accessible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'مرکز به‌روزرسانی هوشمند' })).toBeVisible();
  expect(await page.locator('html').getAttribute('dir')).toBe('rtl');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.getByRole('link', { name: 'تاریخچه فایل‌ها', exact: true }).click();
  await expect(page.getByRole('link', { name: 'مشاهده جزئیات', exact: true })).toBeVisible();
  await page.screenshot({ path: '../.artifacts/admin-history-mobile.png', fullPage: true });
});

test('owner creates an operator with selected grants and no owner privilege field', async ({ page }) => {
  const writes = await fixture(page);
  await page.goto('/#/users');
  await page.getByLabel('نام نمایشی', { exact: true }).fill('مدیر موجودی');
  await page.getByLabel('نام کاربری', { exact: true }).fill('manager.inventory');
  await page.getByLabel('رمز جدید', { exact: true }).fill('test-only-password-123');
  await page.getByLabel('تکرار رمز جدید', { exact: true }).fill('test-only-password-123');
  await page.getByRole('checkbox', { name: 'به‌روزرسانی قیمت', exact: true }).uncheck();
  await page.getByRole('button', { name: 'ساخت حساب مدیر', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ویرایش مدیر موجودی' })).toBeVisible();
  const body = JSON.parse(writes.find(item => item.path.endsWith('/users'))!.body!);
  expect(body.permissions).toEqual(['imports.inventory']);
  expect(body).not.toHaveProperty('is_owner');
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
});

test('keyboard skip link moves focus to content without changing the current page', async ({ page }) => {
  await fixture(page);
  await page.goto('/#/history');
  await expect(page.getByRole('heading', { name: 'تاریخچه ورود اطلاعات' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'رفتن به محتوای اصلی', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeFocused();
  expect(new URL(page.url()).hash).toBe('#/history');
});

for (const viewport of [{ width: 375, height: 900 }, { width: 768, height: 1000 }, { width: 1440, height: 1000 }]) {
  test(`refined workspace navigation and login at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const writes = await fixture(page);
    await page.goto('/#/imports');
    const current = page.getByRole('navigation', { name: 'منوی مدیریت' }).getByRole('link', { name: 'مرکز به‌روزرسانی', exact: true });
    await expect(current).toHaveAttribute('aria-current', 'page');
    await expect(current.locator('svg')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByRole('link', { name: 'مشاهده کاتالوگ', exact: true })).toHaveAttribute('rel', 'noopener noreferrer');
    expect(await page.locator('.brand img').evaluate(node => {
      const style = getComputedStyle(node);
      return [style.backgroundColor, style.padding, style.borderRadius];
    })).toEqual(['rgba(0, 0, 0, 0)', '0px', '0px']);
    if (viewport.width === 375) {
      const toggle = page.getByRole('button', { name: 'همه بخش‌ها', exact: true });
      await toggle.click();
      await expect(page.getByRole('button', { name: 'بستن فهرست', exact: true })).toHaveAttribute('aria-expanded', 'true');
      await page.getByRole('link', { name: 'گزارش‌ها', exact: true }).click();
      await page.getByRole('link', { name: 'گزارش فعالیت مدیران', exact: true }).click();
      await expect(page.getByRole('button', { name: 'همه بخش‌ها', exact: true })).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByRole('heading', { name: 'گزارش فعالیت مدیران', exact: true })).toBeVisible();
      await page.goto('/#/imports');
      await expect(page.locator('.sidebar-note')).toBeHidden();
    }
    await page.evaluate(() => document.fonts.ready);
    await expect(page.getByRole('heading', { name: 'مرکز به‌روزرسانی هوشمند', exact: true })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const screenshot = (name: string) => fileURLToPath(new URL(`../../../.artifacts/ui-review-20261110/${name}-${viewport.width}.png`, import.meta.url));
    await page.screenshot({ path: screenshot('workspace') });
    expect(writes).toEqual([]);
    // Account/login rendering is mocked; no server account or real password is used.
    await page.getByRole('button', { name: 'خروج', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'ورود به پنل مدیریت', exact: true })).toBeVisible();
    const password = page.getByLabel('رمز عبور', { exact: true });
    expect(await page.locator('.login-intro img').evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    await expect(password).toHaveAttribute('type', 'password');
    await page.getByRole('checkbox', { name: 'نمایش رمز عبور', exact: true }).check();
    await expect(password).toHaveAttribute('type', 'text');
    await page.getByRole('checkbox', { name: 'نمایش رمز عبور', exact: true }).uncheck();
    await password.focus();
    await expect(password).toBeFocused();
    await page.screenshot({ path: screenshot('login') });
  });
}

test('workspace loading, permission and error remain explicit without mutations', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  const writes = await fixture(page, { owner: false });
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/v1/auth/me', async route => {
    await waiting;
    return route.fulfill({ json: { ...session, is_owner: false, permissions: ['imports.prices'] } });
  });
  try {
    await page.goto('/#/imports', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('status')).toHaveText('در حال دریافت اطلاعات…');
    await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/ui-review-20261110/loading-375.png', import.meta.url)) });
    release();
    await expect(page.getByRole('heading', { name: 'مرکز به‌روزرسانی هوشمند' })).toBeVisible();
    await page.goto('/#/users');
    await expect(page.getByRole('alert')).toContainText('این بخش فقط در اختیار مدیرکل است.');
    await expect(page.getByRole('link', { name: 'مدیران و دسترسی‌ها', exact: true })).toHaveCount(0);
    await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/ui-review-20261110/permission-375.png', import.meta.url)) });
    await page.route('**/api/v1/admin/imports?**', route => route.fulfill({ status: 503, json: { detail: 'دریافت تاریخچه ممکن نشد؛ ارتباط را بررسی کنید.' } }));
    await page.goto('/#/history');
    await expect(page.getByRole('alert')).toContainText('دریافت تاریخچه ممکن نشد');
    await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/ui-review-20261110/error-375.png', import.meta.url)) });
    expect(writes).toEqual([]);
  } finally { release(); }
});
