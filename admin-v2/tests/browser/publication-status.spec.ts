/** Read-only publication status against mocked HTTP; no live database or account. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const version = 'v1-' + 'a'.repeat(64);
async function fixture(page: Page, mode: 'current' | 'pending' | 'error' | 'race' | 'empty' | 'restricted') {
  const requests: { path: string; method: string }[] = [];
  let reads = 0;
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    requests.push({ path, method: route.request().method() });
    const send = (json: unknown, status = 200) => route.fulfill({ json, status });
    if (path === '/auth/me') return send({ user_id: '30000000-0000-0000-0000-000000000001', username: 'test.manager', display_name: 'مدیر تست', csrf_token: 'e'.repeat(64), is_owner: mode !== 'restricted', permissions: ['imports.inventory'] });
    if (path === '/admin/snapshots/current') {
      reads++;
      if (mode === 'empty') return send(null);
      if (mode === 'error') return send({ detail: 'offline' }, 503);
      return send({ version, revision: mode === 'race' ? reads.toString(16).padStart(64, '0') : 'b'.repeat(64), data_sha256: 'a'.repeat(64) });
    }
    if (path.endsWith('/preview')) return send({ source_current: mode !== 'pending', snapshot: { version, checksum_sha256: 'a'.repeat(64), state: 'published', product_count: 0, is_current: true }, data: { products: [], brands: [], categories: [], campaigns: [] } });
    return send({ items: [], total: 0, offset: 0, limit: 25 });
  });
  await page.goto('/#/products');
  return requests;
}
for (const mode of ['current', 'pending', 'error', 'race', 'empty', 'restricted'] as const) test(`publication status ${mode} is truthful and GET-only`, async ({ page }) => {
  const requests = await fixture(page, mode);
  const bar = page.getByRole('region', { name: 'وضعیت نمایش کاتالوگ', exact: true });
  const text = { current: 'در آخرین بررسی، اطلاعات ذخیره‌شده با نسخه منتشرشده یکسان بود', pending: 'تغییرات ذخیره‌شده هنوز منتشر نشده‌اند', error: 'وضعیت انتشار تأیید نشد؛ دوباره بررسی کنید', race: 'وضعیت انتشار تأیید نشد؛ دوباره بررسی کنید', empty: 'هنوز کاتالوگی منتشر نشده', restricted: 'تأیید و انتشار با مدیر بازاریابی یا مدیرکل است' };
  await expect(bar).toContainText(text[mode]);
  expect(requests.every(row => row.method === 'GET')).toBe(true);
  if (mode === 'restricted') expect(requests.some(row => row.path.startsWith('/admin/snapshots'))).toBe(false);
  if (mode === 'error' || mode === 'race') await expect(bar).not.toContainText(text.current);
  if (mode !== 'restricted') {
    await bar.getByRole('link', { name: 'بررسی و انتشار کاتالوگ', exact: true }).click();
    await expect(page).toHaveURL(/#\/publication$/);
  }
});

test('local saved summary is labelled as local and rechecks without preparing a version', async ({ page }) => {
  const requests = await fixture(page, 'pending');
  const bar = page.getByRole('region', { name: 'وضعیت نمایش کاتالوگ', exact: true });
  await expect(bar).toContainText('تغییرات ذخیره‌شده هنوز منتشر نشده‌اند');
  const previous = requests.length;
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('xpoint:saved', { detail: { area: 'قیمت کالا' } })));
  await expect(bar).toContainText('ذخیره‌های همین پنل: قیمت کالا');
  await expect(bar).toContainText('گزارش کامل تغییرات همه مدیران نیست');
  await expect.poll(() => requests.length).toBeGreaterThan(previous);
  await expect(bar).toContainText('تغییرات ذخیره‌شده هنوز منتشر نشده‌اند');
  expect(requests.every(row => row.method === 'GET')).toBe(true);
});
