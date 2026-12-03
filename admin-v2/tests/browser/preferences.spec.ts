import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
const productId = '30000000-0000-0000-0000-000000000001';
const tagId = '40000000-0000-0000-0000-000000000001';
const stamp = '2026-11-30T10:00:00Z';
async function fixture(page: Page, writable = true, failCreate = false) {
  const writes: { path: string; method: string; body: Record<string, unknown> }[] = [];
  let tags: { id: string; name: string; revision: string }[] = [], selected: typeof tags = [];
  const product = { id: productId, sku: '0001', name: 'کالای تست تگ', brand_id: null, brand_name: null, category_id: null, category_path: [], availability_status: 'ناموجود', visibility_override: 'hidden', is_draft: false, archived_at: null, public_visible: false, current_price_rial: null, price_business_date: null, hq_quantity: null, updated_at: stamp, revision: 'a'.repeat(64), description: '', specifications: {} };
  await page.route('**/api/v1/**', route => {
    const req = route.request(), path = new URL(req.url()).pathname.replace('/api/v1', ''), method = req.method();
    const send = (json: unknown, status = 200) => route.fulfill({ json, status });
    const paged = (items: unknown[]) => ({ items, total: items.length, offset: 0, limit: 100 });
    if (method !== 'GET') writes.push({ path, method, body: req.postDataJSON() });
    if (path === '/auth/me') return send({ user_id: productId, username: 'synthetic', display_name: 'مدیر آزمایشی', is_owner: writable, permissions: writable ? [] : ['imports.prices'], csrf_token: 'b'.repeat(64) });
    if (path === '/admin/branches') return send({ document: { updatedAt: '2026-11-30', branches: [] }, revision: 'a'.repeat(64), published_revision: null, has_unpublished_changes: false });
    if (path === '/admin/snapshots/current') return send(null);
    if (path === '/admin/tags' && method === 'POST') {
      if (failCreate) return send({ detail: 'برچسب ساخته نشد.' }, 503);
      tags = [{ id: tagId, name: String(req.postDataJSON().name), revision: 'c'.repeat(64) }];
      return send(tags[0], 201);
    }
    if (path === '/admin/tags') return send(paged(tags));
    if (path === `/admin/products/${productId}/tags`) {
      if (method === 'PATCH') selected = [...tags];
      return send({ product_id: productId, revision: 'd'.repeat(64), items: selected });
    }
    if (path === `/admin/products/${productId}`) return send(product);
    if (path.endsWith('/images')) return send({ product_id: productId, revision: 'a'.repeat(64), items: [], other_media_count: 0 });
    if (path.endsWith('/video')) return send({ product_id: productId, revision: 'a'.repeat(64), item: null, alt_text: null, unmanaged_video_count: 0 });
    return send(paged([]));
  });
  return writes;
}

for (const width of [375, 768, 1440]) test(`dark dashboard readable and fits ${width}px`, async ({ page }) => {
  await fixture(page); await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width, height: 1000 }); await page.goto('/#/branches');
  await expect(page.getByRole('heading', { name: 'شعب و محل خرید', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByLabel('پوستهٔ نمایش')).toHaveValue('system');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(result.violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) }))).toEqual([]);
  await page.screenshot({ path: `../.artifacts/preferences-browser/admin-dark-${width}.png`, fullPage: true });
});
test('login supports manual light/dark and persists preference without an account', async ({ page }) => {
  await page.route('**/api/v1/auth/me', route => route.fulfill({ status: 401, json: { detail: 'ورود لازم است.' } }));
  await page.emulateMedia({ colorScheme: 'dark' }); await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ورود به پنل مدیریت' })).toBeVisible();
  const picker = page.getByLabel('پوستهٔ نمایش');
  await page.locator('.theme-menu > summary').click();
  await picker.selectOption('light'); await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(picker).toHaveValue('light');
  await page.locator('.theme-menu > summary').click();
  await picker.selectOption('system'); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' }); await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
test('custom tag is created and selected in the product, applied only after explicit save', async ({ page }) => {
  const writes = await fixture(page); await page.goto(`/#/products/${productId}`);
  await page.getByText('برچسب‌های کالا', { exact: true }).click();
  await page.getByLabel('پیداکردن برچسب برای انتخاب', { exact: true }).fill('مناسب هدیهٔ سازمانی');
  await page.getByRole('button', { name: 'ساخت و انتخاب «مناسب هدیهٔ سازمانی»', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'مناسب هدیهٔ سازمانی', exact: true })).toBeChecked();
  expect(writes.map(w => w.path)).toEqual(['/admin/tags']);
  await page.getByRole('checkbox', { name: 'انتخاب نهایی برچسب‌های این کالا را تأیید می‌کنم.' }).check();
  await page.getByRole('button', { name: 'ذخیره برچسب‌های تأییدشده', exact: true }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].path).toBe(`/admin/products/${productId}/tags`);
  expect(writes[1].body.tag_ids).toEqual([tagId]);
  expect(writes.some(w => /price|inventory|activate/.test(w.path))).toBe(false);
});
test('uncertain tag creation is not retried or attached automatically', async ({ page }) => {
  const writes = await fixture(page, true, true); await page.goto(`/#/products/${productId}`);
  await page.getByText('برچسب‌های کالا', { exact: true }).click();
  await page.getByLabel('پیداکردن برچسب برای انتخاب', { exact: true }).fill('تگ آزمایشی');
  await page.getByRole('button', { name: 'ساخت و انتخاب «تگ آزمایشی»', exact: true }).click();
  await expect(page.getByRole('button', { name: 'ساخت و انتخاب «تگ آزمایشی»', exact: true })).toBeDisabled();
  expect(writes.map(w => w.path)).toEqual(['/admin/tags']);
});
