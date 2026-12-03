/** Uppy in real Chrome / synthetic Tus HTTP contract. Real tusd is a separate Python gate. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
const id = 'a'.repeat(32), uid = '30000000-0000-0000-0000-000000000001', stamp = '2026-11-16T06:00:00Z';
async function fixture(page: Page, options: { enabled?: boolean; failChunk?: boolean; foreignLocation?: boolean; previous?: boolean } = {}) {
  const calls: { method: string; path: string; csrf?: string; size: number; metadata?: string }[] = [], errors: string[] = [];
  let offset = 0, length = 0, finalized = false;
  page.on('pageerror', error => errors.push(error.message));
  const asset = { id: uid, original_name: 'synthetic.mp4', size_bytes: 120, width: 64, height: 32, duration_ms: 1000, has_audio: false, archived: false, created_at: stamp, updated_at: stamp, revision: 'a'.repeat(64) };
  await page.route('**/api/v1/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname.replace('/api/v1', '');
    const send = (json: unknown, status = 200) => route.fulfill({ json, status });
    if (path === '/auth/me') return send({ user_id: uid, username: 'synthetic', display_name: 'مدیر آزمون', is_owner: true, permissions: [], csrf_token: 'e'.repeat(64) });
    if (path === '/admin/video-uploads/config') return send({ enabled: options.enabled ?? true, max_size: 67108864, chunk_size: 4194304 });
    if (path === '/admin/media' || path === '/admin/videos') return send({ items: path === '/admin/videos' && finalized ? [asset] : [], total: path === '/admin/videos' && finalized ? 1 : 0, offset: 0, limit: 12 });
    if (path.startsWith('/admin/video-uploads')) {
      calls.push({ method: req.method(), path, csrf: req.headers()['x-csrf-token'], size: req.postDataBuffer()?.length ?? 0, metadata: req.headers()['upload-metadata'] });
      const headers = { 'Tus-Resumable': '1.0.0', 'Upload-Offset': String(offset), 'Upload-Length': String(length) };
      if (req.method() === 'GET' && path === '/admin/video-uploads') return send({ items: options.previous ? [{ id, name: 'previous.mp4', size: 32, offset: 16 }] : [] });
      if (path.endsWith('/finalize')) { finalized = true; return send(asset); }
      if (req.method() === 'POST') { length = Number(req.headers()['upload-length']); return route.fulfill({ status: 201, headers: { ...headers, Location: options.foreignLocation ? 'https://evil.invalid/files/' + id : '/api/v1/admin/video-uploads/' + id } }); }
      if (req.method() === 'HEAD') return route.fulfill({ status: 200, headers });
      if (req.method() === 'DELETE') { options.previous = false; return route.fulfill({ status: 204, headers }); }
      if (req.method() === 'PATCH') {
        if (options.failChunk) return send({ detail: 'اتصال قطع شد؛ ادامه را دستی انتخاب کنید.' }, 503);
        expect(req.headers()['upload-offset']).toBe(String(offset)); offset += req.postDataBuffer()?.length ?? 0;
        return route.fulfill({ status: 204, headers: { ...headers, 'Upload-Offset': String(offset) } });
      }
    }
    if (path.endsWith('/content')) return route.fulfill({ status: 404 });
    return send({ detail: 'Unavailable synthetic fixture' }, 404);
  });
  return { calls, errors, allowChunks: () => { options.failChunk = false; }, get offset() { return offset; } };
}
async function open(page: Page) {
  await page.goto('/#/media'); await page.getByText('بارگذاری ویدئوی تازه', { exact: true }).click();
  await expect(page.getByRole('region', { name: 'بارگذاری ادامه‌پذیر ویدئو', exact: true })).toBeVisible();
  await expect(page.locator('.uppy-Dashboard-input').first()).toBeAttached();
}
for (const width of [375, 1440]) test(`Uppy uploads bounded chunks and explicitly finalizes without publication at ${width}px`, async ({ page }) => {
  const state = await fixture(page); await page.setViewportSize({ width, height: 1000 }); await open(page);
  expect((await new AxeBuilder({ page }).include('.resumable-video').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  await page.locator('.uppy-Dashboard-input').first().setInputFiles({ name: 'synthetic.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(4194304 + 32, 1) });
  await page.locator('.uppy-StatusBar-actionBtn--upload').click();
  await expect.poll(() => state.calls.some(call => call.path.endsWith('/finalize'))).toBe(true);
  expect(state.calls.filter(call => call.method === 'PATCH').map(call => call.size)).toEqual([4194304, 32]);
  expect(state.calls.every(call => call.csrf === 'e'.repeat(64))).toBe(true); expect(state.calls.filter(call => call.method === 'POST')).toHaveLength(2);
  expect(state.calls.some(call => /snapshots|products/.test(call.path))).toBe(false); expect(state.errors).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});
test('a failed chunk is not silently retried or processed', async ({ page }) => {
  const state = await fixture(page, { failChunk: true }); await open(page);
  await page.locator('.uppy-Dashboard-input').first().setInputFiles({ name: 'synthetic.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(32, 1) });
  await page.locator('.uppy-StatusBar-actionBtn--upload').click();
  await expect(page.locator('.resumable-video > .notice[role="alert"]')).toContainText('انتقال کامل نشد');
  expect(state.calls.filter(call => call.method === 'PATCH')).toHaveLength(1); expect(state.calls.some(call => call.path.endsWith('/finalize'))).toBe(false);
  state.allowChunks(); await page.locator('.uppy-StatusBar-actionBtn--retry').click();
  await expect.poll(() => state.calls.some(call => call.path.endsWith('/finalize'))).toBe(true);
  expect(state.calls.filter(call => call.method === 'POST' && !call.path.endsWith('/finalize'))).toHaveLength(1);
  expect(state.calls.some(call => call.method === 'HEAD')).toBe(true);
});
test('disabled resumable capability preserves the existing multipart uploader', async ({ page }) => {
  const state = await fixture(page, { enabled: false }); await page.goto('/#/media'); await page.getByText('بارگذاری ویدئوی تازه', { exact: true }).click();
  await expect(page.getByLabel('فایل ویدئو', { exact: true })).toBeVisible(); await expect(page.locator('.uppy-Dashboard')).toHaveCount(0); expect(state.calls).toEqual([]);
});
test('untrusted upload Location never receives a request or CSRF header', async ({ page }) => {
  const state = await fixture(page, { foreignLocation: true }), foreign: string[] = [];
  await page.route('https://evil.invalid/**', route => { foreign.push(route.request().url()); return route.abort(); });
  await open(page); await page.locator('.uppy-Dashboard-input').first().setInputFiles({ name: 'synthetic.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(32, 1) });
  await page.locator('.uppy-StatusBar-actionBtn--upload').click();
  await expect(page.locator('.resumable-video > .notice[role="alert"]')).toBeVisible();
  expect(foreign).toEqual([]); expect(state.calls.filter(call => call.method === 'PATCH')).toEqual([]); expect(state.calls.some(call => call.path.endsWith('/finalize'))).toBe(false);
});
test('the operator can reclaim an abandoned own transfer without changing media or publication', async ({ page }) => {
  const state = await fixture(page, { previous: true }); await open(page);
  await page.getByText('انتقال‌های موقت قبلی من', { exact: true }).click(); await expect(page.getByText('previous.mp4', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'لغو انتقال موقت previous.mp4', exact: true }).click();
  await expect(page.getByText('انتقال موقت قبلی ندارید.', { exact: true })).toBeVisible();
  expect(state.calls.filter(call => call.method === 'DELETE')).toEqual([{ method: 'DELETE', path: `/admin/video-uploads/${id}`, csrf: 'e'.repeat(64), size: 0, metadata: undefined }]);
  expect(state.calls.filter(call => call.method === 'POST' || call.method === 'PATCH')).toEqual([]); expect(state.errors).toEqual([]);
});
