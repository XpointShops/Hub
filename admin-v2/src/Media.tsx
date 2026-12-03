import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { SessionData } from '@xpoint/catalog-client';
import { message, request, requestBlob } from './api';
import { can } from './catalog-model';
import type { Product } from './catalog-model';
import { useCatalogWrite } from './catalog-hooks';
import { useContentRead } from './content-hooks';
import { galleryPayload, imageChoices, mediaAsset, mediaPage, moveImage, productGallery, validateImageFile } from './content-model';
import type { ImageChoice, MediaAsset, ProductGallery } from './content-model';
import { Busy, Notice, Pagination, date, number } from './ui';
import { ProductVideos, VideoLibrary } from './Videos';
import { useUnsavedChanges } from './form-safety';
import { SortableGallery, SortableImage } from './SortableGallery';

type Mutation = ReturnType<typeof useCatalogWrite>;
const assetPath = (id: string) => `/admin/media/${encodeURIComponent(id)}`;
const productPath = (id: string) => `/admin/products/${encodeURIComponent(id)}`;
const size = (bytes: number) => `${number(Math.ceil(bytes / 1024))} کیلوبایت`;

/** Read through the same injected, credentialed API client. CSP already permits data images. */
export function MediaThumbnail({ asset, variant = 'thumb' }: { asset: MediaAsset; variant?: 'thumb' | 'main' }) {
  const [data, setData] = useState(''), [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let reader: FileReader | null = null;
    setData(''); setError(false);
    if (!asset.archived) requestBlob(`${assetPath(asset.id)}/content?variant=${variant}`, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      if (!(blob instanceof Blob) || blob.type !== 'image/webp' || !blob.size || blob.size > (variant === 'thumb' ? 512 * 1024 : 10 * 1024 * 1024)) throw new Error('پیش‌نمایش معتبر نیست.');
      reader = new FileReader();
      reader.onload = () => { if (!controller.signal.aborted && typeof reader?.result === 'string') setData(reader.result); };
      reader.onerror = () => { if (!controller.signal.aborted) setError(true); };
      reader.readAsDataURL(blob);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => { controller.abort(); if (reader?.readyState === FileReader.LOADING) reader.abort(); };
  }, [asset.id, asset.revision, asset.archived, variant]);
  return <div className={`media-preview ${variant === 'main' ? 'full-banner-preview' : ''}`}>{data ? <img src={data} alt={`پیش‌نمایش ${asset.original_name}`} loading="lazy" onError={() => { setData(''); setError(true); }} />
    : <span role={error ? 'alert' : undefined}>{asset.archived ? 'تصویر آرشیوشده' : error ? 'پیش‌نمایش در دسترس نیست' : 'دریافت پیش‌نمایش…'}</span>}</div>;
}

export function ImageUpload({ mutation, onUploaded, label = 'فایل عکس', buttonLabel = 'بارگذاری عکس در کتابخانه' }: { mutation: Mutation; onUploaded: (asset: MediaAsset) => void; label?: string; buttonLabel?: string }) {
  const [file, setFile] = useState<File | null>(null), [error, setError] = useState(''), [epoch, setEpoch] = useState(0);
  useUnsavedChanges(Boolean(file));
  async function upload(event: FormEvent) {
    event.preventDefault(); setError('');
    try { validateImageFile(file); } catch (error) { setError(message(error)); return; }
    const result = await mutation.run(async () => {
      const body = new FormData(); body.append('file', file!);
      return mediaAsset(await request<unknown>('/admin/media/images', { method: 'POST', body }));
    });
    if (result) { setFile(null); setEpoch(value => value + 1); onUploaded(result); }
  }
  return <form className="media-upload" onSubmit={upload} aria-label="بارگذاری عکس"><fieldset disabled={mutation.disabled}>
    <label>{label}<input key={epoch} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { setFile(event.target.files?.[0] ?? null); setError(''); }} /></label>
    <p className="muted">JPG، PNG یا WebP ثابت؛ حداکثر ۱۰ مگابایت. فایل روی سرور بررسی و اطلاعات جانبی عکس حذف می‌شود.</p>
    {file && <p className="file-caption"><bdi>{file.name}</bdi> · {size(file.size)}</p>}
    <button className="primary" type="submit" disabled={!file}>{mutation.busy ? 'در حال بررسی و ذخیره عکس…' : buttonLabel}</button>
  </fieldset>{error && <Notice error>{error}</Notice>}</form>;
}

export function MediaLibrary({ session }: { session: SessionData }) {
  const [draft, setDraft] = useState(''), [search, setSearch] = useState(''), [archived, setArchived] = useState(false), [offset, setOffset] = useState(0);
  const [saved, setSaved] = useState(''), [writing, setWriting] = useState(false);
  const remote = useContentRead(`/admin/media?${new URLSearchParams({ q: search, archived: String(archived), offset: String(offset), limit: '12' })}`, mediaPage);
  const manage = can(session, 'media.manage');
  function refresh() { setWriting(false); remote.reload(); }
  return <><header className="page-heading"><span className="eyebrow">رسانه‌های مستقل کاتالوگ</span><h1>کتابخانه عکس و ویدئو</h1><p>رسانه را یک بار بارگذاری کنید و از پرونده کالا به آن متصل کنید. این کار، کالا را موجود یا منتشر نمی‌کند.</p></header>
    <section className="panel"><div className="section-heading"><h2>عکس‌های ثبت‌شده</h2><button className="secondary" disabled={writing} onClick={refresh}>بازخوانی کتابخانه</button></div>
      <form className="inline-search" onSubmit={event => { event.preventDefault(); remote.reload(); setOffset(0); setSearch(draft); }}><label>جست‌وجوی نام عکس<input maxLength={160} value={draft} disabled={writing} onChange={event => setDraft(event.target.value)} /></label><button className="secondary" disabled={writing}>جست‌وجوی عکس</button></form>
      <label className="check"><input type="checkbox" checked={archived} disabled={writing} onChange={event => { remote.reload(); setOffset(0); setArchived(event.target.checked); }} />نمایش تصاویر آرشیوشده</label>
      {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}{saved && <Notice>{saved}</Notice>}
      {remote.data && !remote.loading && <MediaOperations key={`${search}:${archived}:${offset}:${remote.data.items.map(item => item.revision).join(',')}`} assets={remote.data.items} manage={manage} onBusy={setWriting} refresh={refresh} onSaved={label => { setSaved(label); refresh(); }} />}
      {remote.data && <Pagination offset={offset} limit={12} total={remote.data.total} onChange={value => { if (!writing) { remote.reload(); setOffset(value); } }} />}
    </section><VideoLibrary session={session} />
  </>;
}

function MediaOperations({ assets, manage, onBusy, onSaved, refresh }: { assets: MediaAsset[]; manage: boolean; onBusy: (value: boolean) => void; onSaved: (label: string) => void; refresh: () => void }) {
  const mutation = useCatalogWrite();
  useEffect(() => { onBusy(mutation.busy); return () => onBusy(false); }, [mutation.busy, onBusy]);
  return <>{manage && <div className="inset"><h3>افزودن عکس تازه</h3><ImageUpload mutation={mutation} onUploaded={asset => onSaved(`عکس «${asset.original_name}» در کتابخانه ذخیره شد؛ اتصال به کالا از پرونده کالا انجام می‌شود.`)} /></div>}
    {!manage && <p className="muted">کتابخانه برای این حساب فقط قابل مشاهده است.</p>}
    {!assets.length && <Notice>عکسی مطابق این فیلترها ثبت نشده است.</Notice>}
    <div className="media-grid">{assets.map(asset => <LibraryCard key={`${asset.id}:${asset.revision}`} asset={asset} mutation={mutation} manage={manage} onSaved={onSaved} />)}</div>
    {mutation.error && <Notice error>{mutation.error}</Notice>}{mutation.uncertain && <button className="secondary" onClick={refresh}>بازخوانی کتابخانه و بررسی نتیجه</button>}
  </>;
}

function LibraryCard({ asset, mutation, manage, onSaved }: { asset: MediaAsset; mutation: Mutation; manage: boolean; onSaved: (label: string) => void }) {
  const [confirmed, setConfirmed] = useState(false);
  async function archive() {
    if (!confirmed) return;
    const result = await mutation.run(async () => mediaAsset(await request<unknown>(`${assetPath(asset.id)}/archive`, { method: 'POST', json: { expected_revision: asset.revision, archived: !asset.archived, confirmed: true } })));
    if (result) onSaved(result.archived ? 'عکس آرشیو شد؛ فایل و اطلاعات قبلی حذف نشده‌اند.' : 'عکس بازیابی شد و دوباره قابل انتخاب است.');
  }
  return <article className="media-card"><MediaThumbnail asset={asset} /><div className="media-card-body"><h3><bdi>{asset.original_name}</bdi></h3>
    <p className="muted">{number(asset.width)} × {number(asset.height)} پیکسل · {size(asset.size_bytes)}</p><small>ثبت: {date(asset.created_at)}</small>
    {manage && <fieldset disabled={mutation.disabled}><label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{asset.archived ? 'بازیابی این عکس را تأیید می‌کنم.' : 'آرشیو این عکس را تأیید می‌کنم.'}</label>
      <button type="button" className={asset.archived ? 'secondary' : 'danger'} disabled={!confirmed} onClick={archive}>{asset.archived ? 'بازیابی عکس' : 'آرشیو عکس'}</button></fieldset>}
  </div></article>;
}

export function ProductMedia({ product, session, mutation, onSaved, refresh }: { product: Product; session: SessionData; mutation: Mutation; onSaved: (value: Product, label: string) => void; refresh: () => void }) {
  const remote = useContentRead(`${productPath(product.id)}/images`, productGallery);
  return <><section className="content-section" aria-label="تصاویر کالا"><div className="section-heading"><h3>تصاویر این کالا</h3><button className="secondary" disabled={mutation.busy} onClick={refresh}>بازخوانی پرونده و تصاویر</button></div>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}
    {remote.data && !remote.loading && <GalleryEditor key={remote.data.revision} gallery={remote.data} product={product} manage={can(session, 'media.manage') && !product.archived_at} mutation={mutation} onSaved={onSaved} />}
  </section><ProductVideos key={product.revision} product={product} session={session} mutation={mutation} onSaved={onSaved} refresh={refresh} /></>;
}

function GalleryEditor({ gallery, product, manage, mutation, onSaved }: { gallery: ProductGallery; product: Product; manage: boolean; mutation: Mutation; onSaved: (value: Product, label: string) => void }) {
  const [items, setItems] = useState<ImageChoice[]>(() => imageChoices(gallery)), [error, setError] = useState(''), [picker, setPicker] = useState(false);
  const original = gallery.items.map(item => ({ media_id: item.id, role: item.role, alt_text: item.alt_text }));
  let changed = false;
  try { changed = JSON.stringify(galleryPayload(items)) !== JSON.stringify(original); } catch { changed = true; }
  const confirmOthers = useUnsavedChanges(changed);
  const removed = gallery.items.filter(item => !items.some(next => next.asset.id === item.id));
  function add(asset: MediaAsset) {
    setError('');
    if (items.some(item => item.asset.id === asset.id)) { setError('این عکس قبلاً در گالری انتخاب شده است.'); return; }
    if (items.length >= 32 || asset.archived) { setError('حداکثر ۳۲ عکس فعال انتخاب کنید.'); return; }
    setItems([...items, { asset, role: items.length ? 'gallery' : 'primary', alt_text: '' }]);
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!changed || !confirmOthers()) return;
    let payload;
    try { payload = galleryPayload(items); } catch (error) { setError(message(error)); return; }
    const result = await mutation.run(async () => {
      productGallery(await request<unknown>(`${productPath(product.id)}/images`, { method: 'PATCH', json: { expected_revision: gallery.revision, items: payload, confirmed: true } }));
      return request<Product>(productPath(product.id));
    });
    if (result) onSaved(result, 'تصاویر کالا ذخیره شد؛ قیمت، موجودی و نمایش کالا تغییر نکرد.');
  }
  return <><p className="muted">{number(items.length)} عکس از حداکثر ۳۲ عکس. عکس اصلی و ترتیب نمایش را مشخص کنید.</p>
    {manage && items.length < 32 && <div className="inset"><h4>افزودن عکس به همین کالا</h4><ImageUpload mutation={mutation} label="عکس جدید این کالا" buttonLabel="آپلود و انتخاب برای این کالا" onUploaded={add} /><p className="muted">عکس پس از آپلود همین‌جا انتخاب می‌شود؛ برای ثبت نهایی «ذخیره تصاویر کالا» را بزنید.</p></div>}
    {gallery.other_media_count > 0 && <Notice>{number(gallery.other_media_count)} رسانه دیگر در این کالا حفظ می‌شود و با این فرم تغییر نمی‌کند.</Notice>}
    {!manage && <p className="muted">تصاویر این کالا برای این حساب فقط قابل مشاهده‌اند.</p>}
    <form onSubmit={save}><fieldset disabled={mutation.disabled}>
      {!items.length && <Notice>هنوز عکسی به گالری این کالا متصل نشده است.</Notice>}
      <SortableGallery items={items} disabled={!manage || mutation.disabled} onChange={setItems}>{items.map((item, index) => <SortableImage item={item} disabled={!manage || mutation.disabled} key={item.asset.id}><MediaThumbnail asset={item.asset} /><div className="media-card-body">
        <span className="image-position">جایگاه {number(index + 1)}{item.role === 'primary' && ' · عکس اصلی'}</span><h3><bdi>{item.asset.original_name}</bdi></h3>
        {manage ? <><label>توضیح عکس {number(index + 1)}<input maxLength={500} value={item.alt_text} onChange={event => setItems(items.map((row, position) => position === index ? { ...row, alt_text: event.target.value } : row))} /></label>
          <label className="check"><input type="checkbox" checked={item.role === 'primary'} onChange={event => setItems(items.map((row, position) => ({ ...row, role: position === index && event.target.checked ? 'primary' : 'gallery' })))} />عکس اصلی کالا</label>
          <div className="gallery-controls"><button type="button" className="secondary" disabled={index === 0} aria-label={`جلو بردن ${item.asset.original_name}`} onClick={() => setItems(moveImage(items, index, -1))}>جلو بردن</button>
            <button type="button" className="secondary" disabled={index === items.length - 1} aria-label={`عقب بردن ${item.asset.original_name}`} onClick={() => setItems(moveImage(items, index, 1))}>عقب بردن</button>
            <button type="button" className="danger" aria-label={`برداشتن ${item.asset.original_name} از گالری`} onClick={() => setItems(items.filter(row => row.asset.id !== item.asset.id))}>برداشتن از گالری</button></div></>
          : item.alt_text && <p>{item.alt_text}</p>}
      </div></SortableImage>)}</SortableGallery>
      {manage && <><button type="button" className="secondary" disabled={items.length >= 32} onClick={() => setPicker(!picker)}>{picker ? 'بستن انتخاب از کتابخانه' : 'انتخاب عکس از کتابخانه'}</button>
        <div className="confirmation"><p>فقط اتصال و ترتیب عکس‌ها تغییر می‌کند. فایل تصویر، محصول و سایر رسانه‌ها حذف نمی‌شوند.</p>
          {removed.length > 0 && <p className="issue">{number(removed.length)} عکس از گالری برداشته می‌شود: {removed.map(item => item.original_name).join('، ')}</p>}
          <button type="submit" className="primary" disabled={!changed}>ذخیره تصاویر کالا</button></div></>}
    </fieldset></form>
    {error && <Notice error>{error}</Notice>}
    {manage && picker && <MediaPicker selected={items.map(item => item.asset.id)} disabled={mutation.disabled} onChoose={add} />}
    {/* The owning product record announces the shared mutation error once. */}
  </>;
}

export function MediaPicker({ selected, disabled, onChoose, purpose = 'gallery' }: { selected: string[]; disabled: boolean; onChoose: (asset: MediaAsset) => void; purpose?: 'gallery' | 'category' | 'campaign' }) {
  const [search, setSearch] = useState(''), [query, setQuery] = useState(''), [offset, setOffset] = useState(0);
  const labels = purpose === 'campaign' ? { search: 'جست‌وجوی عکس جشنواره', selected: 'تصویر انتخاب‌شده', choose: 'انتخاب برای جشنواره' }
    : purpose === 'category' ? { search: 'جست‌وجوی عکس برای دسته', selected: 'تصویر فعلی دسته', choose: 'انتخاب برای دسته' }
    : { search: 'جست‌وجوی عکس برای گالری', selected: 'در گالری انتخاب شده', choose: 'افزودن به گالری' };
  const remote = useContentRead(`/admin/media?${new URLSearchParams({ q: query, offset: String(offset), limit: '12', archived: 'false' })}`, mediaPage);
  return <section className="inset" aria-label="انتخاب عکس از کتابخانه"><h3>انتخاب از تصاویر فعال</h3><form className="inline-search" onSubmit={event => { event.preventDefault(); remote.reload(); setOffset(0); setQuery(search); }}><label>{labels.search}<input maxLength={160} value={search} onChange={event => setSearch(event.target.value)} /></label><button className="secondary">جست‌وجو</button></form>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}<button className="secondary" onClick={remote.reload}>بازخوانی تصاویر فعال</button></Notice>}
    {remote.data && <><div className="media-picker-grid">{remote.data.items.map(asset => <article className="media-card" key={asset.id}><MediaThumbnail asset={asset} /><div className="media-card-body"><h3><bdi>{asset.original_name}</bdi></h3><button type="button" className="secondary" disabled={disabled || selected.includes(asset.id)} onClick={() => onChoose(asset)}>{selected.includes(asset.id) ? labels.selected : labels.choose}</button></div></article>)}</div>
      {!remote.data.items.length && <Notice>عکس فعالی با این نام پیدا نشد.</Notice>}<Pagination offset={offset} limit={12} total={remote.data.total} onChange={value => { remote.reload(); setOffset(value); }} /></>}
  </section>;
}
