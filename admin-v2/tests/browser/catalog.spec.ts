/** Real Chrome UI / mocked HTTP contract tests. These are not browser-to-PostgreSQL proof. */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { Page as BrowserPage } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { Brand, Category, Product } from '../../src/catalog-model';

const rootId = '10000000-0000-0000-0000-000000000001';
const fridgeId = '10000000-0000-0000-0000-000000000002';
const leafId = '10000000-0000-0000-0000-000000000003';
const digitalId = '10000000-0000-0000-0000-000000000004';
const mobileId = '10000000-0000-0000-0000-000000000005';
const brandId = '20000000-0000-0000-0000-000000000001';
const productId = '30000000-0000-0000-0000-000000000001';
const secondId = '30000000-0000-0000-0000-000000000002';
const stamp = '2026-11-03T06:00:00Z';
const errors = new WeakMap<BrowserPage, string[]>();

for (const width of [375, 768, 1440]) test(`axe WCAG checks product list, form and quick dialog at ${width}px`, async ({ page }) => {
  await setup(page);
  await page.setViewportSize({ width, height: 960 });
  for (const path of ['products', `products/${productId}`]) {
    await page.goto(`/#/${path}`);
    await expect(page.getByRole('heading', { name: path === 'products' ? 'مدیریت کالاها' : 'پرونده کالا', exact: true })).toBeVisible();
    await expect(page.getByText('در حال دریافت')).toHaveCount(0);
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(result.violations.map(item => ({ id: item.id, impact: item.impact, targets: item.nodes.map(node => node.target) }))).toEqual([]);
  }
  await page.goto('/#/products');
  await page.getByRole('button', { name: 'ویرایش سریع 0012', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'ویرایش سریع قیمت و موجودی', exact: true });
  await expect(dialog).toBeVisible();
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(result.violations.map(item => ({ id: item.id, impact: item.impact, targets: item.nodes.map(node => node.target) }))).toEqual([]);
});

test('validated price and inventory forms preserve inputs and reject invalid values without writes', async ({ page }) => {
  const state = await setup(page);
  await page.goto(`/#/products/${productId}`);
  const price = page.getByRole('region', { name: 'ثبت قیمت روز', exact: true });
  await price.getByLabel('قیمت جدید', { exact: true }).fill('۱۱۰');
  await price.getByRole('combobox', { name: 'واحد قیمت جدید', exact: true }).selectOption('toman');
  await price.getByLabel('تاریخ قیمت روز (میلادی)', { exact: true }).fill('2099-01-01');
  await price.getByRole('checkbox', { name: 'مبلغ، واحد و تاریخ قیمت را تأیید می‌کنم.', exact: true }).check();
  await price.getByRole('button', { name: 'ثبت قیمت روز تأییدشده', exact: true }).click();
  await expect(price.getByText('تاریخ معتبر و حداکثر امروز را وارد کنید.', { exact: true })).toBeVisible();
  await expect(price.getByLabel('قیمت جدید', { exact: true })).toHaveValue('۱۱۰');
  const stock = page.getByRole('region', { name: 'تغییر موجودی مستقل ستاد', exact: true });
  await stock.getByRole('checkbox', { name: 'تعداد مستقل ستاد تغییر کند', exact: true }).check();
  await stock.getByLabel('تعداد جدید ستاد؛ خالی یعنی نامشخص', { exact: true }).fill('-1');
  await stock.getByRole('checkbox', { name: 'تغییر موجودی مستقل ستاد را تأیید می‌کنم.', exact: true }).check();
  await stock.getByRole('button', { name: 'ذخیره موجودی تأییدشده', exact: true }).click();
  await expect(stock.getByLabel('تعداد جدید ستاد؛ خالی یعنی نامشخص', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  expect(state.writes).toEqual([]);
});

for (const width of [375, 768, 1440]) test(`form save buttons stay below confirmations at ${width}px`, async ({ page }) => {
  await setup(page);
  await page.setViewportSize({ width, height: 960 });
  await page.goto(`/#/products/${productId}`);
  for (const [name, checkbox, button] of [
    ['ثبت قیمت روز', 'مبلغ، واحد و تاریخ قیمت را تأیید می‌کنم.', 'ثبت قیمت روز تأییدشده'],
    ['تغییر موجودی مستقل ستاد', 'تغییر موجودی مستقل ستاد را تأیید می‌کنم.', 'ذخیره موجودی تأییدشده'],
  ]) {
    const region = page.getByRole('region', { name, exact: true });
    const confirmation = await region.getByRole('checkbox', { name: checkbox, exact: true }).boundingBox();
    const save = await region.getByRole('button', { name: button, exact: true }).boundingBox();
    expect(confirmation).not.toBeNull(); expect(save).not.toBeNull();
    expect(save!.y).toBeGreaterThanOrEqual(confirmation!.y + confirmation!.height);
  }
});

test('one-click product scopes preserve search, reset selection and never write data', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/#/products');
  await page.getByRole('checkbox', { name: 'انتخاب کالای 0012', exact: true }).check();
  await page.getByLabel('جست‌وجوی کالا', { exact: true }).fill('0012');
  const filtered = page.waitForRequest(row => row.method() === 'GET' && row.url().includes('/admin/products?') && row.url().includes('missing_price=true'));
  await page.getByRole('group', { name: 'فیلترهای سریع کالا' }).getByRole('button', { name: 'بدون قیمت', exact: true }).click();
  const query = new URL((await filtered).url()).searchParams;
  expect(query.get('q')).toBe('0012'); expect(query.get('missing_price')).toBe('true');
  expect(query.has('availability')).toBe(false);
  await expect(page.getByRole('checkbox', { name: 'انتخاب کالای 0012', exact: true })).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'بدون قیمت', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const all = page.waitForRequest(row => row.method() === 'GET' && row.url().includes('/admin/products?') && !row.url().includes('missing_price'));
  await page.getByRole('group', { name: 'فیلترهای سریع کالا' }).getByRole('button', { name: 'همه کالاها', exact: true }).click();
  expect(new URL((await all).url()).searchParams.get('q')).toBe('0012');
  expect(state.writes).toEqual([]);
});

test('catalog structure combines existing routes with permission-aware tabs', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/#/products');
  const navigation = page.getByRole('navigation', { name: 'منوی مدیریت', exact: true });
  await expect(navigation.getByRole('link')).toHaveCount(5);
  await expect(navigation.getByRole('link', { name: 'ساختار کاتالوگ', exact: true })).toHaveCount(0);
  await expect(navigation.getByRole('link', { name: 'برندها', exact: true })).toHaveCount(0);
  await page.getByRole('navigation', { name: 'کالا و ابزارهای مرتبط', exact: true }).getByRole('link', { name: 'ساختار کاتالوگ', exact: true }).click();
  const tabs = page.getByRole('navigation', { name: 'ساختار کاتالوگ', exact: true });
  await tabs.getByRole('link', { name: 'برندها', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'مدیریت برندها', exact: true })).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'برندها', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(state.writes).toEqual([]);
});

for (const viewport of [{ width: 375, height: 900 }, { width: 768, height: 1000 }, { width: 1440, height: 1000 }]) {
  test(`refined product workspace renders at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const state = await setup(page);
    await page.goto('/#/products');
    await expect(page.getByRole('heading', { name: 'مدیریت کالاها', exact: true })).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(2);
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: fileURLToPath(new URL(`../../../.artifacts/ui-review-20261110/products-${viewport.width}.png`, import.meta.url)) });
    if (viewport.width === 375) {
      const region = page.getByRole('region', { name: 'فهرست کالاها، قیمت و موجودی', exact: true });
      expect(await region.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await expect(page.locator('td[data-label="قیمت به ریال"]').first()).toBeVisible();
      await expect(page.getByRole('checkbox', { name: 'انتخاب کالاهای غیرآرشیو این صفحه', exact: true })).toBeVisible();
      await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/ui-review-20261110/products-375-full.png', import.meta.url)), fullPage: true });
    }
    expect(state.writes).toEqual([]);
  });
}
for (const width of [375, 768, 1440]) test(`quick price and inventory use fresh revisions in place at ${width}px`, async ({ page }) => {
  const state = await setup(page);
  await page.setViewportSize({ width, height: 1000 }); await page.goto('/#/products');
  await page.getByRole('button', { name: 'ویرایش سریع 0012', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'ویرایش سریع قیمت و موجودی', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('قیمت جدید', { exact: true })).toBeVisible();
  await dialog.getByLabel('قیمت جدید', { exact: true }).fill('110');
  await dialog.getByRole('combobox', { name: 'واحد قیمت جدید', exact: true }).selectOption('toman');
  await dialog.getByRole('checkbox', { name: 'مبلغ، واحد و تاریخ قیمت را تأیید می‌کنم.', exact: true }).check();
  await dialog.getByRole('button', { name: 'ثبت قیمت روز تأییدشده', exact: true }).click();
  await expect(dialog.getByText('قیمت روز ثبت شد؛ موجودی تغییر نکرد.', { exact: false })).toBeVisible();
  const revision = state.products[0].revision;
  await dialog.getByRole('combobox', { name: 'چه چیزی را تغییر می‌دهید؟', exact: true }).selectOption('inventory');
  await dialog.getByRole('combobox', { name: 'وضعیت جدید موجودی', exact: true }).selectOption('موجود');
  await dialog.getByRole('checkbox', { name: 'تغییر موجودی مستقل ستاد را تأیید می‌کنم.', exact: true }).check();
  await dialog.getByRole('button', { name: 'ذخیره موجودی تأییدشده', exact: true }).click();
  await expect(dialog.getByText('موجودی ثبت شد؛ قیمت تغییر نکرد.', { exact: false })).toBeVisible();
  expect(state.writes.map(row => row.path)).toEqual([`/admin/products/${productId}/price`, `/admin/products/${productId}/inventory`]);
  expect(state.writes[0].json).toMatchObject({ amount: '110', currency: 'toman', expected_revision: 'a'.repeat(64) });
  expect(state.writes[1].json).toEqual({ availability_status: 'موجود', confirmed: true, expected_revision: revision });
  expect(state.products[0].hq_quantity).toBe(7); expect(state.products[0].current_price_rial).toBe('1100');
  expect(state.reads.some(url => url.endsWith(`/products/${productId}`))).toBe(true);
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: fileURLToPath(new URL(`../../../.artifacts/ui-review-20261110/quick-editor-${width}.png`, import.meta.url)) });
  await dialog.getByRole('button', { name: 'بستن ویرایش سریع', exact: true }).click();
  await expect(dialog).toHaveCount(0); await expect(page).toHaveURL(/#\/products$/);
});

test('quick stock-only access excludes price and dirty Escape preserves the form', async ({ page }) => {
  const state = await setup(page, { owner: false, grants: ['imports.inventory'] });
  await page.goto('/#/products'); await page.getByRole('button', { name: 'ویرایش سریع 0012', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('قیمت جدید', { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: 'چه چیزی را تغییر می‌دهید؟', exact: true }).locator('option')).toHaveCount(1);
  await dialog.getByRole('combobox', { name: 'وضعیت جدید موجودی', exact: true }).selectOption('موجود');
  page.once('dialog', prompt => prompt.dismiss()); await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible(); await expect(dialog.getByRole('combobox', { name: 'وضعیت جدید موجودی', exact: true })).toHaveValue('موجود');
  page.once('dialog', prompt => prompt.accept()); await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test('unsaved product guards route, refresh and navigation back without losing draft', async ({ page }) => {
  const state = await setup(page); await page.goto(`/#/products/${productId}`);
  const name = page.getByLabel('نام کالا', { exact: true }); await name.fill('تغییر ذخیره‌نشده');
  page.once('dialog', prompt => prompt.dismiss()); await page.getByRole('link', { name: 'گزارش‌ها', exact: true }).click();
  await expect(name).toHaveValue('تغییر ذخیره‌نشده');
  page.once('dialog', prompt => prompt.dismiss()); await page.getByRole('button', { name: 'بازخوانی پرونده', exact: true }).click();
  await expect(name).toHaveValue('تغییر ذخیره‌نشده');
  page.once('dialog', prompt => prompt.dismiss()); await page.evaluate(() => { location.hash = '/imports'; });
  await expect(page).toHaveURL(new RegExp(productId)); await expect(name).toHaveValue('تغییر ذخیره‌نشده');
  page.once('dialog', prompt => prompt.accept()); await page.getByRole('link', { name: 'مرکز به‌روزرسانی', exact: true }).click();
  await expect(name).toHaveCount(0); expect(state.writes).toEqual([]);
});

test('floating desktop navigation collapses without changing route or writes', async ({ page }) => {
  const state = await setup(page); await page.goto('/#/products');
  const nav = page.getByRole('navigation', { name: 'منوی مدیریت', exact: true });
  await expect(nav.getByRole('link')).toHaveCount(5);
  await page.getByRole('button', { name: 'جمع‌کردن منو', exact: true }).click();
  await expect(page.getByRole('button', { name: 'بازکردن منو', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByRole('link', { name: 'مدیریت کالاها', exact: true })).toBeVisible();
  expect(await page.locator('.sidebar').evaluate(node => node.clientWidth)).toBeLessThan(110);
  await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/ui-review-20261110/sidebar-compact-1440.png', import.meta.url)) });
  await nav.getByRole('link', { name: 'گزارش‌ها', exact: true }).click(); await expect(page).toHaveURL(/#\/analytics$/);
  await page.getByRole('button', { name: 'بازکردن منو', exact: true }).click();
  await expect(page.getByRole('button', { name: 'جمع‌کردن منو', exact: true })).toHaveAttribute('aria-expanded', 'true');
  expect(state.writes).toEqual([]);
});

test('saving a price cannot silently discard a different metadata draft', async ({ page }) => {
  const state = await setup(page); await page.goto(`/#/products/${productId}`);
  await page.getByLabel('نام کالا', { exact: true }).fill('ذخیره نشده');
  await page.getByLabel('قیمت جدید', { exact: true }).fill('110');
  await page.getByRole('combobox', { name: 'واحد قیمت جدید', exact: true }).selectOption('toman');
  await page.getByRole('checkbox', { name: 'مبلغ، واحد و تاریخ قیمت را تأیید می‌کنم.', exact: true }).check();
  page.once('dialog', prompt => prompt.dismiss());
  await page.getByRole('button', { name: 'ثبت قیمت روز تأییدشده', exact: true }).click();
  await expect(page.getByLabel('نام کالا', { exact: true })).toHaveValue('ذخیره نشده');
  expect(state.writes).toEqual([]);
  page.once('dialog', prompt => prompt.accept());
  await page.getByRole('button', { name: 'ثبت قیمت روز تأییدشده', exact: true }).click();
  await expect(page.getByText('قیمت روز ثبت شد.', { exact: false })).toBeVisible();
  expect(state.writes).toHaveLength(1); expect(state.products[0].name).toBe('یخچال آزمایشی');
});

test('quick edit conflict retains draft and blocks retry until a fresh record is opened', async ({ page }) => {
  const state = await setup(page); let attempts = 0;
  await page.route(`**/api/v1/admin/products/${productId}/price`, route => { attempts++; return route.fulfill({ status: 409, json: { detail: 'اطلاعات هم‌زمان تغییر کرده است.' } }); });
  await page.goto('/#/products'); await page.getByRole('button', { name: 'ویرایش سریع 0012', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('قیمت جدید', { exact: true }).fill('110');
  await dialog.getByRole('combobox', { name: 'واحد قیمت جدید', exact: true }).selectOption('toman');
  await dialog.getByRole('checkbox', { name: 'مبلغ، واحد و تاریخ قیمت را تأیید می‌کنم.', exact: true }).check();
  await dialog.getByRole('button', { name: 'ثبت قیمت روز تأییدشده', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('بازخوانی');
  await expect(dialog.getByLabel('قیمت جدید', { exact: true })).toHaveValue('110');
  await expect(dialog.getByRole('button', { name: 'ثبت قیمت روز تأییدشده', exact: true })).toBeDisabled();
  expect(attempts).toBe(1);
  page.once('dialog', prompt => prompt.accept()); await dialog.getByRole('button', { name: 'بستن و بازخوانی فهرست', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'ویرایش سریع 0012', exact: true }).click();
  await expect(dialog.getByLabel('قیمت جدید', { exact: true })).toBeEmpty();
  expect(state.reads.filter(url => url.endsWith(`/products/${productId}`)).length).toBeGreaterThanOrEqual(2);
  expect(attempts).toBe(1); expect(state.writes).toEqual([]);
});

test.beforeEach(async ({ page }) => {
  const list: string[] = []; errors.set(page, list);
  page.on('pageerror', error => list.push(error.message));
  page.on('console', entry => { if (entry.type() === 'error' && /same key|Each child|Cannot update a component/i.test(entry.text())) list.push(entry.text()); });
  page.on('request', request => { const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== 'http://127.0.0.1:5174') list.push(`External request: ${url.origin}`); });
  page.on('response', response => { if (response.status() >= 400 && !response.url().includes('/api/v1/')) list.push(`Asset failure: ${response.status()} ${response.url()}`); });
});
test.afterEach(async ({ page }) => { expect(errors.get(page)).toEqual([]); });

async function setup(page: BrowserPage, options: { owner?: boolean; grants?: string[]; conflict?: boolean; manyBrands?: boolean; brokenReferences?: boolean; thumbnailConflict?: boolean } = {}) {
  const owner = options.owner ?? true;
  const brands: Brand[] = [{ id: brandId, name: 'برند آزمایشی', is_enabled: true, updated_at: stamp, revision: 'a'.repeat(64) }];
  if (options.manyBrands) for (let index = 2; index <= 101; index++) brands.push({ ...brands[0], id: `20000000-0000-0000-0000-${String(index).padStart(12, '0')}`, name: `برند شماره ${index}` });
  let categories: Category[] = [
    { id: rootId, name: 'لوازم خانگی', parent_id: null, level: 1, slug: 'home', path: ['لوازم خانگی'] },
    { id: fridgeId, name: 'یخچال', parent_id: rootId, level: 2, slug: 'fridge', path: ['لوازم خانگی', 'یخچال'] },
    { id: leafId, name: 'چهار درب', parent_id: fridgeId, level: 3, slug: 'four-door', path: ['لوازم خانگی', 'یخچال', 'چهار درب'] },
    { id: digitalId, name: 'کالای دیجیتال', parent_id: null, level: 1, slug: 'digital', path: ['کالای دیجیتال'] },
    { id: mobileId, name: 'موبایل', parent_id: digitalId, level: 2, slug: 'mobile', path: ['کالای دیجیتال', 'موبایل'] },
  ].map(item => ({ ...item, sort_order: 0, is_enabled: true, effective_enabled: true, updated_at: stamp, revision: 'd'.repeat(64) }));
  const products: Product[] = [{ id: productId, sku: '0012', name: 'یخچال آزمایشی', brand_id: brandId, brand_name: 'برند آزمایشی', category_id: fridgeId,
    category_path: ['لوازم خانگی', 'یخچال'], availability_status: 'ناموجود', visibility_override: 'hidden', is_draft: false, archived_at: null,
    public_visible: false, current_price_rial: '1000', price_business_date: '2026-11-03', hq_quantity: 7,
    updated_at: stamp, revision: 'a'.repeat(64), description: 'توضیح قبلی', specifications: { توان: '۱۰۰ وات' } }];
  products.push({ ...products[0], id: secondId, sku: '0013', name: 'گوشی آزمایشی', category_id: mobileId,
    category_path: ['کالای دیجیتال', 'موبایل'], revision: 'b'.repeat(64) });
  const writes: { path: string; method: string; json: Record<string, any>; csrf: string | undefined }[] = [];
  const reads: string[] = [];
  let conflict = options.conflict ?? false, sequence = 16;
  const assetId = '40000000-0000-0000-0000-000000000001';
  const asset = { id: assetId, original_name: 'category.webp', size_bytes: 42, width: 1, height: 1,
    archived: false, revision: 'e'.repeat(64), created_at: stamp, updated_at: stamp, content_type: 'image/webp', kind: 'image' };
  const nextRevision = () => (++sequence).toString(16).padStart(64, '0');
  await page.route('**/api/v1/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname.replace('/api/v1', ''), method = req.method();
    const fulfill = (json: unknown, status = 200) => route.fulfill({ json, status });
    const json = method === 'GET' ? {} : req.postDataJSON();
    if (method === 'GET') reads.push(req.url()); else writes.push({ path, method, json, csrf: req.headers()['x-csrf-token'] });
    const paged = <T,>(items: T[]) => {
      const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 25);
      return { items: items.slice(offset, offset + limit), total: items.length, offset, limit };
    };
    if (path === '/auth/me') return fulfill({ user_id: '00000000-0000-0000-0000-000000000001', username: 'test.manager', display_name: 'مدیر آزمایشی',
      csrf_token: 'b'.repeat(64), is_owner: owner, permissions: options.grants ?? ['imports.prices', 'imports.inventory'] });
    if (path === '/admin/media' && method === 'GET') return fulfill(paged([asset]));
    if (path === `/admin/media/${assetId}` && method === 'GET') return fulfill(asset);
    if (path === `/admin/media/${assetId}/content` && method === 'GET') return route.fulfill({ contentType: 'image/webp',
      body: Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64') });
    if (path === '/admin/brands' && method === 'GET') return options.brokenReferences ? fulfill({ detail: 'فهرست مرجع در دسترس نیست.' }, 503) : fulfill(paged(brands));
    if (path.startsWith('/admin/brands/') && method === 'PATCH') {
      const item = brands.find(item => path.endsWith(item.id))!;
      if ('name' in json) item.name = json.name;
      if ('is_enabled' in json) item.is_enabled = json.is_enabled;
      item.revision = nextRevision(); return fulfill(item);
    }
    if (path === '/admin/brands' && method === 'POST') {
      const item = { ...brands[0], id: '20000000-0000-0000-0000-000000000999', name: json.name, revision: nextRevision() };
      brands.push(item); return fulfill(item, 201);
    }
    if (path === '/admin/categories' && method === 'GET') return fulfill(paged(categories));
    if (path.endsWith('/thumbnail') && method === 'POST') {
      if (options.thumbnailConflict) return fulfill({ detail: 'ساختار دسته‌ها تغییر کرده است؛ صفحه را بازخوانی کنید.' }, 409);
      const item = categories.find(item => item.id === path.split('/')[3])!;
      item.thumbnail_media_id = json.media_id;
      for (const node of categories) node.revision = nextRevision();
      return fulfill(item);
    }
    if (path.startsWith('/admin/categories/') && method === 'PATCH') {
      const item = categories.find(item => path.endsWith(item.id))!;
      Object.assign(item, Object.fromEntries(Object.entries(json).filter(([key]) => !['expected_revision', 'confirmed'].includes(key))));
      const byId = new Map(categories.map(item => [item.id, item]));
      for (const node of categories) {
        const chain: Category[] = []; let cursor: Category | undefined = node;
        while (cursor) { chain.unshift(cursor); cursor = cursor.parent_id ? byId.get(cursor.parent_id) : undefined; }
        node.level = chain.length; node.path = chain.map(item => item.name); node.revision = nextRevision();
      }
      return fulfill(item);
    }
    if (path === '/admin/categories' && method === 'POST') {
      const parent = categories.find(item => item.id === json.parent_id);
      const item: Category = { ...categories[0], ...json, id: '10000000-0000-0000-0000-000000000999',
        level: parent ? parent.level + 1 : 1, path: [...(parent?.path ?? []), json.name], revision: nextRevision() };
      categories = [...categories, item]; return fulfill(item, 201);
    }
    if (path === '/admin/products' && method === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      return fulfill(paged(products.filter(item => !q || item.sku.includes(q) || item.name.includes(q))));
    }
    if (path === '/admin/products' && method === 'POST') {
      const item: Product = { ...products[0], ...json, id: '30000000-0000-0000-0000-000000000999', sku: '0007',
        availability_status: 'عدم نمایش', is_draft: true, visibility_override: 'hidden', current_price_rial: null,
        hq_quantity: null, revision: nextRevision() };
      products.push(item); return fulfill(item, 201);
    }
    if (path === '/admin/products/bulk' && method === 'PATCH') {
      const result = products.filter(item => json.items.some((selected: { id: string }) => selected.id === item.id));
      for (const item of result) Object.assign(item, json.changes, { revision: nextRevision() });
      return fulfill(result);
    }
    if (path.startsWith('/admin/products/')) {
      const id = path.split('/')[3], item = products.find(item => item.id === id);
      if (!item) return fulfill({ detail: 'کالا پیدا نشد.' }, 404);
      if (method === 'GET' && path.endsWith('/images')) return fulfill({ product_id: id, revision: item.revision, items: [], other_media_count: 0 });
      if (method === 'GET' && path.endsWith('/video')) return fulfill({ product_id: id, revision: item.revision, item: null, alt_text: null, unmanaged_video_count: 0 });
      if (path.endsWith('/prices') || path.endsWith('/inventory-history')) return fulfill(paged([]));
      if (method === 'GET') return fulfill(item);
      if (method === 'PATCH' && conflict) { conflict = false; item.name = 'ویرایش همکار'; item.revision = 'c'.repeat(64); return fulfill({ detail: 'اطلاعات تغییر کرده است؛ بازخوانی کنید.' }, 409); }
      if (path.endsWith('/price')) item.current_price_rial = String(BigInt(json.amount) * (json.currency === 'toman' ? 10n : 1n));
      else if (path.endsWith('/inventory')) {
        if ('quantity' in json) item.hq_quantity = json.quantity;
        if ('availability_status' in json) item.availability_status = json.availability_status;
      } else if (path.endsWith('/archive')) { item.archived_at = json.archived ? stamp : null; if (!json.archived) { item.is_draft = true; item.visibility_override = 'hidden'; } }
      else Object.assign(item, Object.fromEntries(Object.entries(json).filter(([key]) => !['expected_revision', 'confirmed'].includes(key))));
      item.revision = nextRevision(); return fulfill(item);
    }
    return fulfill({ detail: `Unmocked ${method} ${path}` }, 404);
  });
  return { writes, reads, products };
}

for (const width of [375, 768, 1440]) {
  test(`UX product, media, tags and publication sections fit at ${width}px`, async ({ page }, testInfo) => {
    const state = await setup(page);
    await page.setViewportSize({ width, height: 960 });
    const version = 'v1-' + 'a'.repeat(64);
    const prepared = { id: rootId, version, state: 'prepared', checksum_sha256: 'a'.repeat(64),
      product_count: 1, created_at: stamp, published_at: null, is_current: false };
    await page.route('**/api/v1/admin/tags**', route => route.fulfill({ json: { items: [], total: 0, offset: 0, limit: 25 } }));
    await page.route('**/api/v1/admin/videos?**', route => route.fulfill({ json: { items: [], total: 0, offset: 0, limit: 12 } }));
    await page.route('**/api/v1/admin/products/*/images', route => route.fulfill({ json: {
      product_id: productId, revision: 'a'.repeat(64), items: [], other_media_count: 0,
    } }));
    await page.route('**/api/v1/admin/products/*/tags', route => route.fulfill({ json: {
      product_id: productId, revision: 'a'.repeat(64), items: [],
    } }));
    await page.route('**/api/v1/admin/products/*/video', route => route.fulfill({ json: {
      product_id: productId, revision: 'a'.repeat(64), item: null, alt_text: null, unmanaged_video_count: 0,
    } }));
    await page.route('**/api/v1/admin/snapshots**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/current') || path.endsWith('/previous')) return route.fulfill({ json: null });
      if (path.endsWith('/preview')) return route.fulfill({ json: { snapshot: prepared, source_current: true,
        data: { products: [{ id: productId, sku: '0012', name: 'یخچال آزمایشی', category_path: ['لوازم خانگی', 'یخچال'],
          price_rial: '1000', availability_status: 'موجود', images: [] }], categories: [], brands: [], campaigns: [] } } });
      return route.fulfill({ json: { items: [prepared], total: 1 } });
    });
    const screens = [
      ['products', 'مدیریت کالاها'], [`products/${productId}`, 'پرونده کالا'],
      ['products/new', 'ساخت کالای جدید'], ['brands', 'مدیریت برندها'],
      ['categories', 'مدیریت دسته‌ها'], ['media', 'کتابخانه عکس و ویدئو'],
      ['tags', 'مدیریت برچسب‌ها'], ['publication', 'بررسی و انتشار کاتالوگ'],
    ];
    for (const [route, heading] of screens) {
      await page.goto(`/#/${route}`);
      await expect(page.locator('main h1')).toContainText(heading);
      await page.evaluate(() => document.fonts.ready);
      await expect(page.getByText('در حال دریافت اطلاعات…', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      if (route === 'publication') {
        await page.getByText('تاریخچه، بازگشت و تنظیمات پیشرفته انتشار', { exact: true }).click();
        await page.locator('.account-list .account').first().click();
        await expect(page.getByRole('heading', { name: 'پیش‌نمایش نسخه انتخاب‌شده', exact: true })).toBeVisible();
      }
      const missingLabels = await page.locator('main input, main select, main textarea').evaluateAll(elements =>
        elements.filter(node => {
          const input = node as HTMLInputElement;
          return input.type !== 'hidden' && !input.labels?.length && !input.getAttribute('aria-label') && !input.getAttribute('aria-labelledby');
        }).length);
      expect(missingLabels, `${route}: every control needs a label`).toBe(0);
      await page.screenshot({ path: testInfo.outputPath(`${route.replaceAll('/', '-')}-${width}.png`), fullPage: true });
    }
    expect(state.writes).toEqual([]);
  });
}

test('manual creation uses dependent category selections and preserves textual SKU', async ({ page }) => {
  const { writes } = await setup(page);
  await page.goto('/#/products/new');
  await page.getByLabel('کد کالا؛ صفرهای ابتدا حفظ می‌شوند').fill('0007');
  await page.getByLabel('نام کالا', { exact: true }).fill('یخچال چهار درب');
  await page.getByRole('combobox', { name: 'گروه اصلی', exact: true }).selectOption(rootId);
  await page.getByRole('combobox', { name: 'دسته‌بندی', exact: true }).selectOption(fridgeId);
  await page.getByRole('combobox', { name: 'زیرمجموعه', exact: true }).selectOption(leafId);
  await expect(page.getByText('لوازم خانگی / یخچال / چهار درب', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'ساخت پیش‌نویس مخفی', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'پرونده کالا', exact: true })).toBeVisible();
  const write = writes.find(item => item.path === '/admin/products')!;
  expect(write.json).toMatchObject({ sku: '0007', name: 'یخچال چهار درب', category_id: leafId });
  expect(write.json).not.toHaveProperty('price'); expect(write.json).not.toHaveProperty('availability_status');
  expect(write.csrf).toBe('b'.repeat(64));
});

test('metadata sends only modified fields, never price, stock or SKU', async ({ page }) => {
  const { writes } = await setup(page);
  await page.goto(`/#/products/${productId}`);
  await page.getByLabel('نام کالا', { exact: true }).fill('نام تازه');
  await page.getByRole('button', { name: 'ذخیره مشخصات کالا', exact: true }).click();
  await expect(page.getByText('مشخصات ذخیره شد.', { exact: false })).toBeVisible();
  expect(writes[0].json).toEqual({ name: 'نام تازه', expected_revision: 'a'.repeat(64) });
  await page.screenshot({ path: '../.artifacts/admin-product-desktop.png', fullPage: true });
});

test('price-only updater cannot edit metadata and must reconfirm after editing amount', async ({ page }) => {
  const { writes } = await setup(page, { owner: false, grants: ['imports.prices'] });
  await page.goto(`/#/products/${productId}`);
  await expect(page.getByRole('button', { name: 'ذخیره مشخصات کالا', exact: true })).toHaveCount(0);
  await page.getByLabel('قیمت جدید', { exact: true }).fill('۱۰۰');
  await page.getByRole('combobox', { name: 'واحد قیمت جدید', exact: true }).selectOption('toman');
  const confirm = page.getByRole('checkbox', { name: 'مبلغ، واحد و تاریخ قیمت را تأیید می‌کنم.', exact: true });
  await confirm.check();
  await page.getByLabel('قیمت جدید', { exact: true }).fill('۱۱۰');
  await expect(confirm).not.toBeChecked();
  await confirm.check();
  await page.getByRole('button', { name: 'ثبت قیمت روز تأییدشده', exact: true }).click();
  await expect(page.getByText('قیمت روز ثبت شد.', { exact: false })).toBeVisible();
  expect(writes[0].json).toMatchObject({ amount: '110', currency: 'toman', confirmed: true, expected_revision: 'a'.repeat(64) });
  expect(writes[0].json).not.toHaveProperty('quantity'); expect(writes[0].json).not.toHaveProperty('visibility_override');
});

test('stock-only updater changes explicit status without deriving quantity or removing hiding', async ({ page }) => {
  const { writes } = await setup(page, { owner: false, grants: ['imports.inventory'] });
  await page.goto(`/#/products/${productId}`);
  await expect(page.getByRole('button', { name: 'ثبت قیمت روز تأییدشده', exact: true })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'وضعیت جدید موجودی', exact: true }).selectOption('موجود');
  await page.getByRole('checkbox', { name: 'تغییر موجودی مستقل ستاد را تأیید می‌کنم.', exact: true }).check();
  await page.getByRole('button', { name: 'ذخیره موجودی تأییدشده', exact: true }).click();
  await expect(page.getByText('موجودی مستقل ستاد ذخیره شد.', { exact: false })).toBeVisible();
  expect(writes[0].json).toEqual({ availability_status: 'موجود', confirmed: true, expected_revision: 'a'.repeat(64) });
  await expect(page.getByRole('checkbox', { name: 'تعداد مستقل ستاد تغییر کند', exact: true })).not.toBeChecked();
});

test('bulk edit submits exact selected revisions and only explicitly enabled fields', async ({ page }) => {
  const { writes } = await setup(page);
  await page.goto('/#/products');
  await page.getByRole('checkbox', { name: 'انتخاب کالای 0012', exact: true }).check();
  await page.getByRole('checkbox', { name: 'انتخاب کالای 0013', exact: true }).check();
  const editor = page.getByRole('region', { name: 'ویرایش گروهی کالاها', exact: true });
  await editor.getByRole('checkbox', { name: 'تغییر دسته‌بندی', exact: true }).check();
  await editor.getByRole('combobox', { name: 'گروه اصلی', exact: true }).selectOption(rootId);
  await editor.getByRole('combobox', { name: 'دسته‌بندی', exact: true }).selectOption(fridgeId);
  await editor.getByRole('combobox', { name: 'زیرمجموعه', exact: true }).selectOption(leafId);
  await editor.getByRole('checkbox', { name: 'کدهای انتخاب‌شده و تغییرات گروهی را تأیید می‌کنم.', exact: true }).check();
  await editor.getByRole('button', { name: 'ذخیره گروهی تغییرات تأییدشده', exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(writes[0].json).toEqual({ items: [{ id: productId, expected_revision: 'a'.repeat(64) },
    { id: secondId, expected_revision: 'b'.repeat(64) }], changes: { category_id: leafId }, confirmed: true });
});

test('conflict disables further mutations until an authoritative detail refresh', async ({ page }) => {
  const { writes } = await setup(page, { conflict: true });
  await page.goto(`/#/products/${productId}`);
  await page.getByLabel('نام کالا', { exact: true }).fill('ویرایش اول من');
  const save = page.getByRole('button', { name: 'ذخیره مشخصات کالا', exact: true });
  await save.click();
  await expect(page.getByRole('alert')).toContainText('بازخوانی');
  await expect(save).toBeDisabled(); expect(writes).toHaveLength(1);
  page.once('dialog', prompt => prompt.accept());
  await page.getByRole('button', { name: 'بازخوانی پرونده', exact: true }).click();
  await expect(page.getByLabel('نام کالا', { exact: true })).toHaveValue('ویرایش همکار');
  await page.getByLabel('نام کالا', { exact: true }).fill('ویرایش بعد از بررسی');
  await save.click();
  await expect(page.getByText('مشخصات ذخیره شد.', { exact: false })).toBeVisible();
  expect(writes[1].json.expected_revision).toBe('c'.repeat(64));
});

test('category move excludes descendants as parents and requires a new confirmation', async ({ page }) => {
  const { writes } = await setup(page);
  await page.goto('/#/categories');
  await page.getByRole('button', { name: /^یخچال/ }).click();
  const parent = page.getByRole('combobox', { name: 'والد دسته', exact: true });
  await expect(parent.getByRole('option', { name: 'لوازم خانگی / یخچال / چهار درب', exact: true })).toHaveCount(0);
  await parent.selectOption('');
  const save = page.getByRole('button', { name: 'ذخیره دسته و مسیر', exact: true });
  await expect(save).toBeDisabled();
  await page.getByRole('checkbox', { name: 'جابه‌جایی یا تغییر فعال‌بودن این شاخه را تأیید می‌کنم.', exact: true }).check();
  await save.click();
  await expect(page.getByRole('heading', { name: 'ویرایش دسته یخچال', exact: true })).toBeVisible();
  expect(writes[0].json).toEqual({ parent_id: null, expected_revision: 'd'.repeat(64), confirmed: true });
});

test('category thumbnail uses a separate confirmed command and removal never changes taxonomy', async ({ page }) => {
  const { writes } = await setup(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/categories');
  await page.getByRole('button', { name: /^یخچال/ }).click();
  await page.getByRole('button', { name: 'انتخاب تصویر دسته از کتابخانه', exact: true }).click();
  await page.getByRole('button', { name: 'انتخاب برای دسته', exact: true }).click();
  const save = page.getByRole('button', { name: 'ذخیره تصویر دسته', exact: true });
  await expect(save).toBeDisabled();
  await page.getByRole('checkbox', { name: 'تغییر یا برداشتن تصویر این دسته را تأیید می‌کنم.', exact: true }).check();
  await save.click();
  await expect(page.getByRole('button', { name: 'برداشتن تصویر دسته', exact: true })).toBeVisible();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ path: `/admin/categories/${fridgeId}/thumbnail`, method: 'POST', csrf: 'b'.repeat(64),
    json: { media_id: '40000000-0000-0000-0000-000000000001', expected_revision: 'd'.repeat(64), confirmed: true } });
  expect(Object.keys(writes[0].json).sort()).toEqual(['confirmed', 'expected_revision', 'media_id']);
  await expect(page.getByRole('heading', { name: 'ویرایش دسته یخچال', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'ذخیره تصویر دسته', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'برداشتن تصویر دسته', exact: true }).click();
  await expect(save).toBeDisabled();
  await page.getByRole('checkbox', { name: 'تغییر یا برداشتن تصویر این دسته را تأیید می‌کنم.', exact: true }).check();
  await save.click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].json.media_id).toBeNull();
  expect(writes[1].json.expected_revision).not.toBe('d'.repeat(64));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('stale category thumbnail cannot retry or overwrite a coworker change', async ({ page }) => {
  const { writes } = await setup(page, { thumbnailConflict: true });
  await page.goto('/#/categories');
  await page.getByRole('button', { name: /^یخچال/ }).click();
  await page.getByRole('button', { name: 'انتخاب تصویر دسته از کتابخانه', exact: true }).click();
  await page.getByRole('button', { name: 'انتخاب برای دسته', exact: true }).click();
  await page.getByRole('checkbox', { name: 'تغییر یا برداشتن تصویر این دسته را تأیید می‌کنم.', exact: true }).check();
  await page.getByRole('button', { name: 'ذخیره تصویر دسته', exact: true }).click();
  await expect(page.getByText(/ساختار دسته‌ها تغییر کرده است/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'ذخیره تصویر دسته', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'ذخیره دسته و مسیر', exact: true })).toBeDisabled();
  await expect.poll(() => writes.length).toBe(1);
  await page.getByRole('button', { name: 'بازخوانی ساختار و بررسی نتیجه', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'تعریف دسته جدید', exact: true })).toBeVisible();
  expect(writes.length).toBe(1);
});

test('brand disabling needs explicit confirmation and preserves name if unchanged', async ({ page }) => {
  const { writes } = await setup(page);
  await page.goto('/#/brands');
  await page.getByRole('button', { name: /^برند آزمایشی/ }).click();
  await page.getByRole('checkbox', { name: 'برند فعال باشد', exact: true }).uncheck();
  const save = page.getByRole('button', { name: 'ذخیره برند', exact: true });
  await expect(save).toBeDisabled();
  await page.getByRole('checkbox', { name: 'تغییر فعال‌بودن برند را تأیید می‌کنم.', exact: true }).check();
  await save.click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].json).toEqual({ is_enabled: false, expected_revision: 'a'.repeat(64), confirmed: true });
});

test('direct unauthorized routes do not even fetch protected reference data', async ({ page }) => {
  const { reads } = await setup(page, { owner: false, grants: ['imports.inventory'] });
  await page.goto('/#/categories');
  await expect(page.getByText('دسترسی مدیریت دسته‌ها فعال نیست.', { exact: true })).toBeVisible();
  expect(reads.filter(path => path.includes('/admin/categories'))).toEqual([]);
  await page.goto('/#/products/new');
  await expect(page.getByText('دسترسی ساخت کالا فعال نیست.', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'برندها', exact: true })).toHaveCount(0);
});

test('complete reference loading includes brands past page one', async ({ page }) => {
  const { reads } = await setup(page, { manyBrands: true });
  await page.goto('/#/products/new');
  const select = page.getByRole('combobox', { name: 'برند کالا', exact: true });
  await expect(select.getByRole('option', { name: 'برند شماره 101', exact: true })).toHaveCount(1);
  expect(reads.some(path => path.includes('/admin/brands?offset=100'))).toBe(true);
});

test('reference failure cannot silently erase product brand or category', async ({ page }) => {
  const { writes } = await setup(page, { brokenReferences: true });
  await page.goto(`/#/products/${productId}`);
  await expect(page.getByRole('alert')).toContainText('فهرست مرجع');
  await expect(page.getByRole('button', { name: 'ذخیره مشخصات کالا', exact: true })).toBeDisabled();
  expect(writes).toHaveLength(0);
});

test('product list and classification controls fit mobile without outer horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await page.goto('/#/products');
  await expect(page.getByRole('heading', { name: 'مدیریت کالاها', exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'انتخاب کالای 0012', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: '../.artifacts/admin-products-mobile.png', fullPage: true });
});

test('changing the main group clears the old category and subcategory but allows a root-only product', async ({ page }) => {
  await setup(page);
  await page.goto('/#/products/new');
  const root = page.getByRole('combobox', { name: 'گروه اصلی', exact: true });
  const category = page.getByRole('combobox', { name: 'دسته‌بندی', exact: true });
  const leaf = page.getByRole('combobox', { name: 'زیرمجموعه', exact: true });
  await root.selectOption(rootId); await category.selectOption(fridgeId); await leaf.selectOption(leafId);
  await root.selectOption(digitalId);
  await expect(category).toHaveValue(''); await expect(leaf).toHaveValue(''); await expect(leaf).toBeDisabled();
  await expect(category.getByRole('option', { name: 'یخچال', exact: true })).toHaveCount(0);
  await expect(page.getByText('کالای دیجیتال', { exact: true }).filter({ hasNot: page.locator('option') })).not.toHaveCount(0);
});

test('a large price change requires both confirmations and retains exact money text', async ({ page }) => {
  const { writes } = await setup(page, { owner: false, grants: ['imports.prices'] });
  await page.goto(`/#/products/${productId}`);
  await page.getByLabel('قیمت جدید', { exact: true }).fill('۲۰۰');
  await page.getByRole('combobox', { name: 'واحد قیمت جدید', exact: true }).selectOption('toman');
  const save = page.getByRole('button', { name: 'ثبت قیمت روز تأییدشده', exact: true });
  await page.getByRole('checkbox', { name: 'مبلغ، واحد و تاریخ قیمت را تأیید می‌کنم.', exact: true }).check();
  await expect(save).toBeDisabled(); expect(writes).toHaveLength(0);
  await page.getByRole('checkbox', { name: 'تغییر بیش از ۵۰٪ را جداگانه تأیید می‌کنم.', exact: true }).check();
  await save.click();
  await expect(page.getByText('قیمت روز ثبت شد.', { exact: false })).toBeVisible();
  expect(writes[0].json).toMatchObject({ amount: '200', currency: 'toman', large_change_confirmed: true });
});

test('headquarters quantity can be zero or explicitly unknown without touching availability', async ({ page }) => {
  const { writes } = await setup(page, { owner: false, grants: ['imports.inventory'] });
  await page.goto(`/#/products/${productId}`);
  const change = page.getByRole('checkbox', { name: 'تعداد مستقل ستاد تغییر کند', exact: true });
  const confirm = page.getByRole('checkbox', { name: 'تغییر موجودی مستقل ستاد را تأیید می‌کنم.', exact: true });
  const save = page.getByRole('button', { name: 'ذخیره موجودی تأییدشده', exact: true });
  await change.check(); await page.getByLabel('تعداد جدید ستاد؛ خالی یعنی نامشخص', { exact: true }).fill('۰');
  await confirm.check(); await save.click();
  await expect(page.getByText('موجودی مستقل ستاد ذخیره شد.', { exact: false })).toBeVisible();
  expect(writes[0].json.quantity).toBe(0); expect(writes[0].json).not.toHaveProperty('availability_status');
  await change.check(); await page.getByLabel('تعداد جدید ستاد؛ خالی یعنی نامشخص', { exact: true }).fill('');
  await confirm.check(); await save.click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].json.quantity).toBeNull(); expect(writes[1].json).not.toHaveProperty('availability_status');
});

test('archive and restoration stay explicit and restoration does not auto-release the product', async ({ page }) => {
  const { writes } = await setup(page);
  await page.goto(`/#/products/${productId}`);
  await page.getByRole('checkbox', { name: 'آرشیوشدن این کالا را تأیید می‌کنم.', exact: true }).check();
  await page.getByRole('button', { name: 'آرشیو کالای تأییدشده', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'بازیابی کالا', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'ذخیره مشخصات کالا', exact: true })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'بازیابی به پیش‌نویس مخفی را تأیید می‌کنم.', exact: true }).check();
  await page.getByRole('button', { name: 'بازیابی به پیش‌نویس مخفی', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'پیش‌نویس و نیازمند بررسی باشد', exact: true })).toBeChecked();
  await expect(page.getByRole('combobox', { name: 'قاعده نمایش', exact: true })).toHaveValue('hidden');
  expect(writes.map(item => item.json.archived)).toEqual([true, false]);
});

test('brand creation uses the real create contract without owner or normalized-name fields', async ({ page }) => {
  const { writes } = await setup(page);
  await page.goto('/#/brands');
  await page.getByLabel('نام برند', { exact: true }).fill('برند تازه');
  await page.getByRole('button', { name: 'ساخت برند', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ویرایش برند برند تازه', exact: true })).toBeVisible();
  expect(writes[0].json).toEqual({ name: 'برند تازه' });
});

test('category creation submits an existing parent and explicit stable slug', async ({ page }) => {
  const { writes } = await setup(page);
  await page.goto('/#/categories');
  await page.getByLabel('نام دسته', { exact: true }).fill('دوقلو');
  await page.getByLabel('شناسه مسیر؛ انگلیسی و خط تیره', { exact: true }).fill('twin-fridge');
  await page.getByRole('combobox', { name: 'والد دسته', exact: true }).selectOption(fridgeId);
  await page.getByRole('button', { name: 'ساخت دسته', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ویرایش دسته دوقلو', exact: true })).toBeVisible();
  expect(writes[0].json).toEqual({ name: 'دوقلو', slug: 'twin-fridge', parent_id: fridgeId, sort_order: 0 });
});

test('advanced filters send exact scope, timezone and literal query parameters', async ({ page }) => {
  const { reads } = await setup(page);
  await page.goto('/#/products');
  await page.getByLabel('جست‌وجوی کالا', { exact: true }).fill('0012');
  await page.getByText('فیلترهای بیشتر؛ دسته، وضعیت، قیمت و آرشیو', { exact: true }).click();
  await page.getByRole('combobox', { name: 'فیلتر گروه اصلی', exact: true }).selectOption(rootId);
  await page.getByRole('combobox', { name: 'فیلتر دسته‌بندی', exact: true }).selectOption(fridgeId);
  await page.getByRole('combobox', { name: 'فیلتر زیرمجموعه', exact: true }).selectOption(leafId);
  await page.getByRole('combobox', { name: 'آرشیو', exact: true }).selectOption('all');
  await page.getByRole('checkbox', { name: 'بدون قیمت', exact: true }).check();
  await page.getByLabel('به‌روزشده از تاریخ (میلادی)', { exact: true }).fill('2026-11-01');
  const response = page.waitForResponse(response => new URL(response.url()).searchParams.get('q') === '0012');
  await page.getByRole('button', { name: 'اعمال فیلترها', exact: true }).click(); await response;
  const url = new URL(reads.findLast(path => new URL(path).searchParams.get('q') === '0012')!);
  expect(url.searchParams.get('category_id')).toBe(leafId);
  expect(url.searchParams.get('archived')).toBe('all'); expect(url.searchParams.get('missing_price')).toBe('true');
  expect(url.searchParams.get('updated_since')).toBe('2026-11-01T00:00:00+03:30');
});

test('product detail forms are RTL and usable at mobile width with the bundled font', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page); await page.goto(`/#/products/${productId}`);
  await expect(page.getByLabel('نام کالا', { exact: true })).toHaveValue('یخچال آزمایشی');
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('14px Vazirmatn'))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await expect(page.getByRole('combobox', { name: 'گروه اصلی', exact: true })).toHaveValue(rootId);
  await page.screenshot({ path: '../.artifacts/admin-product-detail-mobile.png', fullPage: true });
});
