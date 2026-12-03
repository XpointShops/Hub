/** Chrome -> real HTTP -> independent FastAPI reader -> real immutable files. No page.route mocks. */
import { test, expect } from '@playwright/test';

test('real reader serves a verified catalog without management API, DB or login', async ({ page, request }) => {
  const errors: string[] = [], external: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', row => { if (!row.url().startsWith('http://127.0.0.1:5175/')) external.push(row.url()); });
  await page.goto('/');
  await expect(page.locator('#productGrid .product-card')).toHaveCount(1);
  await expect(page.locator('#productGrid')).toContainText('0000123');
  await expect(page.locator('#productGrid')).toContainText('موجود');
  const image = page.locator('#productGrid .product-image');
  await image.scrollIntoViewIfNeeded();
  await expect.poll(() => image.evaluate(row => (row as HTMLImageElement).naturalWidth)).toBe(80);
  expect(await image.getAttribute('src')).toContain('/thumb.webp');
  await page.getByRole('button', { name: 'مشاهده جزئیات محصول تست خواننده واقعی', exact: true }).click();
  await expect(page.locator('#modalProductCode')).toHaveText('0000123');
  await expect(page.locator('#modalProductPrice')).toContainText('۱۲٬۳۴۵٬۶۷۸٫۹');
  await expect(page.locator('#modalProductTags')).toContainText('آزمایشی');
  await page.locator('#modalClose').click();
  const current = await request.get('/api/v1/catalog/current');
  expect(current.status()).toBe(200);
  expect(current.headers()['set-cookie']).toBeUndefined();
  const pointer = await current.json();
  const data = await request.get(pointer.data_url);
  expect(data.status()).toBe(200);
  expect(data.headers()['cache-control']).toContain('immutable');
  expect(await data.text()).not.toMatch(/hq_quantity|source_file|password|session_id/);
  const dataset = await data.json();
  const imageUrl = new URL(dataset.products[0].images[0].main, new URL(pointer.data_url, 'http://127.0.0.1:5175')).href;
  const actualImage = await request.get(imageUrl);
  expect(actualImage.status()).toBe(200);
  expect(actualImage.headers()['content-type']).toBe('image/webp');
  expect((await actualImage.body()).subarray(8, 12).toString()).toBe('WEBP');
  const cached = await request.get('/api/v1/catalog/current', { headers: { 'If-None-Match': current.headers().etag } });
  expect(cached.status()).toBe(304);
  const refreshed = page.waitForResponse(row => row.url().endsWith('/catalog/current') && row.status() === 304);
  await page.locator('#retrySnapshot').click(); await refreshed;
  await expect(page.locator('#productGrid .product-card')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]); expect(external).toEqual([]);
});

test('actual unpublished version and management routes remain inaccessible', async ({ request }) => {
  const draft = await request.get('/api/v1/catalog/versions/v1-' + 'b'.repeat(64) + '/data.json');
  expect(draft.status()).toBe(404);
  expect((await request.get('/api/v1/catalog/versions/v1-' + 'b'.repeat(64) + '/media/00000000-0000-0000-0000-000000000004/main.webp')).status()).toBe(404);
  // The test bridge forwards only a public GET whitelist, never auth/admin requests.
  expect((await request.get('/api/v1/admin/products')).status()).toBe(404);
  expect((await request.post('/api/v1/catalog/current', { data: {} })).status()).toBe(404);
});

test('real published video seeks over HTTP Range and active festival works without the management API', async ({ page, request }) => {
  await page.goto('/');
  const festival = page.locator('#festivalStrip');
  await expect(festival).toBeVisible();
  await expect(festival.getByRole('link', { name: /رفتن به کالاها/ })).toHaveAttribute('href', '/#products');
  await page.getByRole('button', { name: 'مشاهده جزئیات محصول تست خواننده واقعی', exact: true }).click();
  await page.getByRole('tab', { name: /ویدئو/ }).click();
  const player = page.locator('video');
  await expect(player).toBeVisible();
  await expect.poll(() => player.evaluate(row => (row as HTMLVideoElement).readyState)).toBeGreaterThan(0);
  await expect(player).toHaveAttribute('poster', /\/poster\.webp$/);
  const url = (await player.getAttribute('src'))!;
  const chunk = await request.get(url, { headers: { Range: 'bytes=0-31' } });
  expect(chunk.status()).toBe(206);
  expect(chunk.headers()['content-range']).toMatch(/^bytes 0-31\/\d+$/);
  expect((await chunk.body()).length).toBe(32);
  const unpublished = url.replace('v1-' + 'a'.repeat(64), 'v1-' + 'b'.repeat(64));
  expect((await request.get(unpublished)).status()).toBe(404);
});

test('slow real video shows a Persian loader without trapping the user or continuing after switching tabs', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  // Delay only: actual response still comes from the real immutable reader, not a mock.
  await page.route('**/main.mp4', async route => { await waiting; await route.continue(); });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'مشاهده جزئیات محصول تست خواننده واقعی', exact: true }).click();
    await page.getByRole('tab', { name: /ویدئو/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'در حال بارگذاری ویدئو…' })).toBeVisible();
    await expect(page.locator('#modalMediaStage')).toHaveAttribute('aria-busy', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('video-waiting-390px.png') });
    await page.getByRole('tab', { name: 'تصویر', exact: true }).click();
    await expect(page.locator('video')).toHaveCount(0);
    await expect(page.locator('.catalog-video-status')).toHaveCount(0);
    expect(await page.locator('#modalMediaStage').getAttribute('aria-busy')).toBeNull();
  } finally { release(); }
});

test('closing a waiting video cancels its player and reopening does not start a hidden video request', async ({ page }) => {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/main.mp4', async route => { await waiting; await route.continue(); });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'مشاهده جزئیات محصول تست خواننده واقعی', exact: true }).click();
    await page.getByRole('tab', { name: /ویدئو/ }).click();
    await expect(page.locator('.catalog-video-status')).toBeVisible();
    await page.locator('#modalClose').click();
    await expect(page.locator('video')).toHaveCount(0);
    await page.locator('#productGrid').getByRole('button', { name: 'مشاهده جزئیات محصول تست خواننده واقعی', exact: true }).click();
    await expect(page.locator('video')).toHaveCount(0);
    await expect(page.locator('.catalog-video-status')).toHaveCount(0);
  } finally { release(); }
});

test('video network failure has a finite error state and an explicit retry reaches the real reader', async ({ page }) => {
  await page.route('**/main.mp4', route => route.abort('failed'));
  await page.goto('/');
  await page.getByRole('button', { name: 'مشاهده جزئیات محصول تست خواننده واقعی', exact: true }).click();
  await page.getByRole('tab', { name: /ویدئو/ }).click();
  await expect(page.locator('.catalog-video-status')).toContainText('ویدئو بارگذاری نشد. دوباره تلاش کنید.');
  await expect(page.locator('.catalog-video-spinner')).toBeHidden();
  await page.unroute('**/main.mp4');
  await page.getByRole('button', { name: 'تلاش دوباره برای ویدئو', exact: true }).click();
  await expect.poll(() => page.locator('video').evaluate(row => (row as HTMLVideoElement).readyState)).toBeGreaterThan(0);
  await expect(page.locator('.catalog-video-status')).toBeHidden();
  await page.locator('video').evaluate(row => row.dispatchEvent(new Event('waiting')));
  await expect(page.locator('.catalog-video-status')).toBeVisible();
  await page.locator('video').evaluate(row => row.dispatchEvent(new Event('playing')));
  await expect(page.locator('.catalog-video-status')).toBeHidden();
});
