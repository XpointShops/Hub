import type { SessionData } from '@xpoint/catalog-client';

export type Availability = 'موجود' | 'ناموجود' | 'عدم نمایش';
export type Visibility = 'inherit' | 'visible' | 'hidden';
export interface Page<T> { items: T[]; total: number; offset: number; limit: number }
export interface Brand { id: string; name: string; is_enabled: boolean; updated_at: string; revision: string }
export interface Category extends Brand {
  parent_id: string | null; slug: string; level: number; sort_order: number;
  path: string[]; effective_enabled: boolean; thumbnail_media_id?: string | null;
}
export interface ProductSummary {
  id: string; sku: string; name: string; brand_id: string | null; brand_name: string | null;
  category_id: string | null; category_path: string[]; availability_status: Availability;
  visibility_override: Visibility; is_draft: boolean; archived_at: string | null;
  public_visible: boolean; current_price_rial: string | null; price_business_date: string | null;
  hq_quantity: number | null; updated_at: string; revision: string;
}
export interface Product extends ProductSummary { description: string | null; specifications: Record<string, unknown> }
export interface Price {
  id: string; amount_rial: string; source: string; source_amount: string | null;
  source_currency: string | null; business_date: string | null; valid_from: string; valid_to: string | null;
}
export interface InventoryEvent {
  id: string; action: string; actor_name: string | null; created_at: string;
  branch_id: string | null; before_quantity: number | null; after_quantity: number | null;
  before_status: Availability | null; after_status: Availability | null;
}
export const can = (session: SessionData, permission: string) => session.is_owner || session.permissions.includes(permission);
export const canReadProducts = (session: SessionData) => session.is_owner || session.permissions.some(value =>
  ['products.manage', 'media.manage', 'imports.add', 'imports.prices', 'imports.inventory', 'imports.categories'].includes(value));
export const digits = (value: string) => value.replace(/[۰-۹٠-٩]/g, char => {
  const code = char.charCodeAt(0); return String(code >= 1776 ? code - 1776 : code - 1632);
});
export function integerText(value: string): string {
  const text = digits(value).replace(/[\s,،٬]/g, '');
  if (!/^\d+$/.test(text) || text.length > 80) throw new Error('عدد صحیح و نامنفی وارد کنید.');
  return BigInt(text).toString();
}
export function moneyRial(amount: string, currency: string): string {
  if (!['rial', 'toman'].includes(currency)) throw new Error('واحد قیمت را صریح انتخاب کنید.');
  const value = BigInt(integerText(amount)) * (currency === 'toman' ? 10n : 1n);
  if (value > 9_000_000_000_000_000_000n) throw new Error('قیمت از محدوده مجاز خارج است.');
  return value.toString();
}
export function quantity(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = BigInt(integerText(value));
  if (parsed > 2_147_483_647n) throw new Error('تعداد موجودی از حداکثر مجاز بیشتر است.');
  return Number(parsed);
}
export function largePriceChange(current: string | null, incoming: string): boolean {
  if (current === null) return false;
  const previous = BigInt(current), next = BigInt(incoming), difference = next > previous ? next - previous : previous - next;
  return difference * 100n > (previous > 0n ? previous : 1n) * 50n;
}
export const formatMoney = (value: string | null) => value === null ? 'ثبت نشده' : new Intl.NumberFormat('fa-IR').format(BigInt(value));
export function categoryChain(categories: Category[], id: string): Category[] {
  if (!id) return [];
  const byId = new Map(categories.map(item => [item.id, item]));
  const chain: Category[] = [];
  let node = byId.get(id);
  if (!node) throw new Error('دسته انتخاب‌شده در فهرست فعلی نیست؛ دسته‌ها را بازخوانی کنید.');
  while (node) {
    if (chain.length >= 3 || chain.some(item => item.id === node!.id)) throw new Error('ساختار دسته‌ها معتبر نیست.');
    chain.unshift(node);
    if (node.parent_id && !byId.has(node.parent_id)) throw new Error('فهرست دسته‌ها ناقص است؛ بازخوانی کنید.');
    node = node.parent_id ? byId.get(node.parent_id) : undefined;
  }
  if (chain.some((item, index) => item.level !== index + 1)) throw new Error('سطح دسته با والد هماهنگ نیست.');
  return chain;
}
export function parentOptions(categories: Category[], targetId: string): Category[] {
  const descendants = new Set(categories.filter(item => categoryChain(categories, item.id).some(node => node.id === targetId)).map(item => item.id));
  const target = categories.find(item => item.id === targetId);
  const height = target ? Math.max(...categories.filter(item => descendants.has(item.id)).map(item => item.level - target.level)) : 0;
  return categories.filter(item => !descendants.has(item.id) && item.level + 1 + height <= 3);
}
export function changedFields(original: Record<string, unknown>, values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(original[key])));
}
export const visibilityLabels: Record<Visibility, string> = {
  inherit: 'طبق وضعیت موجودی', hidden: 'پنهان‌سازی دستی', visible: 'اجازه نمایش پس از تکمیل',
};
