import { useEffect, useRef, useState } from 'react';
import Uppy from '@uppy/core';
import Dashboard from '@uppy/dashboard';
import Tus from '@uppy/tus';
import fa from '@uppy/locales/lib/fa_IR';
import '@uppy/core/css/style.min.css';
import '@uppy/dashboard/css/style.min.css';
import { client, message, request } from './api';
import { videoAsset } from './video-model';
import type { VideoAsset } from './video-model';
import type { useCatalogWrite } from './catalog-hooks';
import { useUnsavedChanges } from './form-safety';
import { ownedUploadPath, uploadEndpoint, VIDEO_CHUNK_SIZE, VIDEO_MAX_SIZE } from './resumable-model';
import { Notice } from './ui';

export default function ResumableVideoUpload({ mutation, onUploaded }: { mutation: ReturnType<typeof useCatalogWrite>; onUploaded: (asset: VideoAsset) => void }) {
  const target = useRef<HTMLDivElement>(null), uppy = useRef<Uppy | null>(null);
  const current = useRef({ mutation, onUploaded }); current.current = { mutation, onUploaded };
  const [pending, setPending] = useState(false), [working, setWorking] = useState(false), [error, setError] = useState(''), [finishedUrl, setFinishedUrl] = useState('');
  const [previous, setPrevious] = useState<{ id: string; name: string; size: number; offset: number }[] | null>(null);
  useUnsavedChanges(pending, working || mutation.busy);
  const endpoint = uploadEndpoint(import.meta.env.VITE_API_BASE_URL || '/api/v1', window.location.origin);
  async function finalize(url: string) {
    setError(''); setWorking(true); setFinishedUrl(url);
    try {
      const path = ownedUploadPath(url, endpoint);
      const result = await current.current.mutation.run(async () => videoAsset(await request(`${path}/finalize`, { method: 'POST', timeoutMs: 225000 })));
      if (result) { setPending(false); setFinishedUrl(''); current.current.onUploaded(result); }
    } catch (reason) { setError(message(reason)); } finally { setWorking(false); }
  }
  useEffect(() => {
    let canceled = false;
    client.me().then(session => {
      if (canceled || !target.current) return;
      const instance = new Uppy({ autoProceed: false, locale: fa, restrictions: { maxNumberOfFiles: 1, maxFileSize: VIDEO_MAX_SIZE, allowedFileTypes: ['video/mp4', 'video/webm'] } });
      instance.use(Dashboard, { target: target.current, inline: true, height: 330, width: '100%', proudlyDisplayPoweredByUppy: false, hideProgressAfterFinish: false, note: 'MP4 یا WebM؛ حداکثر ۶۴ مگابایت. انتقال و پردازش دو مرحله جدا هستند.' });
      instance.use(Tus, { endpoint, withCredentials: true, chunkSize: VIDEO_CHUNK_SIZE, limit: 1, allowedMetaFields: ['name', 'type'], retryDelays: [],
        removeFingerprintOnSuccess: true,
        fingerprint: async file => {
          const bytes = new TextEncoder().encode([session.user_id, endpoint, file.name, file.size, file.type, file.lastModified].join('|'));
          return 'xpoint-tus-' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');
        },
        onBeforeRequest: async req => {
          const url = req.getURL(); if (url !== endpoint) ownedUploadPath(url, endpoint);
          const fresh = await client.me();
          if (fresh.user_id !== session.user_id) throw new Error('حساب فعال عوض شده است؛ بارگذاری را بازخوانی کنید.');
          req.setHeader('X-CSRF-Token', fresh.csrf_token);
        },
      });
      instance.on('file-added', () => setPending(true)); instance.on('file-removed', () => setPending(instance.getFiles().length > 0));
      instance.on('pause-all', () => setWorking(false)); instance.on('resume-all', () => setWorking(true));
      instance.on('upload-pause', (_file, paused) => setWorking(!paused));
      instance.on('upload', () => { setError(''); setWorking(true); });
      instance.on('upload-error', () => { setWorking(false); setError('انتقال کامل نشد؛ اتصال را بررسی و ادامه را دستی انتخاب کنید. هیچ ویدئویی منتشر نشده است.'); });
      instance.on('complete', result => {
        setWorking(false); const file = result.successful?.[0];
        if (file?.uploadURL) void finalize(file.uploadURL);
      });
      uppy.current = instance;
    }).catch(reason => { if (!canceled) setError(message(reason)); });
    return () => { canceled = true; uppy.current?.destroy(); uppy.current = null; };
  }, [endpoint]);
  async function cancel() {
    const url = uppy.current?.getFiles()[0]?.tus?.uploadUrl;
    uppy.current?.cancelAll(); setWorking(false); setPending(false);
    if (url) try { await request(ownedUploadPath(url, endpoint), { method: 'DELETE', headers: { 'Tus-Resumable': '1.0.0' } }); }
    catch (reason) { setError(message(reason)); }
  }
  async function loadPrevious() {
    setError('');
    try {
      const result = await request<{ items: { id: string; name: string; size: number; offset: number }[] }>('/admin/video-uploads');
      if (!Array.isArray(result.items) || result.items.length > 2 || result.items.some(item => !/^[a-f0-9]{32}$/.test(item.id) || typeof item.name !== 'string' || !Number.isSafeInteger(item.size) || !Number.isSafeInteger(item.offset) || item.offset < 0 || item.offset > item.size || item.size > VIDEO_MAX_SIZE)) throw new Error('فهرست انتقال‌های موقت معتبر نیست.');
      setPrevious(result.items);
    } catch (reason) { setError(message(reason)); }
  }
  async function discardPrevious(id: string) {
    if (working || mutation.disabled) return;
    try { await request(`/admin/video-uploads/${id}`, { method: 'DELETE', headers: { 'Tus-Resumable': '1.0.0' } }); await loadPrevious(); }
    catch (reason) { setError(message(reason)); }
  }
  return <section className="resumable-video" aria-label="بارگذاری ادامه‌پذیر ویدئو" dir="rtl">
    <p>در قطع ارتباط، فایل از آخرین قطعه تأییدشده ادامه می‌یابد. انتقال کامل به معنی پردازش یا انتشار نیست؛ ویدئو پس از بررسی سرور وارد کتابخانه می‌شود.</p>
    <div ref={target} inert={mutation.disabled} />
    {pending && <button type="button" className="secondary" disabled={mutation.busy} onClick={cancel}>لغو انتقال این فایل</button>}
    {working && <p role="status">انتقال یا بررسی و تبدیل ویدئو در حال انجام است…</p>}
    {finishedUrl && !working && !mutation.disabled && <button type="button" className="secondary" onClick={() => void finalize(finishedUrl)}>بررسی نتیجه پردازش ویدئو</button>}
    {(error || mutation.error) && <Notice error>{error || mutation.error}</Notice>}
    {mutation.uncertain && <p className="muted">نتیجه را از کتابخانه بازخوانی کنید؛ برای پردازش نامشخص، تلاش خودکار انجام نمی‌شود.</p>}
    <details><summary onClick={() => { if (!previous) void loadPrevious(); }}>انتقال‌های موقت قبلی من</summary><p className="muted">لغو فقط فایل موقت همین حساب را برمی‌دارد؛ ویدئوی کتابخانه یا محصول حذف نمی‌شود.</p>
      <button type="button" className="secondary" disabled={working || mutation.disabled} onClick={loadPrevious}>بازخوانی انتقال‌های موقت</button>
      {previous?.map(item => <div className="actions" key={item.id}><bdi>{item.name}</bdi><span>{Math.round(item.offset / item.size * 100).toLocaleString('fa-IR')}٪ منتقل‌شده</span><button type="button" className="secondary" disabled={working || mutation.disabled} onClick={() => void discardPrevious(item.id)}>لغو انتقال موقت {item.name}</button></div>)}
      {previous?.length === 0 && <p>انتقال موقت قبلی ندارید.</p>}</details>
  </section>;
}
