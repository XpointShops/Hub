/** Synthetic contracts only: no real account, storage, database or server. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import ExcelJS from 'exceljs';
import { readFile } from 'node:fs/promises';

const id = '30000000-0000-0000-0000-000000000001', stamp = '2026-11-16T06:00:00Z';
const first = '40000000-0000-0000-0000-000000000001', second = '40000000-0000-0000-0000-000000000002';
const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
async function fixture(page: Page, options: { conflict?: boolean; readonly?: boolean; empty?: boolean; reportError?: boolean; delayedReport?: boolean } = {}) {
  const writes: { path: string; body: any }[] = [], errors: string[] = [], reads: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const product = { id, sku: '0007', name: 'کالای نمونه', brand_id: null, brand_name: null, category_id: null, category_path: [],
    availability_status: 'ناموجود', visibility_override: 'hidden', is_draft: false, archived_at: null, public_visible: false,
    current_price_rial: '9000000000000000000', price_business_date: '2026-11-16', hq_quantity: 0, updated_at: stamp, revision: 'a'.repeat(64), description: 'متن قدیمی\n\n<img src=x onerror=bad>', specifications: {} };
  const asset = (mediaId: string, index: number) => ({ id: mediaId, original_name: `photo-${index}.webp`, size_bytes: webp.length, width: 1, height: 1, archived: false, revision: 'c'.repeat(64), created_at: stamp, updated_at: stamp, kind: 'image', content_type: 'image/webp' });
  let images = [first, second].map((mediaId, index) => ({ ...asset(mediaId, index), role: index ? 'gallery' : 'primary', alt_text: `عکس ${index}`, sort_order: index }));
  const products = Array.from({ length: 30 }, (_, index) => index ? { ...product, id: `30000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`, sku: `00${index + 7}`, name: `کالای ${index}` } : product);
  await page.route('**/api/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/v1', '');
    const send = (json: unknown, status = 200) => route.fulfill({ json, status });
    const paged = (items: unknown[]) => { const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 25); return { items: items.slice(offset, offset + limit), total: items.length, offset, limit }; };
    if (request.method() !== 'GET') writes.push({ path, body: request.postDataJSON() }); else reads.push(url.href);
    if (path === '/auth/me') return send({ user_id: id, username: 'synthetic', display_name: 'مدیر آزمون', csrf_token: 'e'.repeat(64), is_owner: !options.readonly, permissions: ['reports.view', 'imports.prices'] });
    if (['/admin/brands', '/admin/categories', '/admin/tags', '/admin/videos', '/admin/import-templates'].includes(path) || path.endsWith('/prices') || path.endsWith('/inventory-history') || path.endsWith('/tags')) return send(paged([]));
    if (path === '/admin/products') return send(paged(url.searchParams.get('q') ? products.filter(item => item.sku === url.searchParams.get('q')) : products));
    if (path === `/admin/products/${id}/images`) {
      if (request.method() === 'PATCH') {
        if (options.conflict) return send({ detail: 'اطلاعات تغییر کرده؛ دوباره بازخوانی کنید.' }, 409);
        images = request.postDataJSON().items.map((item: any, index: number) => ({ ...asset(item.media_id, item.media_id === first ? 0 : 1), ...item, sort_order: index }));
      }
      return send({ product_id: id, revision: 'a'.repeat(64), items: images, other_media_count: 0 });
    }
    if (path === `/admin/products/${id}/video`) return send({ product_id: id, revision: 'a'.repeat(64), item: null, alt_text: null, unmanaged_video_count: 0 });
    if (path.includes('/admin/media/') && path.endsWith('/content')) return route.fulfill({ contentType: 'image/webp', body: webp });
    if (path === `/admin/products/${id}`) {
      if (request.method() === 'PATCH') { const { expected_revision, ...changes } = request.postDataJSON(); expect(expected_revision).toBe('a'.repeat(64)); Object.assign(product, changes); product.revision = 'b'.repeat(64); }
      return send(product);
    }
    if (path === '/admin/analytics') {
      if (options.delayedReport && url.searchParams.get('period') === '30d') await new Promise(resolve => setTimeout(resolve, 500));
      if (options.reportError) return send({ detail: 'گزارش در دسترس نیست.' }, 503);
      const metric = [{ id: null, label: '<img src=x onerror=bad>', count: 7, seconds: 0 }];
      return send({ period: url.searchParams.get('period'), page_views: 7, product_views: 3, searches: 1, events: 11, engagement_percent: 43,
        products: [], categories: options.empty ? [] : metric, searches_top: [], sources: [], devices: [], campaigns: [], utm_campaigns: [], branches: [], section_times: [],
        daily: options.empty ? [] : [{ id: null, label: '2026-11-16', count: 7, seconds: 0 }] });
    }
    return send({ detail: `Unmocked ${path}` }, 404);
  });
  return { writes, errors, reads };
}

for (const width of [375, 768, 1440]) {
  test(`XLSX page scope, server pagination and selection survive at ${width}px`, async ({ page }) => {
    const state = await fixture(page); await page.setViewportSize({ width, height: 1000 }); await page.goto('/#/products');
    await page.getByLabel('انتخاب کالای 0007', { exact: true }).check();
    const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Excel؛ همین صفحه', exact: true }).click();
    const file = await download, book = new ExcelJS.Workbook(); await book.xlsx.load(await readFile((await file.path())!));
    expect(book.worksheets[0].rowCount).toBe(26); expect(book.worksheets[0].getCell('A2').value).toBe('0007');
    expect(book.worksheets[0].getCell('E2').value).toBe('9000000000000000000'); expect(book.worksheets[0].getCell('G2').value).toBe(0);
    await page.getByRole('button', { name: 'بعدی', exact: true }).click();
    await expect(page.getByLabel('انتخاب کالای 0032', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Excel؛ ۱ کالای انتخاب‌شده', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'قبلی', exact: true }).click(); await expect(page.getByLabel('انتخاب کالای 0007', { exact: true })).toBeChecked();
    expect(state.reads.some(url => url.includes('offset=25'))).toBe(true); expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
  test(`real-report chart contract and RTL responsive layout at ${width}px`, async ({ page }, testInfo) => {
    const state = await fixture(page); await page.setViewportSize({ width, height: 1000 }); await page.goto('/#/analytics');
    await expect(page.locator('.analytics-chart svg')).toHaveCount(2);
    await expect(page.getByText('<img src=x onerror=bad>', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(await page.locator('.analytics-chart img').count()).toBe(0);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`analytics-${width}.png`), fullPage: true });
    expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
  });
  test(`bounded text editor preserves legacy text and plain paste at ${width}px`, async ({ page }, testInfo) => {
    const state = await fixture(page); await page.setViewportSize({ width, height: 1000 }); await page.goto(`/#/products/${id}`);
    await page.getByRole('button', { name: 'ویرایشگر متن و فهرست', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'توضیحات کالا', exact: true }); await expect(editor).toHaveAttribute('contenteditable', 'true');
    expect(await editor.locator('img,script,a').count()).toBe(0);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await editor.scrollIntoViewIfNeeded(); await page.screenshot({ path: testInfo.outputPath(`editor-${width}.png`) });
    await editor.focus(); await page.keyboard.press('ControlOrMeta+End');
    await editor.evaluate(element => { const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', '\nمتن تازه'); clipboardData.setData('text/html', '<img src=x onerror=bad>'); element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })); });
    await expect(editor).toContainText('متن تازه');
    await page.getByRole('button', { name: 'حالت متن ساده', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'توضیحات کالا', exact: true })).toHaveValue('متن قدیمی\n\n<img src=x onerror=bad>\nمتن تازه');
    await page.getByRole('button', { name: 'ذخیره مشخصات کالا', exact: true }).click();
    await expect.poll(() => state.writes.length).toBe(1);
    expect(Object.keys(state.writes[0].body).sort()).toEqual(['description', 'expected_revision']);
    expect(state.errors).toEqual([]);
  });
}

test('download a blank import workbook without server mutation or sample business data', async ({ page }) => {
  const state = await fixture(page); await page.goto('/#/imports');
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'دریافت قالب خالی Excel', exact: true }).click();
  const book = new ExcelJS.Workbook(); await book.xlsx.load(await readFile((await (await download).path())!));
  expect(book.worksheets[0].rowCount).toBe(1); expect(book.worksheets[0].getCell('A1').value).toBe('کد کالا'); expect(state.writes).toEqual([]);
});
test('keyboard photo sort is a draft, Escape cancels and save uses revision; conflict never retries', async ({ page }) => {
  const state = await fixture(page, { conflict: true }); await page.goto(`/#/products/${id}`);
  const handle = page.getByRole('button', { name: 'جابه‌جایی photo-0.webp', exact: true }); await handle.focus(); await page.keyboard.press('Space'); await expect(handle).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Escape'); await expect(handle).not.toHaveAttribute('aria-pressed', 'true');
  expect(state.writes).toEqual([]);
  await handle.focus(); await page.keyboard.press('Space'); await expect(handle).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const from = (await handle.locator('..').boundingBox())!, to = (await page.locator('.gallery-grid .media-card').nth(1).boundingBox())!;
  const arrow = Math.abs(to.y - from.y) > Math.abs(to.x - from.x) ? (to.y > from.y ? 'ArrowDown' : 'ArrowUp') : (to.x > from.x ? 'ArrowRight' : 'ArrowLeft');
  await page.keyboard.press(arrow); await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(handle.locator('..')).toHaveCSS('z-index', '2'); await page.keyboard.press('Space'); await expect(handle).not.toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.gallery-grid .media-card').first()).toContainText('photo-1.webp');
  expect(state.writes).toEqual([]);
  await page.getByRole('button', { name: 'ذخیره تصاویر کالا', exact: true }).click();
  await expect(page.getByText('اطلاعات تغییر کرده؛ دوباره بازخوانی کنید.', { exact: false })).toBeVisible();
  expect(state.writes).toHaveLength(1); expect(state.writes[0].body.expected_revision).toBe('a'.repeat(64));
  expect(state.writes[0].body.items.map((item: any) => item.media_id)).toEqual([second, first]);
  expect(state.writes[0].body.items[1].role).toBe('primary');
  await expect(page.getByRole('button', { name: 'ذخیره تصاویر کالا', exact: true })).toBeDisabled(); expect(state.errors).toEqual([]);
});
test('pointer photo sort can be saved and does not change price or inventory', async ({ page }) => {
  const state = await fixture(page); await page.goto(`/#/products/${id}`);
  const source = page.getByRole('button', { name: 'جابه‌جایی photo-0.webp', exact: true }), target = page.locator('.gallery-grid .media-card').nth(1);
  await source.scrollIntoViewIfNeeded(); const from = (await source.boundingBox())!, to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 30, { steps: 20 }); await page.mouse.up();
  await expect(page.locator('.gallery-grid .media-card').first()).toContainText('photo-1.webp'); expect(state.writes).toEqual([]);
  await page.getByRole('button', { name: 'ذخیره تصاویر کالا', exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1); expect(state.writes[0].path).toBe(`/admin/products/${id}/images`);
  expect(Object.keys(state.writes[0].body).sort()).toEqual(['confirmed', 'expected_revision', 'items']); expect(state.errors).toEqual([]);
});
test('read-only updater cannot reorder images or edit metadata', async ({ page }) => {
  const state = await fixture(page, { readonly: true }); await page.goto(`/#/products/${id}`);
  await expect(page.getByText('تصاویر این کالا برای این حساب فقط قابل مشاهده‌اند.', { exact: true })).toBeVisible();
  await expect(page.locator('.image-drag-handle')).toHaveCount(0); await expect(page.getByRole('button', { name: 'ویرایشگر متن و فهرست', exact: true })).toHaveCount(0); expect(state.writes).toEqual([]);
});
test('empty and unavailable reports show no fabricated charts', async ({ page }) => {
  await fixture(page, { empty: true }); await page.goto('/#/analytics');
  await expect(page.getByText('برای این بازه هنوز داده‌ای ثبت نشده است.').first()).toBeVisible(); await expect(page.locator('.analytics-chart')).toHaveCount(0);
  await page.unroute('**/api/v1/**'); await fixture(page, { reportError: true }); await page.reload();
  await expect(page.getByText('گزارش در دسترس نیست.', { exact: true })).toBeVisible(); await expect(page.locator('.analytics-chart')).toHaveCount(0);
});
test('over-limit paste remains visible but cannot be saved', async ({ page }) => {
  const state = await fixture(page); await page.goto(`/#/products/${id}`); await page.getByRole('button', { name: 'ویرایشگر متن و فهرست', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'توضیحات کالا', exact: true }); await editor.focus(); await page.keyboard.press('ControlOrMeta+A');
  await editor.evaluate(element => { const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', 'x'.repeat(20001)); element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })); });
  await expect(page.getByRole('alert')).toContainText('۲۰٬۰۰۰'); await expect(page.getByRole('button', { name: 'ذخیره مشخصات کالا', exact: true })).toBeDisabled(); expect(state.writes).toEqual([]);
});
test('optional editor chunk failure falls back to the original editable draft', async ({ page }) => {
  const state = await fixture(page); await page.route('**/TextEditor.tsx*', route => route.abort());
  await page.goto(`/#/products/${id}`); await page.getByRole('textbox', { name: 'توضیحات کالا', exact: true }).fill('پیش‌نویس حفظ شود');
  await page.getByRole('button', { name: 'ویرایشگر متن و فهرست', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('متن ساده در دسترس است');
  await expect(page.getByRole('textbox', { name: 'توضیحات کالا', exact: true })).toHaveValue('پیش‌نویس حفظ شود'); expect(state.writes).toEqual([]);
});
test('list formatting, undo and redo produce canonical text without HTML', async ({ page }) => {
  const state = await fixture(page); await page.goto(`/#/products/${id}`);
  await page.getByRole('textbox', { name: 'توضیحات کالا', exact: true }).fill('یک\nدو');
  await page.getByRole('button', { name: 'ویرایشگر متن و فهرست', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'توضیحات کالا', exact: true }); await editor.focus(); await page.keyboard.press('ControlOrMeta+A');
  await page.getByRole('button', { name: 'فهرست نقطه‌ای', exact: true }).click(); await expect(editor.locator('ul li')).toHaveCount(2);
  await page.getByRole('button', { name: 'واگرد متن', exact: true }).click(); await expect(editor.locator('ul')).toHaveCount(0);
  await page.getByRole('button', { name: 'بازانجام متن', exact: true }).click(); await expect(editor.locator('ul li')).toHaveCount(2);
  await page.getByRole('button', { name: 'حالت متن ساده', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'توضیحات کالا', exact: true })).toHaveValue('• یک\n• دو'); expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});
test('changing reporting period cancels stale results and keeps the requested server period', async ({ page }) => {
  const state = await fixture(page, { delayedReport: true }); await page.goto('/#/analytics');
  await page.getByRole('button', { name: 'امروز', exact: true }).click(); await expect(page.locator('.analytics-chart svg')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'امروز', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(state.reads.some(url => url.includes('period=today'))).toBe(true); expect(state.errors).toEqual([]);
});
test.describe('touch photo ordering', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 1800 } });
  test('touch handle drag works without scrolling the gallery or silently saving', async ({ page }) => {
    const state = await fixture(page); await page.goto(`/#/products/${id}`);
    const source = page.getByRole('button', { name: 'جابه‌جایی photo-0.webp', exact: true }), target = page.locator('.gallery-grid .media-card').nth(1);
    await source.scrollIntoViewIfNeeded(); const from = (await source.boundingBox())!, to = (await target.boundingBox())!;
    const session = await page.context().newCDPSession(page), x = from.x + from.width / 2, y = from.y + from.height / 2;
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 12; step++) await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (to.x + to.width / 2 - x) * step / 12, y: y + (to.y + 30 - y) * step / 12 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await session.detach();
    await expect(page.locator('.gallery-grid .media-card').first()).toContainText('photo-1.webp'); expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
  });
});
