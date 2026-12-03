import { permissionLabels } from './access-labels';
import { visibilityLabels } from './catalog-model';

function at(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((current, name) => current && typeof current === 'object'
    && !Array.isArray(current) ? (current as Record<string, unknown>)[name] : undefined, value);
}
function grants(value: unknown): unknown {
  if (at(value, 'is_owner') === true) return 'مدیرکل؛ همه دسترسی‌ها';
  const permissions = at(value, 'permissions');
  return Array.isArray(permissions) ? permissions.length ? permissions.map(item => permissionLabels[String(item)] ?? String(item)).join('، ') : 'بدون دسترسی عملیاتی' : undefined;
}
export function auditChanges(before: unknown, after: unknown) {
  const rows: { label: string; before: unknown; after: unknown }[] = [];
  const fields: [string, string][] = [
    ['username', 'نام کاربری'], ['display_name', 'نام مدیر'], ['is_active', 'حساب فعال'],
    ['product.sku', 'کد کالا'], ['product.name', 'نام محصول'], ['product.description', 'توضیح کالا'],
    ['product.visibility_override', 'قاعده نمایش'], ['product.archived_at', 'آرشیو کالا'],
    ['name', 'نام برند یا دسته'], ['is_enabled', 'فعال‌بودن برند یا دسته'], ['level', 'سطح دسته'],
    ['product.availability_status', 'وضعیت موجودی'], ['product.is_draft', 'پیش‌نویس'],
    ['price.amount_rial', 'قیمت به ریال'], ['inventory.quantity', 'تعداد موجودی ستاد/شعبه'],
    ['add', 'محصول تازه'], ['update', 'ردیف تغییرکرده'], ['error', 'ردیف خطادار'],
  ];
  for (const [path, label] of fields) {
    const explain = (value: unknown) => {
      if (path === 'product.visibility_override' && typeof value === 'string') return visibilityLabels[value as keyof typeof visibilityLabels] ?? value;
      if (path === 'product.archived_at' && value !== undefined) return value ? 'آرشیوشده' : 'غیرآرشیو';
      return value;
    };
    const oldValue = explain(at(before, path)), newValue = explain(at(after, path));
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) rows.push({ label, before: oldValue, after: newValue });
  }
  const oldGrants = grants(before), newGrants = grants(after);
  if (JSON.stringify(oldGrants) !== JSON.stringify(newGrants)) rows.push({ label: 'دسترسی‌ها', before: oldGrants, after: newGrants });
  return rows;
}
