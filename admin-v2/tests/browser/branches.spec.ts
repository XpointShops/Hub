/** Synthetic HTTP fixtures, real Chrome; not a production account or PostgreSQL claim. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const branch = { id: 'branch-001', name: 'شعبه آزمایشی تهران', category: 'xpoint', status: 'فعال', province: 'تهران', city: 'تهران', address: 'نشانی ساختگی آزمون', phone: '02112345678', phones: ['02112345678'], hours: '', latitude: 35.7, longitude: 51.4 };
async function setup(page: Page, role = 'owner') {
  const writes: { method: string; path: string; body: Record<string, unknown> }[] = [];
  let directory = { document: { updatedAt: '2026-11-30', nextBranchNumber: 2, branches: [branch] }, revision: 'a'.repeat(64), published_revision: null as string | null, has_unpublished_changes: true };
  await page.route('**/api/v1/**', route => {
    const req = route.request(), path = new URL(req.url()).pathname.replace('/api/v1', '');
    if (req.method() !== 'GET') writes.push({ method: req.method(), path, body: req.postDataJSON() });
    if (path === '/auth/me') return route.fulfill({ json: { user_id: '30000000-0000-0000-0000-000000000001', username: 'synthetic', display_name: 'مدیر آزمایشی', is_owner: role === 'owner', permissions: role === 'editor' ? ['branches.manage'] : role === 'supply' ? ['imports.prices'] : [], csrf_token: 'b'.repeat(64) } });
    if (path === '/admin/snapshots/current') return route.fulfill({ json: null });
    if (path === '/admin/branches/publish') { directory = { ...directory, revision: 'c'.repeat(64), published_revision: 'd'.repeat(64), has_unpublished_changes: false }; return route.fulfill({ json: directory }); }
    if (path === '/admin/branches') {
      if (req.method() === 'PUT') directory = { ...directory, document: req.postDataJSON().document, revision: 'e'.repeat(64), has_unpublished_changes: true };
      return route.fulfill({ json: directory });
    }
    return route.fulfill({ json: { items: [], total: 0 } });
  });
  return writes;
}

for (const width of [375, 768, 1440]) test(`branch dashboard accessible, RTL and no overflow at ${width}`, async ({ page }) => {
  const writes = await setup(page);
  await page.setViewportSize({ width, height: 1000 });
  await page.goto('/#/branches');
  await expect(page.getByRole('heading', { name: 'شعب و محل خرید', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: branch.name, exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(result.violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) }))).toEqual([]);
  expect(writes).toHaveLength(0);
  await page.screenshot({ path: `../.artifacts/branches-integration/dashboard-${width}.png`, fullPage: true });
});

test('editor saves through catalog client and cannot publish, owner explicitly confirms publication', async ({ page }) => {
  const writes = await setup(page, 'editor');
  await page.goto('/#/branches');
  await page.getByRole('button', { name: `ویرایش ${branch.name}`, exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  const editorAccessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(editorAccessibility.violations.map(v => v.id)).toEqual([]);
  await page.getByLabel('نام شعبه', { exact: true }).fill('نام اصلاح‌شده آزمون');
  await page.getByRole('button', { name: 'ثبت در پیش‌نویس', exact: true }).click();
  expect(writes).toHaveLength(0);
  await page.getByRole('button', { name: 'ذخیرهٔ پیش‌نویس شعب', exact: true }).click();
  await expect(page.getByText('پیش‌نویس شعب ذخیره شد؛ فهرست عمومی هنوز تغییر نکرده است.')).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0].method).toBe('PUT');
  expect(writes[0].body.expected_revision).toBe('a'.repeat(64));
  await expect(page.getByRole('button', { name: 'انتشار فهرست تأییدشدهٔ شعب', exact: true })).toHaveCount(0);
  await setup(page);
  await page.reload();
  const publish = page.getByRole('button', { name: 'انتشار فهرست تأییدشدهٔ شعب', exact: true });
  await expect(publish).toBeDisabled();
  await page.getByRole('checkbox', { name: /فهرست ذخیره‌شده را بررسی/ }).check();
  await publish.click();
  await expect(page.getByText('فهرست تأییدشدهٔ شعب منتشر شد.')).toBeVisible();
});

test('supply user sees no branch management and direct navigation fails closed', async ({ page }) => {
  await setup(page, 'supply');
  await page.goto('/#/branches');
  await expect(page.getByText('دسترسی مدیریت شعب فعال نیست.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'افزودن شعبه', exact: true })).toHaveCount(0);
});
