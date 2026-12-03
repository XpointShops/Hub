import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
const id = (n: number) => `30000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
async function fixture(page: Page, editing = false) {
  const writes: { path: string; body: any }[] = [];
  let row: any = editing ? { id: id(10), title: 'جشنواره قبلی', description: null, cta_text: null, cta_url: null, placement: 'festival', starts_at: null, ends_at: null, is_enabled: true, media_id: null, product_ids: [id(27)], revision: 'a'.repeat(64), created_at: '2026-11-30T10:00:00Z', updated_at: '2026-11-30T10:00:00Z', state: 'active' } : null;
  const products = Array.from({ length: 30 }, (_, index) => ({ id: id(index + 1), sku: String(index + 1).padStart(4, '0'), name: `کالای نمونه ${index + 1}`, is_draft: index === 1, archived: false }));
  await page.route('**/api/v1/**', route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname.replace('/api/v1', '');
    const send = (json: unknown, status = 200) => route.fulfill({ json, status });
    if (path === '/auth/me') return send({ user_id: id(90), username: 'test.marketing', display_name: 'بازاریابی تست', is_owner: false, permissions: ['campaigns.manage'], csrf_token: 'e'.repeat(64) });
    if (req.method() !== 'GET') {
      const body = req.postDataJSON(); writes.push({ path, body });
      expect(req.headers()['x-csrf-token']).toBe('e'.repeat(64));
      if (path.startsWith('/admin/campaigns')) { row = { ...row, ...body, id: row?.id ?? id(10), revision: 'b'.repeat(64), created_at: '2026-11-30T10:00:00Z', updated_at: '2026-11-30T10:00:00Z', state: body.is_enabled ? 'active' : 'disabled' }; return send(row); }
      return send({ detail: 'unexpected write' }, 400);
    }
    if (path === '/admin/campaign-products') {
      const q = url.searchParams.get('q') || '', offset = Number(url.searchParams.get('offset') || 0);
      const rows = products.filter(row => !q || `${row.name} ${row.sku}`.includes(q));
      return send({ items: rows.slice(offset, offset + 25), total: rows.length, offset, limit: 25 });
    }
    if (path === `/admin/campaigns/${id(10)}/products`) return send({ items: products.filter(p => row?.product_ids.includes(p.id)), total: row.product_ids.length, offset: 0, limit: 2000 });
    return send({ items: path === '/admin/campaigns' && row ? [row] : [], total: path === '/admin/campaigns' && row ? 1 : 0, offset: 0, limit: Number(url.searchParams.get('limit') || 25) });
  });
  return writes;
}
test('marketing selects across search/pages without submitting or publishing; mobile picker is accessible', async ({ page }) => {
  const writes = await fixture(page); await page.setViewportSize({ width: 375, height: 1000 });
  await page.goto('/#/campaigns'); await page.getByRole('button', { name: 'افزودن بنر یا جشنواره', exact: true }).click();
  await page.getByRole('button', { name: 'نوار جشنواره', exact: true }).click();
  await page.getByLabel('عنوان', { exact: true }).fill('جشنواره منتخب');
  await page.getByLabel('مقصد کلیک روی بنر یا جشنواره').selectOption('products');
  await page.getByLabel('کالای نمونه 1', { exact: false }).first().check();
  const picker = page.getByRole('region', { name: 'انتخاب محصولات جشنواره' });
  await picker.getByRole('button', { name: 'بعدی', exact: true }).click();
  await expect(picker.getByRole('checkbox', { name: /کالای نمونه 27/ })).toBeVisible();
  await page.getByLabel('کالای نمونه 27', { exact: false }).check();
  expect(writes).toEqual([]);
  await picker.getByLabel('جست‌وجوی نام یا کد کالا').fill('0002');
  await picker.getByRole('button', { name: 'جست‌وجوی کالاها' }).click();
  await expect(picker.getByRole('checkbox', { name: /کالای نمونه 2 / })).toBeVisible();
  await expect(picker.getByText('۲ کالای انتخاب‌شده', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('.campaign-product-picker').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'ذخیره جشنواره', exact: true }).click();
  await expect(page.getByText('«جشنواره منتخب» ذخیره شد؛ هنوز کاتالوگ تغییر نکرده است.', { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1); expect(writes[0].body.product_ids).toEqual([id(1), id(27)]);
  expect(writes[0].path).toBe('/admin/campaigns');
});
test('editing loads names outside the current page, preserves selection and permits explicit removal', async ({ page }) => {
  const writes = await fixture(page, true); await page.goto('/#/campaigns');
  await page.getByRole('button', { name: /جشنواره قبلی/ }).click();
  await expect(page.getByRole('button', { name: 'برداشتن کالای نمونه 27', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'برداشتن کالای نمونه 27', exact: true }).click();
  await page.getByRole('button', { name: 'ذخیره جشنواره', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('حداقل یک محصول'); expect(writes).toEqual([]);
  await page.getByLabel('مقصد کلیک روی بنر یا جشنواره').selectOption('link');
  await page.getByRole('button', { name: 'ذخیره جشنواره', exact: true }).click();
  await expect.poll(() => writes.length).toBe(1); expect(writes[0].body.product_ids).toEqual([]);
  expect(writes[0].body.expected_revision).toBe('a'.repeat(64));
});
