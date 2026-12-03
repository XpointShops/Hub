import type { MediaAsset } from './content-model';
import { pageData } from './content-model';

export type VideoAsset = Omit<MediaAsset, 'kind' | 'content_type'> & {
  kind: 'video'; content_type: 'video/mp4'; duration_ms: number; has_audio: boolean;
};
export interface ProductVideo {
  product_id: string; revision: string; item: VideoAsset | null;
  alt_text: string | null; unmanaged_video_count: number;
}
const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha = /^[a-f0-9]{64}$/;
const integer = (value: unknown, maximum: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maximum;
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('پاسخ ویدئو کامل نیست؛ بازخوانی کنید.');
  return value as Record<string, unknown>;
};
export function videoAsset(value: unknown): VideoAsset {
  const data = record(value);
  if (typeof data.id !== 'string' || !id.test(data.id) || typeof data.revision !== 'string' || !sha.test(data.revision) ||
      data.kind !== 'video' || data.content_type !== 'video/mp4' || typeof data.original_name !== 'string' || data.original_name.length > 255 ||
      !integer(data.size_bytes, 64 * 1024 * 1024) || !integer(data.width, 1280) || !integer(data.height, 1280) ||
      Math.min(data.width, data.height) > 720 || data.width % 2 || data.height % 2 || !integer(data.duration_ms, 300000) ||
      typeof data.has_audio !== 'boolean' || typeof data.archived !== 'boolean' ||
      typeof data.created_at !== 'string' || !Number.isFinite(Date.parse(data.created_at)) ||
      typeof data.updated_at !== 'string' || !Number.isFinite(Date.parse(data.updated_at))) {
    throw new Error('اطلاعات ویدئو معتبر نیست؛ کتابخانه را بازخوانی کنید.');
  }
  return data as unknown as VideoAsset;
}
export const videoPage = (value: unknown) => pageData(value, videoAsset);
export function productVideo(value: unknown): ProductVideo {
  const data = record(value);
  if (typeof data.product_id !== 'string' || !id.test(data.product_id) || typeof data.revision !== 'string' || !sha.test(data.revision) ||
      !Number.isInteger(data.unmanaged_video_count) || Number(data.unmanaged_video_count) < 0 || Number(data.unmanaged_video_count) > 256 ||
      (data.alt_text !== null && (typeof data.alt_text !== 'string' || data.alt_text.length > 500))) throw new Error('پاسخ ویدئوی کالا معتبر نیست؛ پرونده را بازخوانی کنید.');
  return { product_id: data.product_id, revision: data.revision, item: data.item === null ? null : videoAsset(data.item), alt_text: data.alt_text as string | null, unmanaged_video_count: data.unmanaged_video_count as number };
}
export function validateVideoFile(file: Pick<File, 'name' | 'size' | 'type'> | null) {
  if (!file) throw new Error('ابتدا ویدئو را انتخاب کنید.');
  if (!['video/mp4', 'video/webm'].includes(file.type)) throw new Error('فقط MP4 یا WebM انتخاب کنید؛ نوع واقعی فایل روی سرور هم بررسی می‌شود.');
  if (!file.size || file.size > 64 * 1024 * 1024) throw new Error('حداکثر حجم ویدئو ۶۴ مگابایت است.');
}
