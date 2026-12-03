import { lazy, Suspense, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { SessionData } from '@xpoint/catalog-client';
import { message, request, requestBlob, videoContentUrl } from './api';
import { can } from './catalog-model';
import type { Product } from './catalog-model';
import { useCatalogWrite } from './catalog-hooks';
import { useContentRead } from './content-hooks';
import { productVideo, validateVideoFile, videoAsset, videoPage } from './video-model';
import type { ProductVideo, VideoAsset } from './video-model';
import { Busy, Notice, Pagination, number } from './ui';
import './videos.css';
import { useUnsavedChanges } from './form-safety';
import { resumableEnabled, videoManagementOnHold } from './resumable-model';
import { ToolBoundary } from './ToolBoundary';
const ResumableVideoUpload = lazy(() => import('./ResumableVideoUpload'));

type Mutation = ReturnType<typeof useCatalogWrite>;
const path = (id: string) => `/admin/videos/${encodeURIComponent(id)}`;
const productPath = (id: string) => `/admin/products/${encodeURIComponent(id)}`;
const duration = (ms: number) => `${number(Math.floor(ms / 60000))}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

function useVideoHold() {
  const [held, setHeld] = useState<boolean | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    request('/admin/video-uploads/config', { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setHeld(videoManagementOnHold(value));
    }).catch(() => { if (!controller.signal.aborted) setHeld(false); });
    return () => controller.abort();
  }, []);
  return held;
}
function VideoHoldNotice() { return <Notice>مدیریت و بارگذاری ویدئوی جدید فعلاً در تعلیق است. فایل‌ها و ویدئوهای قبلاً منتشرشده حذف نشده‌اند.</Notice>; }

function VideoPlayer({ asset }: { asset: VideoAsset }) {
  const [poster, setPoster] = useState(''), [playing, setPlaying] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let reader: FileReader | null = null;
    setPoster(''); setPlaying(false); setError('');
    if (!asset.archived) requestBlob(`${path(asset.id)}/content?variant=poster`, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      if (blob.type !== 'image/webp' || !blob.size || blob.size > 512 * 1024) throw new Error('پوستر معتبر نیست.');
      reader = new FileReader(); reader.onload = () => { if (!controller.signal.aborted && typeof reader?.result === 'string') setPoster(reader.result); };
      reader.readAsDataURL(blob);
    }).catch(() => { if (!controller.signal.aborted) setError('پوستر ویدئو در دسترس نیست.'); });
    return () => { controller.abort(); if (reader?.readyState === FileReader.LOADING) reader.abort(); };
  }, [asset.id, asset.revision, asset.archived]);
  return <div className="video-preview">{asset.archived ? <p>ویدئوی آرشیوشده</p> : playing
    ? <video controls playsInline preload="metadata" crossOrigin="use-credentials" poster={poster || undefined} src={videoContentUrl(asset.id)} aria-label={`پخش ${asset.original_name}`} onError={() => setError('پخش در دسترس نیست؛ ورود و اتصال سرور را بررسی کنید.')} />
    : <><div className="media-preview">{poster ? <img src={poster} alt={`پوستر ${asset.original_name}`} /> : <span>دریافت پوستر…</span>}</div><button type="button" className="secondary" onClick={() => setPlaying(true)}>پخش ویدئو</button></>}
    {error && <Notice error>{error}</Notice>}</div>;
}

function VideoUpload({ mutation, onUploaded }: { mutation: Mutation; onUploaded: (asset: VideoAsset) => void }) {
  const [file, setFile] = useState<File | null>(null), [error, setError] = useState(''), [epoch, setEpoch] = useState(0);
  const [resumable, setResumable] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    request('/admin/video-uploads/config', { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setResumable(resumableEnabled(value)); })
      .catch(() => { /* Old or explicitly disabled backend keeps its existing multipart upload. */ });
    return () => controller.abort();
  }, []);
  useUnsavedChanges(Boolean(file));
  async function upload(event: FormEvent) {
    event.preventDefault(); setError('');
    try { validateVideoFile(file); } catch (error) { setError(message(error)); return; }
    const result = await mutation.run(async () => {
      const body = new FormData(); body.append('file', file!);
      return videoAsset(await request<unknown>('/admin/videos', { method: 'POST', body, timeoutMs: 225000 }));
    });
    if (result) { setFile(null); setEpoch(value => value + 1); onUploaded(result); }
  }
  if (resumable) return <ToolBoundary fallback={<Notice error>بارگذاری ادامه‌پذیر بارگذاری نشد.<button type="button" className="secondary" onClick={() => setResumable(false)}>استفاده از بارگذاری ساده</button></Notice>}><Suspense fallback={<Busy />}><ResumableVideoUpload mutation={mutation} onUploaded={onUploaded} /></Suspense></ToolBoundary>;
  return <form onSubmit={upload} className="media-upload" aria-label="بارگذاری ویدئو"><fieldset disabled={mutation.disabled}>
    <label>فایل ویدئو<input key={epoch} type="file" accept="video/mp4,video/webm" onChange={event => { setFile(event.target.files?.[0] ?? null); setError(''); }} /></label>
    <p className="muted">MP4 یا WebM؛ حداکثر ۶۴ مگابایت و پنج دقیقه. پردازش روی سرور انجام می‌شود و ممکن است تا سه دقیقه طول بکشد. فایل به MP4 تبدیل می‌شود؛ صدا حفظ و اطلاعات جانبی حذف می‌شود.</p>
    {file && <p><bdi>{file.name}</bdi> · {number(Math.ceil(file.size / 1024))} کیلوبایت</p>}
    <button type="submit" className="primary" disabled={!file}>{mutation.busy ? 'در حال بررسی و تبدیل ویدئو…' : 'بارگذاری ویدئو در کتابخانه'}</button>
  </fieldset>{error && <Notice error>{error}</Notice>}</form>;
}

export function VideoLibrary({ session }: { session: SessionData }) {
  const held = useVideoHold();
  return held === null ? <Busy /> : held ? <VideoHoldNotice /> : <VideoLibraryBody session={session} />;
}
function VideoLibraryBody({ session }: { session: SessionData }) {
  const [search, setSearch] = useState(''), [draft, setDraft] = useState(''), [archived, setArchived] = useState(false), [offset, setOffset] = useState(0), [epoch, setEpoch] = useState(0);
  const [saved, setSaved] = useState('');
  const remote = useContentRead(`/admin/videos?${new URLSearchParams({ q: search, archived: String(archived), offset: String(offset), limit: '12' })}`, videoPage);
  function refresh() { remote.reload(); setEpoch(value => value + 1); }
  return <section className="panel" aria-label="کتابخانه ویدئو"><div className="section-heading"><h2>ویدئوهای کاتالوگ</h2><button className="secondary" onClick={refresh}>بازخوانی ویدئوها</button></div>
    <p>ویدئو از فضای خودمان پخش می‌شود؛ افزودن آن به کتابخانه، به‌تنهایی محصول یا ویدئو را عمومی نمی‌کند.</p>
    <form className="inline-search" onSubmit={event => { event.preventDefault(); refresh(); setOffset(0); setSearch(draft); }}><label>جست‌وجوی نام ویدئو<input maxLength={160} value={draft} onChange={event => setDraft(event.target.value)} /></label><button className="secondary">جست‌وجوی ویدئو</button></form>
    <label className="check"><input type="checkbox" checked={archived} onChange={event => { refresh(); setOffset(0); setArchived(event.target.checked); }} />نمایش ویدئوهای آرشیوشده</label>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}{saved && <Notice>{saved}</Notice>}
    {remote.data && !remote.loading && <VideoOperations key={`${epoch}:${remote.data.items.map(row => row.revision).join(':')}`} assets={remote.data.items} manage={can(session, 'media.manage')} onSaved={label => { setSaved(label); refresh(); }} refresh={refresh} />}
    {remote.data && <Pagination offset={offset} limit={12} total={remote.data.total} onChange={value => { refresh(); setOffset(value); }} />}
  </section>;
}

function VideoOperations({ assets, manage, onSaved, refresh }: { assets: VideoAsset[]; manage: boolean; onSaved: (label: string) => void; refresh: () => void }) {
  const mutation = useCatalogWrite();
  return <>{manage && <details><summary>بارگذاری ویدئوی تازه</summary><VideoUpload mutation={mutation} onUploaded={() => onSaved('ویدئو در کتابخانه ذخیره شد؛ اتصال آن به کالا را از پرونده کالا انجام دهید.')} /></details>}
    {!assets.length && <Notice>ویدئویی مطابق این فیلترها ثبت نشده است.</Notice>}
    <div className="media-grid">{assets.map(asset => <VideoCard key={`${asset.id}:${asset.revision}`} asset={asset} manage={manage} mutation={mutation} onSaved={onSaved} />)}</div>
    {mutation.error && <Notice error>{mutation.error}</Notice>}{mutation.uncertain && <button className="secondary" onClick={refresh}>بازخوانی و بررسی نتیجه</button>}
  </>;
}

function VideoCard({ asset, manage, mutation, onSaved }: { asset: VideoAsset; manage: boolean; mutation: Mutation; onSaved: (label: string) => void }) {
  const [confirmed, setConfirmed] = useState(false);
  async function archive() {
    if (!confirmed) return;
    const result = await mutation.run(async () => videoAsset(await request<unknown>(`${path(asset.id)}/archive`, { method: 'POST', json: { expected_revision: asset.revision, archived: !asset.archived, confirmed: true } })));
    if (result) onSaved(result.archived ? 'ویدئو آرشیو شد؛ فایل حذف نشد.' : 'ویدئو بازیابی شد.');
  }
  return <article className="media-card"><VideoPlayer asset={asset} /><div className="media-card-body"><h3><bdi>{asset.original_name}</bdi></h3><p className="muted">{duration(asset.duration_ms)} · {number(asset.width)} × {number(asset.height)} · {asset.has_audio ? 'با صدا' : 'بدون صدا'}</p>
    {manage && <fieldset disabled={mutation.disabled}><label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{asset.archived ? 'بازیابی ویدئو را تأیید می‌کنم.' : 'آرشیو ویدئو را تأیید می‌کنم.'}</label><button type="button" className={asset.archived ? 'secondary' : 'danger'} disabled={!confirmed} onClick={archive}>{asset.archived ? 'بازیابی ویدئو' : 'آرشیو ویدئو'}</button></fieldset>}
  </div></article>;
}

export function ProductVideos({ product, session, mutation, onSaved, refresh }: { product: Product; session: SessionData; mutation: Mutation; onSaved: (product: Product, label: string) => void; refresh: () => void }) {
  const held = useVideoHold();
  return held === null ? <Busy /> : held ? <VideoHoldNotice /> : <ProductVideosBody product={product} session={session} mutation={mutation} onSaved={onSaved} refresh={refresh} />;
}
function ProductVideosBody({ product, session, mutation, onSaved, refresh }: { product: Product; session: SessionData; mutation: Mutation; onSaved: (product: Product, label: string) => void; refresh: () => void }) {
  const remote = useContentRead(`${productPath(product.id)}/video`, productVideo);
  return <section className="content-section" aria-label="ویدئوی کالا"><div className="section-heading"><h3>ویدئوی این کالا</h3><button className="secondary" disabled={mutation.busy} onClick={refresh}>بازخوانی پرونده و ویدئو</button></div>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}
    {remote.data && !remote.loading && <ProductVideoEditor key={remote.data.revision} current={remote.data} product={product} manage={can(session, 'media.manage') && !product.archived_at} mutation={mutation} onSaved={onSaved} />}
  </section>;
}

function ProductVideoEditor({ current, product, manage, mutation, onSaved }: { current: ProductVideo; product: Product; manage: boolean; mutation: Mutation; onSaved: (product: Product, label: string) => void }) {
  const [selected, setSelected] = useState(current.item), [alt, setAlt] = useState(current.alt_text ?? ''), [confirmed, setConfirmed] = useState(false), [picker, setPicker] = useState(false);
  useEffect(() => setConfirmed(false), [selected?.id, alt]);
  const changed = selected?.id !== current.item?.id || alt.trim() !== (current.alt_text ?? '');
  const confirmOthers = useUnsavedChanges(changed);
  const editable = manage && current.unmanaged_video_count === 0;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!confirmed || !changed || !editable || !confirmOthers()) return;
    const result = await mutation.run(async () => {
      productVideo(await request<unknown>(`${productPath(product.id)}/video`, { method: 'PATCH', json: { expected_revision: current.revision, media_id: selected?.id ?? null, alt_text: selected ? alt.trim() || null : null, confirmed: true } }));
      return request<Product>(productPath(product.id));
    });
    if (result) onSaved(result, 'ویدئوی کالا ذخیره شد؛ قیمت، موجودی و تصاویر تغییر نکرد.');
  }
  return <>{current.unmanaged_video_count > 0 && <Notice>ویدئوی قدیمی هنوز مهاجرت نشده است؛ برای جلوگیری از حذف داده، این فرم آن را تغییر نمی‌دهد.</Notice>}
    {selected ? <><VideoPlayer asset={selected} /><p><bdi>{selected.original_name}</bdi> · {duration(selected.duration_ms)}</p></> : <Notice>ویدئوی پردازش‌شده‌ای انتخاب نشده است.</Notice>}
    {editable && <><form onSubmit={save}><fieldset disabled={mutation.disabled}>
      <label>شرح ویدئو<input maxLength={500} value={alt} onChange={event => setAlt(event.target.value)} /></label>
      <div className="gallery-controls"><button type="button" className="secondary" onClick={() => setPicker(!picker)}>{picker ? 'بستن کتابخانه ویدئو' : 'انتخاب ویدئو از کتابخانه'}</button>{selected && <button type="button" className="danger" onClick={() => setSelected(null)}>برداشتن ویدئو از کالا</button>}</div>
      <div className="confirmation"><p>فقط اتصال ویدئو تغییر می‌کند؛ فایل، تصاویر، قیمت و موجودی حذف نمی‌شوند. نمایش عمومی به انتشار نسخه جدید نیاز دارد.</p><label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />ویدئوی انتخاب‌شده یا برداشتن آن از کالا را تأیید می‌کنم.</label><button className="primary" type="submit" disabled={!confirmed || !changed}>ذخیره ویدئوی تأییدشده</button></div>
    </fieldset></form>
      {picker && <VideoPicker disabled={mutation.disabled} onChoose={asset => { setSelected(asset); setPicker(false); }} />}
      <details><summary>ویدئوی موردنظر در کتابخانه نیست؟</summary><VideoUpload mutation={mutation} onUploaded={setSelected} /></details>
    </>}{/* The owning product record announces the shared mutation error once. */}
  </>;
}

function VideoPicker({ disabled, onChoose }: { disabled: boolean; onChoose: (asset: VideoAsset) => void }) {
  const [query, setQuery] = useState(''), [search, setSearch] = useState(''), [offset, setOffset] = useState(0);
  const remote = useContentRead(`/admin/videos?${new URLSearchParams({ q: search, offset: String(offset), limit: '12' })}`, videoPage);
  return <section className="inset" aria-label="انتخاب ویدئو"><form className="inline-search" onSubmit={event => { event.preventDefault(); remote.reload(); setOffset(0); setSearch(query); }}><label>جست‌وجوی ویدئو<input maxLength={160} value={query} onChange={event => setQuery(event.target.value)} /></label><button className="secondary">جست‌وجو</button></form>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}
    {remote.data && <><div className="media-picker-grid">{remote.data.items.map(asset => <article className="media-card" key={asset.id}><VideoPlayer asset={asset} /><div className="media-card-body"><h3><bdi>{asset.original_name}</bdi></h3><button type="button" className="secondary" disabled={disabled} onClick={() => onChoose(asset)}>انتخاب این ویدئو</button></div></article>)}</div>
      {!remote.data.items.length && <Notice>ویدئوی فعالی پیدا نشد.</Notice>}<Pagination offset={offset} limit={12} total={remote.data.total} onChange={value => { remote.reload(); setOffset(value); }} /></>}
  </section>;
}
