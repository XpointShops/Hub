import { expect, it } from 'vitest';
import { auditChanges } from './audit-changes';

it('shows meaningful Persian fields without internal identifiers, source rows or password hashes', () => {
  const rows = auditChanges({ username: 'staff', permissions: ['imports.prices'], password_hash: 'private' },
    { username: 'staff', permissions: ['imports.inventory'], password_hash: 'another-private' });
  expect(rows).toEqual([{ label: 'دسترسی‌ها', before: 'به‌روزرسانی قیمت', after: 'به‌روزرسانی موجودی' }]);
});
it('never calls the owner powerless just because its stored grant list is empty', () => {
  expect(auditChanges(null, { is_owner: true, permissions: [] })).toContainEqual({
    label: 'دسترسی‌ها', before: undefined, after: 'مدیرکل؛ همه دسترسی‌ها',
  });
});
it('translates catalog visibility/archive and reference changes without exposing parent UUIDs', () => {
  const rows = auditChanges({ name: 'قبلی', level: 2, parent_id: 'private-uuid', product: { visibility_override: 'hidden', archived_at: null } },
    { name: 'جدید', level: 1, parent_id: 'another-private', product: { visibility_override: 'inherit', archived_at: '2026-11-03T00:00:00Z' } });
  expect(rows).toContainEqual({ label: 'قاعده نمایش', before: 'پنهان‌سازی دستی', after: 'طبق وضعیت موجودی' });
  expect(rows).toContainEqual({ label: 'آرشیو کالا', before: 'غیرآرشیو', after: 'آرشیوشده' });
  expect(JSON.stringify(rows)).not.toContain('private');
});
