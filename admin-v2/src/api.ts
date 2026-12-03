import { ApiError, createBrowserAdminClient } from '@xpoint/catalog-client';

const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || '/api/v1';
export const client = createBrowserAdminClient({
  apiBaseUrl,
  origin: window.location.origin, allowInsecureLocalhost: import.meta.env.DEV && local,
  timeoutMs: 60_000,
});
/** Native video playback uses the same injected API origin, never a Drive or supplied URL. */
export function videoContentUrl(id: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('شناسه ویدئو معتبر نیست.');
  const root = new URL(apiBaseUrl.replace(/\/+$/, '') + '/', window.location.origin);
  return new URL(`admin/videos/${encodeURIComponent(id)}/content`, root).href;
}
export function snapshotVideoUrl(version: string, id: string, variant: 'main.mp4' | 'poster.webp'): string {
  if (!/^v1-[a-f0-9]{64}$/.test(version) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) {
    throw new Error('شناسه ویدئوی پیش‌نمایش معتبر نیست.');
  }
  const root = new URL(apiBaseUrl.replace(/\/+$/, '') + '/', window.location.origin);
  return new URL(`admin/snapshots/${version}/media/${id}/${variant}`, root).href;
}
function expired(error: unknown): never {
  if (error instanceof ApiError && error.status === 401) {
    window.dispatchEvent(new Event('xpoint:expired'));
  }
  throw error;
}
export async function request<T>(path: string, options: Parameters<typeof client.request>[1] = {}): Promise<T> {
  try {
    const result = await client.request<T>(path, options);
    if (options.method && !['GET', 'HEAD', 'OPTIONS'].includes(options.method.toUpperCase()) && /^\/admin\/(products|brands|categories|tags|media|videos|campaigns|imports|snapshots)(\/|$)/.test(path) && !/\/(inspect|preview|prepare|selection)$/.test(path) && !path.includes('/templates')) {
      const area = path.startsWith('/admin/snapshots/') ? 'انتشار' : path.includes('/price') ? 'قیمت کالا' : path.includes('/inventory') ? 'موجودی کالا' :
        path.startsWith('/admin/campaigns') ? 'بنر و جشنواره' : path.startsWith('/admin/products') ? 'اطلاعات کالا' : path.startsWith('/admin/imports') ? 'ورود فایل' : 'اطلاعات کاتالوگ';
      window.dispatchEvent(new CustomEvent('xpoint:saved', { detail: { area } }));
    }
    return result;
  }
  catch (error) { return expired(error); }
}
export async function requestBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  try {
    const blob = await client.request(path, { responseType: 'blob', signal });
    if (!(blob instanceof Blob)) throw new Error('فایل قابل دریافت نیست.');
    return blob;
  } catch (error) { return expired(error); }
}
export async function download(path: string, filename: string, options: { method?: 'POST'; json?: unknown } = {}): Promise<void> {
  try {
    const blob = await client.request(path, { ...options, responseType: 'blob' });
    if (!blob) throw new Error('فایل قابل دریافت نیست.');
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename.replace(/[\\/]/g, '-');
    document.body.append(anchor);
    anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { expired(error); }
}
export function message(error: unknown): string {
  return error instanceof Error ? error.message : 'عملیات انجام نشد؛ دوباره بررسی کنید.';
}
