/** Real Chrome + explicitly mocked publication HTTP. Not browser-to-PostgreSQL evidence. */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const errors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const found: string[] = []; errors.set(page, found);
  page.on('pageerror', error => found.push(error.message));
  page.on('request', request => { const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== 'http://127.0.0.1:5175') found.push(`External request: ${url.origin}`); });
  page.on('response', response => { if (response.status() >= 400 && !response.url().includes('/api/v1/')) found.push(`Broken UI asset: ${response.status()} ${response.url()}`); });
});
test.afterEach(async ({ page }) => expect(errors.get(page)).toEqual([]));

async function setup(page: Page) {
  let mode = 'good', reads = 0;
  const product = { id: id(4), sku: '0001', name: 'یخچال یک', brand_id: id(1), brand_name: 'برند نمونه', category_id: id(3),
    category_path: ['لوازم خانگی', 'یخچال'], availability_status: 'موجود', price_rial: '9000000000000000011', price_business_date: '2026-11-03', description: 'توضیح محصول', specifications: {}, tags: ['ویژه'], images: [] };
  const category = (n: number, parent: number | null, name: string, path: string[], count: number) => ({
    id: id(n), parent_id: parent === null ? null : id(parent), name, path, slug: `category-${n}`, level: path.length, sort_order: 0, product_count: count, thumbnail: null,
  });
  const dataset = { schema_version: 1, brands: [{ id: id(1), name: 'برند نمونه' }], categories: [
    category(2, null, 'لوازم خانگی', ['لوازم خانگی'], 2), category(3, 2, 'یخچال', ['لوازم خانگی', 'یخچال'], 2),
    category(6, 3, 'چهار درب', ['لوازم خانگی', 'یخچال', 'چهار درب'], 1),
    category(7, null, 'کالای دیجیتال', ['کالای دیجیتال'], 1), category(8, 7, 'موبایل', ['کالای دیجیتال', 'موبایل'], 1),
  ], products: [product, { ...product, id: id(5), sku: '0002', name: 'چهاردرب نمونه', category_id: id(6), category_path: ['لوازم خانگی', 'یخچال', 'چهار درب'], availability_status: 'ناموجود', price_rial: '9000000000000000010' },
    { ...product, id: id(9), sku: '0003', name: 'موبایل بدون قیمت', category_id: id(8), category_path: ['کالای دیجیتال', 'موبایل'], price_rial: null }], campaigns: [] as Record<string, unknown>[] };
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (mode === 'offline') return route.fulfill({ status: 503, json: { detail: 'temporary failure' } });
    const data = structuredClone(dataset);
    if (mode === 'empty') { data.products = []; data.categories.forEach(row => row.product_count = 0); }
    if (mode === 'hidden') data.products[0].availability_status = 'عدم نمایش';
    const body = JSON.stringify(data), version = 'v1-' + (mode === 'good' || mode === 'cached' ? 'a' : 'c').repeat(64);
    if (path.endsWith('/current')) {
      if (mode === 'cached') return route.fulfill({ status: 304 });
      return route.fulfill({ json: { format_version: 1, version, data_sha256: mode === 'bad-hash' ? '0'.repeat(64) : createHash('sha256').update(body).digest('hex'),
        product_count: data.products.length, activated_at: '2026-11-03T00:00:00Z', revision: (mode === 'good' ? 'b' : 'd').repeat(64), data_url: `/api/v1/catalog/versions/${version}/data.json` } });
    }
    if (path.endsWith('/data.json')) { reads++; return route.fulfill({ contentType: 'application/json', body }); }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/'); await expect(page.locator('#productGrid .product-card')).toHaveCount(3);
  await expect.poll(() => page.locator('.site-header .brand img').evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  return { setMode: (value: string) => mode = value, reads: () => reads, dataset };
}

for (const width of [320, 375, 768, 860, 1440]) test(`brand is left and display controls are right at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 960 });
  await setup(page);
  const brand = await page.locator('.site-header .brand').boundingBox();
  const tools = await page.locator('.catalog-header-tools').boundingBox();
  expect(brand).not.toBeNull(); expect(tools).not.toBeNull();
  expect(brand!.x + brand!.width).toBeLessThanOrEqual(tools!.x);
  await page.locator('.site-header summary[aria-label="تنظیمات نمایش"]').click();
  const menu = await page.locator('.site-header .theme-menu-popover').boundingBox();
  expect(menu).not.toBeNull(); expect(menu!.x).toBeGreaterThanOrEqual(0);
  expect(menu!.x + menu!.width).toBeLessThanOrEqual(width);
  await page.locator('[data-theme-picker]').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const footer = page.locator('footer .footer-brand');
  await footer.scrollIntoViewIfNeeded();
  const footerBox = await footer.boundingBox();
  expect(footerBox!.x + footerBox!.width / 2).toBeLessThan(width / 2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

test('snapshot replaces sheet runtime while preserving taxonomy, hidden-independent stock and textual SKU', async ({ page }) => {
  await setup(page);
  await expect(page.locator('#catalogSnapshotStatus')).toContainText('نسخه منتشرشده');
  await page.locator(`.category-card[data-category="${id(2)}"]`).click();
  await page.locator(`.subcategory-card[data-category="${id(3)}"]`).click();
  await page.locator(`.subcategory-card[data-category="${id(6)}"]`).click();
  await expect(page.locator('#productGrid .product-card')).toHaveCount(1);
  await expect(page.locator('#productGrid')).toContainText('0002');
  await expect(page.locator('#productGrid')).toContainText('ناموجود');
  await expect(page.locator('.category-breadcrumbs')).toContainText('لوازم خانگی');
});

for (const width of [375, 768, 1440]) test(`public catalog axe and keyboard checks at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 960 });
  await setup(page);
  await page.evaluate(() => document.fonts.ready);
  const audit = async () => {
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(result.violations.map(item => ({ id: item.id, impact: item.impact, targets: item.nodes.map(node => node.target) }))).toEqual([]);
  };
  await audit();
  const first = page.locator('#productGrid').getByRole('button', { name: 'مشاهده جزئیات یخچال یک', exact: true });
  await first.focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await audit();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(first).toBeFocused();
  await page.locator('#searchInput').fill('بدون نتیجه در آزمون');
  await expect(page.locator('#emptyState')).toBeVisible();
  await audit();
});

test('search, details, similar and recent products survive the data-source migration', async ({ page }) => {
  await setup(page);
  await page.locator('#searchInput').fill('0001');
  await expect(page.locator('#productGrid .product-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'مشاهده جزئیات یخچال یک', exact: true }).click();
  await expect(page.locator('#modalProductCode')).toHaveText('0001');
  await expect(page.locator('#modalProductTags')).toContainText('ویژه');
  await expect(page.locator('#modalProductPrice')).toContainText('۹۰۰٬۰۰۰٬۰۰۰٬۰۰۰٬۰۰۰٬۰۰۱٫۱');
  await expect(page.locator('#modalRelatedSection')).toBeVisible();
  await page.locator('#modalClose').click();
  await expect(page.locator('#recentlyViewedSection')).toBeVisible();
  await expect(page.locator('#recentlyViewedSection')).toContainText('یخچال یک');
});

test('exact large-price sorting puts a no-price available product last', async ({ page }) => {
  await setup(page); await page.locator('#sortSelect').selectOption('price-asc');
  const codes = await page.locator('#productGrid .product-card').evaluateAll(cards => cards.map(card => (card as HTMLElement).dataset.code));
  expect(codes).toEqual(['0002', '0001', '0003']);
  await expect(page.locator('#productGrid .product-card').last()).toContainText('موجود');
  await expect(page.locator('#productGrid .product-card').last()).toContainText('برای دریافت قیمت');
});

for (const mode of ['offline', 'bad-hash', 'hidden']) test(`keeps the last verified snapshot after ${mode}, with no sample fallback`, async ({ page }) => {
  const api = await setup(page); api.setMode(mode);
  await page.locator('#retrySnapshot').click();
  await expect(page.locator('#errorState')).toContainText('آخرین نسخه تأییدشده');
  await expect(page.locator('#productGrid .product-card')).toHaveCount(3);
});

test('304 avoids another data download and a deliberately empty published version clears stale UI', async ({ page }) => {
  const api = await setup(page); api.setMode('cached');
  await page.locator('#retrySnapshot').click(); await expect(page.locator('#loadingState')).toBeHidden();
  expect(api.reads()).toBe(1);
  await page.getByRole('button', { name: 'مشاهده جزئیات یخچال یک', exact: true }).click();
  api.setMode('empty');
  await page.locator('#modalClose').click(); await page.locator('#retrySnapshot').click();
  await expect(page.locator('#productGrid .product-card')).toHaveCount(0);
  await expect(page.locator('#emptyState')).toBeVisible();
});

for (const width of [360, 390, 768]) test(`public RTL catalog fits ${width}px without outer overflow`, async ({ page }) => {
  await page.setViewportSize({ width, height: 850 }); await setup(page);
  expect(await page.locator('html').getAttribute('dir')).toBe('rtl');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (width === 390) await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/catalog-v2-mobile.png', import.meta.url)), fullPage: true });
});

for (const viewport of [{ width: 375, height: 900 }, { width: 768, height: 1000 }, { width: 1440, height: 1000 }]) {
  test(`discovery-first catalog and safe states at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const fixture = await setup(page);
    await page.evaluate(() => document.fonts.ready);
    const search = page.locator('#searchInput');
    await expect(search).toHaveCount(1);
    expect((await search.boundingBox())!.y).toBeLessThan(350);
    expect(await search.evaluate(node => Boolean(node.closest('#hero')))).toBe(true);
    const rail = page.locator('#categoryRail');
    if (viewport.width <= 820) expect((await rail.boundingBox())!.height).toBeLessThan(200);
    const first = page.locator('#productGrid .product-card').first();
    expect((await first.boundingBox())!.y).toBeLessThan(950);
    expect((await page.locator('#sortSelect').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await search.focus(); await expect(search).toBeFocused();
    await page.keyboard.type('0001');
    await expect(page.locator('#productGrid .product-card')).toHaveCount(1);
    await search.fill('');
    await expect(page.locator('#productGrid .product-card')).toHaveCount(3);
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const screenshot = (state: string) => fileURLToPath(new URL(`../../../.artifacts/ui-review-20261110/public-${state}-${viewport.width}.png`, import.meta.url));
    await page.screenshot({ path: screenshot('catalog') });
    await first.focus(); await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await page.locator('.modal-copy').evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgb(255, 255, 255)');
    expect(await page.locator('.product-modal').evaluate(node => parseInt(getComputedStyle(node).paddingTop))).toBeGreaterThanOrEqual(4);
    await expect(page.locator('.site-header .brand img')).toHaveAttribute('src', 'assets/xpoint-on-dark.svg');
    await page.screenshot({ path: screenshot('detail') });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(first).toBeFocused();
    await search.fill('چیزی که وجود ندارد');
    await expect(page.locator('#emptyState')).toBeVisible();
    await page.screenshot({ path: screenshot('empty') });
    await page.locator('#emptyReset').click();
    await expect(page.locator('#productGrid .product-card')).toHaveCount(3);
    fixture.setMode('offline'); await page.locator('#retrySnapshot').click();
    await expect(page.locator('#errorState')).toBeVisible();
    await expect(page.locator('#productGrid .product-card')).toHaveCount(3);
    await page.screenshot({ path: screenshot('partial') });
  });
}

test('refined banner keeps its published image and real CTA on narrow and wide screens', async ({ page }) => {
  const fixture = await setup(page);
  fixture.dataset.campaigns.push({ id: id(30), title: 'بنر آزمایشی X.Point', description: 'فقط داده تست محلی',
    cta_text: 'بررسی محصولات', cta_url: '/#products', placement: 'banner', starts_at: null, ends_at: null,
    image: { id: id(31), width: 1536, height: 1024, main: `media/${id(31)}/main.webp`, thumbnail: `media/${id(31)}/thumb.webp`, role: 'primary', alt_text: 'تصویر آزمایشی بنر' } });
  fixture.dataset.campaigns.push({ ...fixture.dataset.campaigns[0], id: id(32), title: 'بنر آزمایشی دوم' });
  // Existing bundled photo is a visual fixture, not a new campaign or real product media.
  await page.route('**/media/*/main.webp', route => route.fulfill({ contentType: 'image/jpeg',
    body: readFileSync(new URL('../../../assets/category-home.jpg', import.meta.url)) }));
  fixture.setMode('banner');
  await page.locator('#retrySnapshot').click();
  const banner = page.locator('#driveBanner');
  await expect(banner).toBeVisible();
  await expect(banner.getByRole('link', { name: 'بررسی محصولات', exact: true })).toHaveAttribute('href', '/#products');
  await expect.poll(() => banner.locator('.drive-banner-slide.active img').evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: fileURLToPath(new URL(`../../../.artifacts/ui-review-20261110/banner-${width}.png`, import.meta.url)) });
  }
  await expect(page.locator('.drive-banner-controls')).toBeVisible();
  await page.locator('#bannerNext').click();
  await expect(page.locator('.drive-banner-slide.active img')).toHaveAttribute('alt', 'بنر آزمایشی دوم');
});
