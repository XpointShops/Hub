import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
const id = '30000000-0000-0000-0000-000000000080';
async function fixture(page: Page, allowed = true) {
  const writes: any[] = [], reads: string[] = [];
  let row: any = { id, product_id: '30000000-0000-0000-0000-000000000001', product_sku: '0001', product_name: 'کالای ساختگی', phone: '09999999999', note: null, status: 'new', created_at: '2026-11-30T10:00:00Z', updated_at: '2026-11-30T10:00:00Z', consent_at: '2026-11-30T10:00:00Z', expires_at: '2027-02-28T10:00:00Z', revision: 'a'.repeat(64) };
  await page.route('**/api/v1/**', route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname.replace('/api/v1', '');
    const send = (json: unknown, status = 200) => route.fulfill({ json, status });
    if (path === '/auth/me') return send({ user_id: id, username: 'synthetic', display_name: 'بازاریابی آزمون', is_owner: false, permissions: [allowed ? 'inquiries.manage' : 'reports.view'], csrf_token: 'e'.repeat(64) });
    if (path.startsWith('/admin/contact-requests')) {
      if (req.method() === 'GET') { reads.push(path); const filtered = !url.searchParams.get('status') || row.status === url.searchParams.get('status'); return send({ items: filtered ? [row] : [], total: filtered ? 1 : 0, offset: 0, limit: 25 }); }
      const body = req.postDataJSON(); writes.push({ path, body }); expect(req.headers()['x-csrf-token']).toBe('e'.repeat(64));
      row = { ...row, ...(path.endsWith('/erase') ? { phone: null, note: null, status: 'erased' } : { status: body.status, note: body.note }), revision: writes.length === 1 ? 'b'.repeat(64) : 'c'.repeat(64) };
      return send(row);
    }
    return send({ items: [], total: 0, offset: 0, limit: 25 });
  });
  return { writes, reads };
}
test('dedicated marketing inbox records followup and explicit erasure without publication', async ({ page }) => {
  const state = await fixture(page); await page.setViewportSize({ width: 375, height: 1000 }); await page.goto('/#/inquiries');
  await expect(page.getByRole('heading', { name: 'درخواست‌های تماس', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /کالای ساختگی/ }).click();
  await expect(page.getByRole('link', { name: /تماس با مشتری/ })).toHaveAttribute('href', 'tel:09999999999');
  await page.getByLabel('نتیجه پیگیری', { exact: true }).selectOption('following'); await page.getByLabel('یادداشت پیگیری', { exact: true }).fill('پاسخ‌گویی انجام شود');
  await page.getByRole('button', { name: 'ذخیره پیگیری', exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1); await expect(page.getByLabel('نتیجه پیگیری', { exact: true })).toHaveValue('following');
  expect(state.writes[0].body).toMatchObject({ status: 'following', expected_revision: 'a'.repeat(64), confirmed: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  page.once('dialog', dialog => dialog.accept()); await page.getByRole('button', { name: 'پاک‌کردن شماره و یادداشت', exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(2); await expect(page.getByRole('link', { name: /تماس با مشتری/ })).toHaveCount(0);
  expect(state.writes.every(row => !row.path.includes('activate'))).toBe(true);
});
test('a report-only manager cannot see the phone inbox or make its read requests', async ({ page }) => {
  const state = await fixture(page, false); await page.goto('/#/inquiries');
  await expect(page.getByText('دسترسی پیگیری درخواست‌های تماس فعال نیست.', { exact: true })).toBeVisible();
  expect(state.reads).toEqual([]); expect(state.writes).toEqual([]);
});
