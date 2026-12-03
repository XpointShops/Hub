export const VIDEO_MAX_SIZE = 64 * 1024 * 1024, VIDEO_CHUNK_SIZE = 4 * 1024 * 1024;
export function resumableEnabled(value: unknown): boolean {
  if (!value || typeof value !== 'object') throw new Error('تنظیمات بارگذاری معتبر نیست.');
  const data = value as Record<string, unknown>;
  if (typeof data.enabled !== 'boolean' || data.max_size !== VIDEO_MAX_SIZE || data.chunk_size !== VIDEO_CHUNK_SIZE) throw new Error('نسخه تنظیمات بارگذاری هماهنگ نیست.');
  return data.enabled;
}
export function videoManagementOnHold(value: unknown): boolean {
  resumableEnabled(value);
  const data = value as Record<string, unknown>;
  if (data.on_hold !== undefined && typeof data.on_hold !== 'boolean') throw new Error('وضعیت ویدئو معتبر نیست.');
  if (data.on_hold === true && data.enabled !== false) throw new Error('وضعیت ویدئو ناسازگار است.');
  return data.on_hold === true;
}
export function uploadEndpoint(apiBase: string, origin: string) {
  const root = new URL(apiBase.replace(/\/+$/, '') + '/', origin);
  if (root.origin !== origin || root.username || root.password || root.search || root.hash) throw new Error('بارگذاری ادامه‌پذیر فقط از مبدأ همین پنل مجاز است.');
  return new URL('admin/video-uploads', root).href;
}
export function ownedUploadPath(url: string, endpoint: string) {
  const parsed = new URL(url, endpoint), base = new URL(endpoint);
  if (parsed.origin !== base.origin || parsed.search || parsed.hash || !parsed.pathname.startsWith(base.pathname + '/')) throw new Error('نشانی بارگذاری مجاز نیست.');
  const id = parsed.pathname.slice(base.pathname.length + 1);
  if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('شناسه بارگذاری مجاز نیست.');
  return `/admin/video-uploads/${id}`;
}
