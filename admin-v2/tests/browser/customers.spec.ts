import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
const id = '30000000-0000-0000-0000-000000000080';
for (const [width, scheme] of [[375, 'dark'], [1440, 'light']] as const) test(`persistent customer registry and explicit Excel export at ${width}`, async ({ page }) => {
  let erased = false; const writes: { path: string; body: any; csrf?: string }[] = [];
  await page.route('**/api/v1/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path.endsWith('/auth/me')) return route.fulfill({ json: { user_id: id, username: 'synthetic', display_name: 'بازاریابی آزمون', is_owner: false, permissions: ['inquiries.manage'], csrf_token: 'e'.repeat(64) } });
    if (request.method() === 'POST') {
      writes.push({ path, body: request.postDataJSON(), csrf: request.headers()['x-csrf-token'] });
      if (path.endsWith('/export.xlsx')) return route.fulfill({ body: 'synthetic workbook download', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      if (path.endsWith('/erase')) { erased = true; return route.fulfill({ status: 204 }); }
    }
    if (path.endsWith('/admin/customers')) return route.fulfill({ json: { items: erased ? [] : [{ id, phone: '09999999999', full_name: 'مشتری ساختگی', request_count: 2, first_requested_at: '2026-11-30T10:00:00Z', last_requested_at: '2026-11-30T11:00:00Z', consent_at: '2026-11-30T10:00:00Z', revision: 'a'.repeat(64) }], total: erased ? 0 : 1, offset: 0, limit: 25 } });
    return route.fulfill({ json: { items: [], total: 0 } });
  });
  await page.emulateMedia({ colorScheme: scheme }); await page.setViewportSize({ width, height: 1000 }); await page.goto('/#/customers');
  await expect(page.getByRole('heading', { name: 'مشتریان', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'مشتری ساختگی', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'تماس با مشتری 09999999999' })).toHaveAttribute('href', 'tel:09999999999');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('main').include('.publication-status').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  await page.screenshot({ path: `../.artifacts/purchase-journey-browser/customers-${width}-${scheme}.png` });
  page.once('dialog', dialog => dialog.dismiss()); await page.getByRole('button', { name: 'دریافت Excel مشتریان', exact: true }).click(); expect(writes).toEqual([]);
  page.once('dialog', dialog => dialog.accept()); const received = page.waitForEvent('download'); await page.getByRole('button', { name: 'دریافت Excel مشتریان', exact: true }).click();
  expect((await received).suggestedFilename()).toBe('xpoint-customers.xlsx');
  expect(writes[0]).toEqual({ path: '/api/v1/admin/customers/export.xlsx', body: { confirmed: true }, csrf: 'e'.repeat(64) });
  page.once('dialog', dialog => dialog.accept()); await page.getByRole('button', { name: 'پاک‌کردن اطلاعات مشتری', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'مشتری ساختگی', exact: true })).toHaveCount(0);
  expect(writes[1].body).toEqual({ confirmed: true, expected_revision: 'a'.repeat(64) });
  expect(await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).not.toContain('09999999999');
});

test('report-only manager cannot read or export the customer registry', async ({ page }) => {
  const privateReads: string[] = [];
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/customers')) privateReads.push(path);
    return route.fulfill({ json: path.endsWith('/auth/me') ? { user_id: id, username: 'synthetic', display_name: 'گزارش آزمون', is_owner: false, permissions: ['reports.view'], csrf_token: 'e'.repeat(64) } : { items: [], total: 0 } });
  });
  await page.goto('/#/customers'); await expect(page.getByText('دسترسی شماره‌های مشتریان فعال نیست.', { exact: true })).toBeVisible();
  expect(privateReads).toEqual([]); await expect(page.getByRole('link', { name: 'مشتریان', exact: true })).toHaveCount(0);
});
