import type { Page } from './catalog-model';

export interface MediaAsset {
  id: string; original_name: string; size_bytes: number; width: number; height: number;
  archived: boolean; revision: string; created_at: string; updated_at: string;
  content_type?: 'image/webp'; kind?: 'image';
}
export interface GalleryImage extends MediaAsset { role: 'primary' | 'gallery'; sort_order: number; alt_text: string | null }
export interface ProductGallery { product_id: string; revision: string; items: GalleryImage[]; other_media_count: number }
export interface ImageChoice { asset: MediaAsset; role: 'primary' | 'gallery'; alt_text: string }
export interface Tag { id: string; name: string; revision: string }
export interface ProductTags { product_id: string; revision: string; items: Tag[] }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const revision = /^[0-9a-f]{64}$/;
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('پاسخ سرور کامل نیست؛ اطلاعات را بازخوانی کنید.');
  return value as Record<string, unknown>;
};
const validId = (value: unknown) => typeof value === 'string' && uuid.test(value);
const validRevision = (value: unknown) => typeof value === 'string' && revision.test(value);
const integer = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

export function mediaAsset(value: unknown): MediaAsset {
  const data = record(value);
  if (!validId(data.id) || !validRevision(data.revision) || typeof data.original_name !== 'string' ||
      data.original_name.length > 255 || typeof data.archived !== 'boolean' || !integer(data.size_bytes, 8 * 1024 * 1024) || data.size_bytes === 0 ||
      !integer(data.width, 2400) || !data.width || !integer(data.height, 2400) || !data.height ||
      typeof data.created_at !== 'string' || !Number.isFinite(Date.parse(data.created_at)) ||
      typeof data.updated_at !== 'string' || !Number.isFinite(Date.parse(data.updated_at)) ||
      (data.content_type !== undefined && data.content_type !== 'image/webp') || (data.kind !== undefined && data.kind !== 'image')) {
    throw new Error('اطلاعات تصویر معتبر و کامل نیست؛ کتابخانه را بازخوانی کنید.');
  }
  return data as unknown as MediaAsset;
}
export function pageData<T>(value: unknown, parse: (value: unknown) => T): Page<T> {
  const data = record(value);
  if (!Array.isArray(data.items) || !integer(data.total) || !integer(data.offset) || !integer(data.limit, 100) || !data.limit ||
      data.items.length > data.limit || data.items.length > data.total) throw new Error('پاسخ فهرست معتبر نیست؛ دوباره بازخوانی کنید.');
  const items = data.items.map(parse);
  if (new Set(items.map(item => (item as { id: string }).id)).size !== items.length) throw new Error('فهرست تغییر کرده است؛ دوباره بازخوانی کنید.');
  return { items, total: data.total as number, offset: data.offset as number, limit: data.limit as number };
}
export const mediaPage = (value: unknown) => pageData(value, mediaAsset);
export function productGallery(value: unknown): ProductGallery {
  const data = record(value);
  if (!validId(data.product_id) || !validRevision(data.revision) || !Array.isArray(data.items) || data.items.length > 32 || !integer(data.other_media_count, 256)) {
    throw new Error('پاسخ گالری معتبر نیست؛ پرونده کالا را بازخوانی کنید.');
  }
  const items = data.items.map(value => {
    const row = record(value), asset = mediaAsset(row);
    if (!['primary', 'gallery'].includes(String(row.role)) || !integer(row.sort_order) ||
        (row.alt_text !== null && (typeof row.alt_text !== 'string' || row.alt_text.length > 500))) throw new Error('ترتیب یا توضیح تصویر معتبر نیست.');
    return { ...asset, role: row.role, sort_order: row.sort_order, alt_text: row.alt_text } as GalleryImage;
  });
  if (new Set(items.map(item => item.id)).size !== items.length || new Set(items.map(item => item.sort_order)).size !== items.length || items.filter(item => item.role === 'primary').length > 1) {
    throw new Error('گالری تکرار یا چند تصویر اصلی دارد؛ بازخوانی و بررسی لازم است.');
  }
  return { product_id: data.product_id as string, revision: data.revision as string, items: [...items].sort((a, b) => a.sort_order - b.sort_order), other_media_count: data.other_media_count as number };
}
export function tagData(value: unknown): Tag {
  const data = record(value);
  if (!validId(data.id) || !validRevision(data.revision) || typeof data.name !== 'string' || !data.name.trim() || data.name.length > 120) {
    throw new Error('اطلاعات برچسب معتبر نیست؛ برچسب‌ها را بازخوانی کنید.');
  }
  return data as unknown as Tag;
}
export const tagPage = (value: unknown) => pageData(value, tagData);
export function productTags(value: unknown): ProductTags {
  const data = record(value);
  if (!validId(data.product_id) || !validRevision(data.revision) || !Array.isArray(data.items) || data.items.length > 32) throw new Error('پاسخ برچسب‌های کالا کامل نیست؛ پرونده را بازخوانی کنید.');
  const items = data.items.map(tagData);
  if (new Set(items.map(item => item.id)).size !== items.length) throw new Error('برچسب تکراری از سرور دریافت شد؛ دوباره بازخوانی کنید.');
  return { product_id: data.product_id as string, revision: data.revision as string, items };
}
export function tagSelection(value: unknown, ids: string[]): ProductTags[] {
  if (!Array.isArray(value) || value.length !== ids.length) throw new Error('اطلاعات تمام کالاهای انتخاب‌شده دریافت نشد؛ دوباره انتخاب کنید.');
  const rows = value.map(productTags);
  if (rows.some((row, index) => row.product_id !== ids[index])) throw new Error('پاسخ انتخاب‌ها هماهنگ نیست؛ دوباره بازخوانی کنید.');
  return rows;
}
export function validateImageFile(file: Pick<File, 'name' | 'size' | 'type'> | null): void {
  if (!file) throw new Error('ابتدا فایل عکس را انتخاب کنید.');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('فقط عکس JPG، PNG یا WebP ثابت انتخاب کنید؛ نوع واقعی فایل هم روی سرور بررسی می‌شود.');
  if (!file.size || file.size > 10 * 1024 * 1024) throw new Error('عکس باید غیرخالی و حداکثر ۱۰ مگابایت باشد.');
}
export const imageChoices = (gallery: ProductGallery): ImageChoice[] => gallery.items.map(item => ({ asset: item, role: item.role, alt_text: item.alt_text ?? '' }));
export function galleryPayload(items: ImageChoice[]) {
  if (items.length > 32 || new Set(items.map(item => item.asset.id)).size !== items.length || items.filter(item => item.role === 'primary').length > 1) throw new Error('حداکثر ۳۲ عکس غیرتکراری و یک عکس اصلی انتخاب کنید.');
  return items.map(item => {
    if (item.asset.archived || item.alt_text.length > 500) throw new Error('تصویر آرشیوشده یا توضیح بیش از ۵۰۰ نویسه در گالری مجاز نیست.');
    return { media_id: item.asset.id, role: item.role, alt_text: item.alt_text.trim() || null };
  });
}
export function moveImage(items: ImageChoice[], index: number, shift: number): ImageChoice[] {
  const target = index + shift;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) return items;
  const next = [...items]; [next[index], next[target]] = [next[target], next[index]]; return next;
}
export const sameIds = (left: string[], right: string[]) => left.length === right.length && [...left].sort().every((id, index) => id === [...right].sort()[index]);
