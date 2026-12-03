/** Real Chrome interactions with mocked API contracts; never uses live accounts/data. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const productId = '30000000-0000-0000-0000-000000000001';
const assetId = '40000000-0000-0000-0000-000000000001';
const campaignId = '50000000-0000-0000-0000-000000000001';
const stamp = '2026-11-07T06:00:00Z';
const version = 'v1-' + 'a'.repeat(64);
const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');

test('type is chosen before media or settings; changing type preserves unsaved fields', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto('/#/campaigns');
  await page.getByRole('button', { name: 'افزودن بنر یا جشنواره', exact: true }).click();
  await expect(page.getByLabel('عنوان', { exact: true })).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'چه چیزی می‌خواهید نمایش دهید؟', exact: true })).toBeFocused();
  expect((await page.getByRole('button', { name: 'بنر تصویری', exact: true }).boundingBox())!.y).toBeLessThan(650);
  await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/ui-review-20261110/campaign-first-375.png', import.meta.url)) });
  await page.getByRole('button', { name: 'بنر تصویری', exact: true }).click();
  await expect(page.getByLabel('عکس بنر', { exact: true })).toBeVisible();
  await page.getByLabel('عنوان', { exact: true }).fill('عنوان حفظ شود');
  await expect(page.getByLabel('لینک دکمه', { exact: true })).toBeHidden();
  await page.getByText('لینک و زمان‌بندی؛ اختیاری', { exact: true }).click();
  await page.getByLabel('متن دکمه', { exact: true }).fill('ببینید');
  await page.getByRole('button', { name: 'نوار جشنواره', exact: true }).click();
  await expect(page.getByLabel('عنوان', { exact: true })).toHaveValue('عنوان حفظ شود');
  await expect(page.getByLabel('متن دکمه', { exact: true })).toHaveValue('ببینید');
  await expect(page.getByLabel('عکس جشنواره', { exact: true })).toBeVisible();
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

async function fixture(page: Page, options: { owner?: boolean; stale?: boolean; conflict?: boolean; uploadFailure?: boolean; previewFailure?: boolean; imageFailure?: boolean; imageMismatch?: boolean; emptyCurrent?: boolean; videoHold?: boolean } = {}) {
  const writes: { path: string; method: string; json: any; csrf?: string }[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let campaign: any = null, gallery: any[] = [], productRevision = 'a'.repeat(64);
  const asset = { id: assetId, original_name: 'banner.webp', size_bytes: webp.length, width: 1, height: 1, archived: false,
    revision: 'c'.repeat(64), created_at: stamp, updated_at: stamp, kind: 'image', content_type: 'image/webp' };
  const product = () => ({ id: productId, sku: '0007', name: 'کالای نمونه', brand_id: null, brand_name: null, category_id: null, category_path: [],
    availability_status: 'ناموجود', visibility_override: 'hidden', is_draft: false, archived_at: null, public_visible: false,
    current_price_rial: '1000', price_business_date: '2026-11-07', hq_quantity: 7, updated_at: stamp, revision: productRevision, description: '', specifications: {} });
  const prepared = { id: campaignId, version, state: 'prepared', checksum_sha256: 'a'.repeat(64), product_count: 1, created_at: stamp, published_at: null, is_current: false };
  let current: any = options.emptyCurrent ? null : { version: 'v1-' + 'b'.repeat(64), revision: 'd'.repeat(64), data_sha256: 'b'.repeat(64), product_count: 1 };
  await page.route('**/api/v1/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname.replace('/api/v1', ''), method = req.method();
    const json = method === 'GET' || req.headers()['content-type']?.startsWith('multipart/') ? null : req.postDataJSON();
    if (method !== 'GET') writes.push({ path, method, json, csrf: req.headers()['x-csrf-token'] });
    const send = (value: unknown, status = 200) => route.fulfill({ json: value, status });
    const paged = (items: unknown[]) => ({ items, total: items.length, offset: 0, limit: Number(url.searchParams.get('limit') ?? 25) });
    if (path === '/auth/me') return send({ user_id: productId, username: 'test.manager', display_name: 'مدیر تست', csrf_token: 'e'.repeat(64),
      is_owner: options.owner ?? true, permissions: ['campaigns.manage'] });
    if (path === '/admin/media/images' && method === 'POST') {
      expect(req.headers()['content-type']).toContain('multipart/form-data; boundary=');
      expect(req.postData()).toContain('filename="banner.webp"');
      return options.uploadFailure ? send({ detail: 'عکس ذخیره نشد.' }, 503) : send(asset, 201);
    }
    if (path === '/admin/media') return send(paged([asset]));
    if (path === '/admin/video-uploads/config') return send({ enabled: false, max_size: 67108864, chunk_size: 4194304, on_hold: options.videoHold ?? false });
    if (path === `/admin/media/${assetId}`) return send(asset);
    if (path === `/admin/snapshots/${version}/media/${assetId}/thumb.webp` && options.imageFailure) return send({ detail: 'تصویر در دسترس نیست.' }, 503);
    if (path === `/admin/media/${assetId}/content` || path === `/admin/snapshots/${version}/media/${assetId}/thumb.webp`) return route.fulfill({ contentType: 'image/webp', body: webp });
    if (['/admin/brands', '/admin/categories', '/admin/tags', '/admin/videos'].includes(path)) return send(paged([]));
    if (path === '/admin/campaigns') {
      if (method === 'POST') { campaign = { ...json, id: campaignId, revision: 'c'.repeat(64), state: json.is_enabled ? 'active' : 'disabled', created_at: stamp, updated_at: stamp }; return send(campaign, 201); }
      return send(paged(campaign ? [campaign] : []));
    }
    if (path === `/admin/products/${productId}/images`) {
      if (method === 'PATCH') { gallery = json.items.map((item: any, index: number) => ({ ...asset, role: item.role, alt_text: item.alt_text, sort_order: index })); productRevision = 'f'.repeat(64); }
      return send({ product_id: productId, revision: productRevision, items: gallery, other_media_count: 0 });
    }
    if (path === `/admin/products/${productId}/video`) return send({ product_id: productId, revision: productRevision, item: null, alt_text: null, unmanaged_video_count: 0 });
    if (path.endsWith('/prices') || path.endsWith('/inventory-history')) return send(paged([]));
    if (path === `/admin/products/${productId}`) return send(product());
    if (path === '/admin/snapshots/current') return send(current);
    if (path === '/admin/snapshots/previous') return send(null);
    if (path === '/admin/snapshots/prepare') return send(prepared, 201);
    if (path === `/admin/snapshots/${version}/preview`) return options.previewFailure ? send({ detail: 'پیش‌نمایش در دسترس نیست.' }, 503) : send({ snapshot: prepared, source_current: !options.stale,
      data: { products: [{ id: productId, sku: '0007', name: 'کالای نمونه', category_path: [], price_rial: '1000', availability_status: 'ناموجود', images: [] }],
        categories: [], brands: [], campaigns: campaign?.is_enabled ? [{ ...campaign, image: { id: options.imageMismatch ? '40000000-0000-0000-0000-000000000002' : assetId } }] : [] } });
    if (path === `/admin/snapshots/${version}/activate`) {
      if (options.conflict) return send({ detail: 'اطلاعات هم‌زمان تغییر کرده است.' }, 409);
      current = { ...current, version, revision: 'f'.repeat(64), data_sha256: 'a'.repeat(64), product_count: 1 };
      return send({ ...prepared, state: 'published', is_current: true, published_at: stamp });
    }
    if (path === '/admin/snapshots') return send(paged([]));
    return send({ detail: `Unmocked ${method} ${path}` }, 404);
  });
  return { writes, errors };
}

async function campaignUpload(page: Page) {
  await page.goto('/#/campaigns');
  await page.getByRole('button', { name: 'افزودن بنر یا جشنواره', exact: true }).click();
  await page.getByRole('button', { name: 'بنر تصویری', exact: true }).click();
  await page.getByLabel('عکس بنر', { exact: true }).setInputFiles({ name: 'banner.webp', mimeType: 'image/webp', buffer: webp });
  await page.getByRole('button', { name: 'آپلود و انتخاب عکس بنر', exact: true }).click();
}

for (const width of [375, 768, 1440]) test(`live preview switches size without writing or leaving editor at ${width}px`, async ({ page }) => {
  const state = await fixture(page); await page.setViewportSize({ width, height: 1000 });
  const mainRead = page.waitForRequest(request => request.url().includes(`/admin/media/${assetId}/content?variant=main`));
  await campaignUpload(page); await mainRead;
  const preview = page.getByRole('region', { name: 'پیش‌نمایش زنده محتوا', exact: true });
  await expect(preview.getByRole('img', { name: 'پیش‌نمایش banner.webp', exact: true })).toBeVisible();
  await preview.getByRole('button', { name: 'گوشی', exact: true }).click();
  await expect(preview.getByRole('button', { name: 'گوشی', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await preview.locator('.campaign-preview-frame').evaluate(node => node.clientWidth)).toBeLessThanOrEqual(375);
  const ratio = await preview.locator('.full-banner-preview').evaluate(node => node.clientWidth / node.clientHeight);
  expect(ratio).toBeGreaterThan(2.95); expect(ratio).toBeLessThan(3.05);
  await page.getByLabel('عنوان', { exact: true }).fill('پیشنهاد ویژه');
  await page.getByRole('button', { name: 'نوار جشنواره', exact: true }).click();
  await expect(preview.getByText('پیشنهاد ویژه', { exact: true })).toBeVisible();
  expect(state.writes.map(row => row.path)).toEqual(['/admin/media/images']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await preview.screenshot({ path: fileURLToPath(new URL(`../../../.artifacts/ui-review-20261110/live-preview-${width}.png`, import.meta.url)) });
  page.once('dialog', prompt => prompt.dismiss()); await page.getByRole('button', { name: 'بستن ویرایشگر', exact: true }).click();
  await expect(page.getByLabel('عنوان', { exact: true })).toHaveValue('پیشنهاد ویژه');
  page.once('dialog', prompt => prompt.accept()); await page.getByRole('button', { name: 'بستن ویرایشگر', exact: true }).click();
  await expect(page.getByLabel('عنوان', { exact: true })).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

async function saveCampaign(page: Page) {
  await campaignUpload(page);
  await expect(page.getByRole('img', { name: 'پیش‌نمایش banner.webp' })).toBeVisible();
  await page.getByLabel('عنوان', { exact: true }).fill('بنر تست');
  await expect(page.getByRole('button', { name: 'بنر تصویری', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('checkbox', { name: 'نمایش این جشنواره در کاتالوگ فعال باشد.', exact: true }).check();
  await page.getByRole('button', { name: 'ذخیره بنر', exact: true }).click();
  await expect(page.getByText('«بنر تست» ذخیره شد', { exact: false })).toBeVisible();
}

test('campaign uploads and selects in place; save alone never publishes', async ({ page }) => {
  const state = await fixture(page);
  await saveCampaign(page);
  expect(state.writes.map(row => row.path)).toEqual(['/admin/media/images', '/admin/campaigns']);
  expect(state.writes[1].json).toMatchObject({ media_id: assetId, placement: 'banner', confirmed: true, is_enabled: true });
  expect(state.writes.every(row => row.csrf === 'e'.repeat(64))).toBe(true);
  expect(state.errors).toEqual([]);
});

test('product upload is visible in its own record and first image is selected as primary', async ({ page }) => {
  const state = await fixture(page);
  await page.goto(`/#/products/${productId}`);
  const input = page.getByLabel('عکس جدید این کالا', { exact: true });
  await expect(input).toBeVisible();
  await input.setInputFiles({ name: 'banner.webp', mimeType: 'image/webp', buffer: webp });
  await page.getByRole('button', { name: 'آپلود و انتخاب برای این کالا', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'عکس اصلی کالا', exact: true })).toBeChecked();
  expect(state.writes.map(row => row.path)).toEqual(['/admin/media/images']);
  await page.getByRole('button', { name: 'ذخیره تصاویر کالا', exact: true }).click();
  await expect(page.getByText('تصاویر کالا ذخیره شد', { exact: false })).toBeVisible();
  expect(state.writes[1]).toMatchObject({ path: `/admin/products/${productId}/images`, method: 'PATCH',
    json: { expected_revision: 'a'.repeat(64), confirmed: true, items: [{ media_id: assetId, role: 'primary', alt_text: null }] } });
  expect(state.writes).toHaveLength(2);
  expect(state.errors).toEqual([]);
});

for (const emptyCurrent of [false, true]) test(`simple publish previews first and requires a second click (empty=${emptyCurrent})`, async ({ page }) => {
  const state = await fixture(page, { emptyCurrent });
  await saveCampaign(page);
  await page.getByRole('button', { name: 'بررسی تغییرات برای نمایش', exact: true }).click();
  await expect(page.getByRole('img', { name: 'تصویر آماده انتشار بنر تست', exact: true })).toBeVisible();
  await expect(page.getByText('این تأیید، همه اطلاعات فعلیِ قابل‌نمایش کاتالوگ را منتشر می‌کند؛ فقط تغییر همین فرم نیست.')).toBeVisible();
  expect(state.writes.map(row => row.path)).not.toContain(`/admin/snapshots/${version}/activate`);
  await page.getByRole('button', { name: 'انتشار در کاتالوگ', exact: true }).click();
  await expect(page.getByText('تغییرات در کاتالوگ منتشر شد.', { exact: false })).toBeVisible();
  expect(state.writes.at(-1)).toMatchObject({ path: `/admin/snapshots/${version}/activate`, json: { confirmed: true, expected_current_revision: emptyCurrent ? null : 'd'.repeat(64) } });
  expect(state.writes.filter(row => row.path.endsWith('/activate'))).toHaveLength(1);
  expect(state.errors).toEqual([]);
});

test('stale preview cannot be published', async ({ page }) => {
  const state = await fixture(page, { stale: true });
  await page.goto('/#/publication');
  await page.getByRole('button', { name: 'بررسی تغییرات برای نمایش', exact: true }).click();
  await expect(page.getByRole('button', { name: 'انتشار در کاتالوگ', exact: true })).toBeDisabled();
  expect(state.writes.map(row => row.path)).toEqual(['/admin/snapshots/prepare']);
});

test('concurrent publication conflict is not retried or overwritten', async ({ page }) => {
  const state = await fixture(page, { conflict: true });
  await page.goto('/#/publication');
  await page.getByRole('button', { name: 'بررسی تغییرات برای نمایش', exact: true }).click();
  const publish = page.getByRole('button', { name: 'انتشار در کاتالوگ', exact: true });
  await publish.click();
  await expect(page.getByRole('alert')).toContainText('اطلاعات هم‌زمان تغییر کرده است.');
  await expect(publish).toBeDisabled();
  expect(state.writes.filter(row => row.path.endsWith('/activate'))).toHaveLength(1);
});

test('upload failure keeps the editor and prevents accidental save or retry', async ({ page }) => {
  const state = await fixture(page, { uploadFailure: true });
  await campaignUpload(page);
  await expect(page.getByRole('button', { name: 'ذخیره بنر', exact: true })).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText('عکس ذخیره نشد.');
  expect(state.writes.map(row => row.path)).toEqual(['/admin/media/images']);
});

test('failed preview never activates and never silently retries preparation', async ({ page }) => {
  const state = await fixture(page, { previewFailure: true });
  await page.goto('/#/publication');
  await page.getByRole('button', { name: 'بررسی تغییرات برای نمایش', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('پیش‌نمایش در دسترس نیست.');
  await expect(page.getByRole('button', { name: 'انتشار در کاتالوگ', exact: true })).toHaveCount(0);
  expect(state.writes.map(row => row.path)).toEqual(['/admin/snapshots/prepare']);
});

test('campaign-only manager cannot upload or publish without separate grants', async ({ page }) => {
  const state = await fixture(page, { owner: false });
  await page.goto('/#/campaigns');
  await page.getByRole('button', { name: 'افزودن بنر یا جشنواره', exact: true }).click();
  await page.getByRole('button', { name: 'نوار جشنواره', exact: true }).click();
  await expect(page.getByLabel('عکس جشنواره', { exact: true })).toHaveCount(0);
  await page.getByLabel('عنوان', { exact: true }).fill('نوار تست');
  await page.getByRole('button', { name: 'ذخیره جشنواره', exact: true }).click();
  await expect(page.getByText('تنظیمات ذخیره شد؛ مدیر دارای دسترسی انتشار باید نمایش در کاتالوگ را تأیید کند.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'بررسی تغییرات برای نمایش', exact: true })).toHaveCount(0);
  expect(state.writes.map(row => row.path)).toEqual(['/admin/campaigns']);
});

test('invalid file never reaches the upload API or saves the campaign', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/#/campaigns');
  await page.getByRole('button', { name: 'افزودن بنر یا جشنواره', exact: true }).click();
  await page.getByRole('button', { name: 'نوار جشنواره', exact: true }).click();
  await page.getByLabel('عکس جشنواره', { exact: true }).setInputFiles({ name: 'invalid.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
  await page.getByRole('button', { name: 'آپلود و انتخاب عکس جشنواره', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('فقط عکس JPG، PNG یا WebP');
  expect(state.writes).toEqual([]);
});

test('missing snapshot banner image blocks the final publish action', async ({ page }) => {
  const state = await fixture(page, { imageFailure: true });
  await saveCampaign(page);
  await page.getByRole('button', { name: 'بررسی تغییرات برای نمایش', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('تصویر پیش‌نمایش دریافت نشد');
  await expect(page.getByRole('button', { name: 'انتشار در کاتالوگ', exact: true })).toBeDisabled();
  expect(state.writes.some(row => row.path.endsWith('/activate'))).toBe(false);
});

test('a different banner image in preview cannot replace the saved selection', async ({ page }) => {
  const state = await fixture(page, { imageMismatch: true });
  await saveCampaign(page);
  await page.getByRole('button', { name: 'بررسی تغییرات برای نمایش', exact: true }).click();
  await expect(page.getByText('تنظیم این جشنواره با آخرین ذخیره شما یکسان نیست؛ فرم را بازخوانی کنید. انتشار متوقف شد.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'انتشار در کاتالوگ', exact: true })).toBeDisabled();
  expect(state.writes.some(row => row.path.endsWith('/activate'))).toBe(false);
});

for (const width of [375, 768, 1440]) test(`inline campaign upload and review fit RTL at ${width}px`, async ({ page }, testInfo) => {
  const state = await fixture(page);
  await page.setViewportSize({ width, height: 960 });
  await saveCampaign(page);
  await page.getByRole('button', { name: 'بررسی تغییرات برای نمایش', exact: true }).click();
  await expect(page.getByRole('img', { name: 'تصویر آماده انتشار بنر تست', exact: true })).toBeVisible();
  expect(await page.locator('form form').count()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`inline-review-${width}.png`), fullPage: true });
  expect(state.writes.some(row => row.path.endsWith('/activate'))).toBe(false);
  expect(state.errors).toEqual([]);
});
for (const path of ['/#/media', `/#/products/${productId}`]) test(`owner video hold preserves image workflow and sends no video operation at ${path}`, async ({ page }) => {
  const state = await fixture(page, { videoHold: true });
  const videoCalls: string[] = [];
  page.on('request', request => { if (/\/admin\/(videos|video-uploads)(?:[/?]|$)/.test(request.url()) && !request.url().includes('/video-uploads/config')) videoCalls.push(request.url()); });
  await page.goto(path);
  await expect(page.getByText('مدیریت و بارگذاری ویدئوی جدید فعلاً در تعلیق است. فایل‌ها و ویدئوهای قبلاً منتشرشده حذف نشده‌اند.', { exact: true })).toBeVisible();
  await expect(page.getByRole('form', { name: 'بارگذاری ویدئو' })).toHaveCount(0);
  expect(videoCalls).toEqual([]); expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});
