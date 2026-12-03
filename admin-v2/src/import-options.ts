import type { ImportMode, InventoryPolicy, Mapping, PreviewOptions } from './types';

export const modes: { id: ImportMode; title: string; description: string }[] = [
  { id: 'add', title: 'محصول جدید', description: 'افزودن کالا به‌صورت پیش‌نویس مخفی' },
  { id: 'prices', title: 'قیمت روز', description: 'فقط قیمت؛ بدون تغییر موجودی و نمایش' },
  { id: 'inventory', title: 'موجودی', description: 'تعداد یا وضعیت موجودی کالاها' },
  { id: 'combined', title: 'قیمت و موجودی', description: 'تغییر هم‌زمان با انتخاب صریح شما' },
  { id: 'categories', title: 'دسته‌بندی', description: 'گروه، دسته و زیرمجموعه‌های موجود' },
];
export const fieldLabels: Record<string, string> = {
  sku: 'کد کالا', name: 'نام محصول', brand: 'برند', description: 'توضیحات',
  group: 'گروه اصلی', category: 'دسته‌بندی', subcategory: 'زیرمجموعه',
  price: 'قیمت', quantity: 'تعداد موجودی', availability: 'وضعیت موجودی',
  price_rial: 'قیمت به ریال', category_path: 'مسیر دسته‌بندی', is_draft: 'پیش‌نویس',
};
export const fields: Record<ImportMode, string[]> = {
  add: ['sku', 'name', 'brand', 'group', 'category', 'subcategory', 'description'],
  prices: ['sku', 'price'], inventory: ['sku', 'quantity', 'availability'],
  combined: ['sku', 'price', 'quantity', 'availability'],
  categories: ['sku', 'group', 'category', 'subcategory'],
};
export const actionLabels: Record<string, string> = {
  add: 'افزودن', update: 'تغییر', unchanged: 'بدون تغییر', skipped: 'ردشده', error: 'خطا',
};
export const statusLabels: Record<string, string> = {
  previewed: 'در انتظار تأیید', applied: 'اعمال‌شده', rolled_back: 'برگشت داده‌شده',
  uploaded: 'دریافت‌شده', applying: 'در حال اعمال', failed: 'ناموفق',
};
const aliases: Record<string, string[]> = {
  sku: ['sku', 'کد', 'کد کالا', 'کد محصول'], name: ['name', 'نام', 'نام محصول', 'نام کالا'],
  brand: ['brand', 'برند'], description: ['description', 'توضیحات'],
  price: ['price', 'قیمت', 'قیمت نقد', 'قیمت نقدی'], quantity: ['quantity', 'تعداد', 'موجودی کل'],
  availability: ['availability', 'وضعیت', 'وضعیت موجودی'],
  group: ['group', 'گروه اصلی'], category: ['category', 'دسته بندی', 'دسته‌بندی'],
  subcategory: ['subcategory', 'زیر مجموعه', 'زیرمجموعه'],
};
export function suggestMapping(mode: ImportMode, headers: string[]): Mapping {
  const used = new Set<string>();
  return Object.fromEntries(fields[mode].flatMap(field => {
    const matched = headers.find(header => !used.has(header) && aliases[field]?.includes(header));
    if (!matched) return [];
    used.add(matched);
    return [[field, matched]];
  }));
}
export function requiredFields(mode: ImportMode): string[] {
  return ['sku', ...(mode === 'add' ? ['name'] : []),
    ...(['prices', 'combined'].includes(mode) ? ['price'] : []),
    ...(mode === 'categories' ? ['group'] : [])];
}
export function tehranToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (name: string) => parts.find(item => item.type === name)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export interface OptionForm {
  mode: ImportMode; mapping: Mapping; currency: string; priceDate: string;
  policy: '' | InventoryPolicy; scope: string; scopeConfirmed: boolean;
  sheetName: string | null;
}
export function buildOptions(form: OptionForm): PreviewOptions {
  const mapping = Object.fromEntries(Object.entries(form.mapping)
    .filter(([field, header]) => fields[form.mode].includes(field) && header));
  if (requiredFields(form.mode).some(field => !mapping[field])) {
    throw new Error('ستون‌های الزامی را انتخاب کنید.');
  }
  if (new Set(Object.values(mapping)).size !== Object.values(mapping).length) {
    throw new Error('هر ستون فایل فقط برای یک فیلد قابل انتخاب است.');
  }
  const result: PreviewOptions = { mode: form.mode, mapping };
  if (form.sheetName) result.sheet_name = form.sheetName;
  if (['prices', 'combined'].includes(form.mode)) {
    if (!['rial', 'toman'].includes(form.currency)) throw new Error('واحد قیمت فایل را انتخاب کنید.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.priceDate)) throw new Error('تاریخ قیمت را مشخص کنید.');
    result.currency = form.currency as 'rial' | 'toman';
    result.price_date = form.priceDate;
  }
  if (form.mode === 'inventory' && !form.policy) throw new Error('روش تغییر موجودی را انتخاب کنید.');
  if (['inventory', 'combined'].includes(form.mode) && form.policy) {
    result.inventory_policy = form.policy;
    if (form.policy !== 'mark_available' && !mapping.quantity && !mapping.availability) {
      throw new Error('ستون تعداد یا وضعیت موجودی را انتخاب کنید.');
    }
    if (form.policy === 'complete_snapshot') {
      const scope = [...new Set(form.scope.split(/\r?\n/).map(sku => sku.trim()).filter(Boolean))];
      if (!scope.length || scope.length > 20_000 || !form.scopeConfirmed) {
        throw new Error('فهرست دقیق کدهای محدوده و تأیید کامل‌بودن فایل لازم است.');
      }
      result.snapshot_scope_skus = scope;
      result.snapshot_confirmed = true;
    }
  }
  return result;
}
