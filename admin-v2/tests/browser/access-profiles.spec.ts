/** HTTP fixtures only: no actual users, production data or publication. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const profiles = [
  { id: 'supply', label: 'تأمین کالا', description: 'به‌روزرسانی بدون انتشار', permissions: ['imports.add', 'imports.prices', 'imports.inventory', 'imports.categories', 'products.manage', 'media.manage'] },
  { id: 'marketing', label: 'مدیر بازاریابی', description: 'بررسی، تأیید و انتشار بدون تغییر قیمت و موجودی', permissions: ['catalog.publish', 'reports.view', 'audit.view', 'campaigns.manage', 'media.manage'] },
];
const userId = '30000000-0000-0000-0000-000000000001';
async function fixture(page: Page, role: 'owner' | 'supply' | 'marketing' = 'owner', malformed = false) {
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  const permissions = role === 'owner' ? [] : profiles.find(item => item.id === role)!.permissions;
  let account = { id: userId, username: 'synthetic.staff', display_name: 'کارمند آزمایشی', is_active: true,
    is_owner: false, permissions: ['imports.prices', 'imports.inventory'], last_login_at: null, updated_at: '2026-11-17T10:00:00Z', revision: 'd'.repeat(64) };
  await page.route('**/api/v1/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/v1', '');
    const send = (json: unknown, status = 200) => route.fulfill({ json, status });
    if (request.method() !== 'GET') writes.push({ path, body: request.postDataJSON() });
    if (path === '/auth/me') return send({ user_id: userId, username: 'synthetic', display_name: 'مدیر آزمایشی',
      is_owner: role === 'owner', permissions, csrf_token: 'e'.repeat(64) });
    if (path === '/admin/access-profiles') return send(malformed ? [{ ...profiles[0], permissions: ['catalog.publish'] }, profiles[1]] : profiles);
    if (path === '/admin/users') return send({ items: [account], total: 1 });
    if (path === `/admin/users/${userId}` && request.method() === 'PATCH') {
      account = { ...account, ...request.postDataJSON(), revision: 'f'.repeat(64) };
      return send(account);
    }
    if (path === '/admin/snapshots/current' || path === '/admin/snapshots/previous') return send(null);
    if (path === '/admin/snapshots') return send({ items: [], total: 0, offset: 0, limit: 25 });
    if (path === '/admin/products' || path === '/admin/imports' || path === '/admin/audit') return send({ items: [], total: 0, offset: 0, limit: 25 });
    return send({ items: [], total: 0 });
  });
  return writes;
}

for (const width of [390, 1440]) test(`owner assigns supply then marketing explicitly at ${width}px`, async ({ page }) => {
  const writes = await fixture(page);
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/#/users');
  await page.getByRole('button', { name: /کارمند آزمایشی/ }).click();
  await expect(page.getByRole('heading', { name: 'ویرایش کارمند آزمایشی' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'به‌روزرسانی قیمت', exact: true })).toBeChecked();
  await page.getByRole('radio', { name: /تأمین کالا/ }).check();
  await expect(page.getByRole('checkbox', { name: /بررسی، تأیید و انتشار کاتالوگ/ })).not.toBeChecked();
  await page.getByRole('radio', { name: /مدیر بازاریابی/ }).check();
  await expect(page.getByRole('checkbox', { name: /بررسی، تأیید و انتشار کاتالوگ/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'به‌روزرسانی قیمت', exact: true })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'به‌روزرسانی موجودی', exact: true })).not.toBeChecked();
  expect(writes).toEqual([]); // Selecting a preset alone must never mutate an account.
  await page.getByRole('button', { name: 'ذخیره دسترسی و مشخصات', exact: true }).click();
  await expect(page.getByText('حساب ذخیره شد.', { exact: false })).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0].body.permissions).toEqual(profiles[1].permissions);
  expect(writes[0].body.expected_revision).toBe('d'.repeat(64));
  expect(writes[0].body).not.toHaveProperty('is_owner');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('supply cannot open publication or account management through a direct route', async ({ page }) => {
  const writes = await fixture(page, 'supply');
  await page.goto('/#/publication');
  await expect(page.getByText('دسترسی انتشار کاتالوگ فعال نیست.', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'تأیید و انتشار', exact: true })).toHaveCount(0);
  await page.goto('/#/users');
  await expect(page.getByText('این بخش فقط در اختیار مدیرکل است.', { exact: true })).toBeVisible();
  expect(writes).toEqual([]);
});

test('marketing reaches publication directly but cannot manage accounts or price imports', async ({ page }) => {
  const writes = await fixture(page, 'marketing');
  await page.goto('/#/publication');
  await expect(page.getByRole('link', { name: 'تأیید و انتشار', exact: true })).toBeVisible();
  await expect(page.getByText('مرحله بازاریابی:', { exact: false })).toBeVisible();
  await expect(page.getByRole('link', { name: 'ورود و به‌روزرسانی فایل', exact: true })).toHaveCount(0);
  await page.goto('/#/users');
  await expect(page.getByText('این بخش فقط در اختیار مدیرکل است.', { exact: true })).toBeVisible();
  expect(writes).toEqual([]);
});

test('malformed presets cannot silently change stored grants', async ({ page }) => {
  const writes = await fixture(page, 'owner', true);
  await page.goto('/#/users');
  await page.getByRole('button', { name: /کارمند آزمایشی/ }).click();
  await expect(page.getByText('تأمین کالا نباید مجوز انتشار داشته باشد.', { exact: false })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'به‌روزرسانی قیمت', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /بررسی، تأیید و انتشار کاتالوگ/ })).not.toBeChecked();
  expect(writes).toEqual([]);
});
