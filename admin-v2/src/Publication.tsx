import { useCallback, useEffect, useState } from 'react';
import { message, request, requestBlob, snapshotVideoUrl } from './api';
import type { Campaign } from './campaign-model';
import { useCatalogWrite } from './catalog-hooks';
import { Busy, Notice, Pagination, date, number } from './ui';
import { formatMoney } from './catalog-model';

interface Snapshot { id: string; version: string; state: string; checksum_sha256: string; product_count: number; created_at: string; published_at: string | null; is_current: boolean }
interface Pointer { version: string; revision: string; data_sha256: string; product_count: number }
interface PreviewCampaign { id: string; title: string; placement: string; starts_at: string | null; ends_at: string | null; image: { id: string } | null; product_ids?: string[] }
interface PreviewCredit { id: string; name: string; description: string | null; image: { id: string } | null }
interface Preview { snapshot: Snapshot; source_current: boolean; data: { schema_version?: number; credit_partners?: PreviewCredit[]; products: Array<{ id: string; sku: string; name: string; category_path: string[]; price_rial: string | null; availability_status: string; images: Array<{ id: string }>; video?: { id: string } | null }>; categories: unknown[]; brands: unknown[]; campaigns: PreviewCampaign[] } }
interface State { items: Snapshot[]; total: number; current: Pointer | null; previous: Pointer | null }
const versionPattern = /^v1-[a-f0-9]{64}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const stateLabel: Record<string, string> = { prepared: 'آماده بررسی', published: 'قبلاً منتشرشده', activation_pending: 'نیازمند تطبیق وضعیت', activation_failed: 'فعال‌سازی انجام نشد' };
const base = '/admin/snapshots';
function snapshot(value: Snapshot): Snapshot {
  if (!value || !versionPattern.test(value.version) || !hashPattern.test(value.checksum_sha256) || !Object.hasOwn(stateLabel, value.state) ||
      !Number.isSafeInteger(value.product_count) || value.product_count < 0 || typeof value.is_current !== 'boolean') throw new Error('پاسخ نسخه آماده معتبر نیست؛ بازخوانی و بررسی فنی لازم است.');
  return value;
}
function pointer(value: Pointer | null): Pointer | null {
  if (value !== null && (!value || !versionPattern.test(value.version) || !hashPattern.test(value.revision) || !hashPattern.test(value.data_sha256))) throw new Error('وضعیت نسخه منتشرشده کامل نیست؛ بازخوانی کنید.');
  return value;
}
function checkedPreview(value: Preview, version: string): Preview {
  if (snapshot(value.snapshot).version !== version || typeof value.source_current !== 'boolean' || !value.data ||
      !Array.isArray(value.data.products) || value.data.products.length !== value.snapshot.product_count ||
      ['brands', 'categories', 'campaigns'].some(key => !Array.isArray(value.data[key as 'brands']))) throw new Error('پیش‌نمایش کامل نسخه دریافت نشد.');
  for (const item of value.data.products) if (!item || typeof item.sku !== 'string' || typeof item.name !== 'string' || !Array.isArray(item.category_path) || !Array.isArray(item.images)) throw new Error('داده پیش‌نمایش محصول کامل نیست.');
  for (const item of value.data.products) if (item.video) snapshotVideoUrl(version, item.video.id, 'main.mp4');
  if (value.data.schema_version === 4 || value.data.credit_partners !== undefined) {
    const credits = value.data.credit_partners;
    if (!Array.isArray(credits) || credits.length > 48 || new Set(credits.map(item => item?.id)).size !== credits.length || credits.some(item => !item || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 160 || (item.description !== null && (typeof item.description !== 'string' || item.description.length > 4000)) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.id) || (item.image !== null && (!item.image || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.image.id))))) throw new Error('پیش‌نمایش همکاران خرید اعتباری کامل نیست.');
  }
  for (const item of value.data.campaigns) {
    if (item.product_ids !== undefined && (!Array.isArray(item.product_ids) || item.product_ids.length > 2000 || new Set(item.product_ids).size !== item.product_ids.length || item.product_ids.some(id => !value.data.products.some(product => product.id === id)))) throw new Error('محصولات جشنواره در پیش‌نمایش معتبر نیستند.');
    if (!item || typeof item.title !== 'string' || !['banner', 'festival'].includes(item.placement) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.id) ||
      (item.image !== null && (!item.image || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.image.id)))) throw new Error('پیش‌نمایش جشنواره کامل نیست.');
  }
  return value;
}

function CreditPreview({ preview }: { preview: Preview }) {
  return preview.data.credit_partners?.length ? <details open><summary>{number(preview.data.credit_partners.length)} همکار خرید اعتباری؛ به ترتیب نمایش</summary><ol>{preview.data.credit_partners.map(item => <li key={item.id}><strong>{item.name}</strong><p style={{ whiteSpace: 'pre-wrap' }}>{item.description || 'شرایط وارد نشده؛ راهنمای تماس نمایش داده می‌شود.'}</p></li>)}</ol></details> : null;
}

/** Read-only status. No prepare or activation request is made by this component. */
export function PublicationStatus({ allowed }: { allowed: boolean }) {
  const [epoch, setEpoch] = useState(0), [areas, setAreas] = useState<string[]>([]);
  const [state, setState] = useState<'loading' | 'empty' | 'current' | 'pending' | 'unknown'>('loading');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const saved = (event: Event) => {
      const area = (event as CustomEvent<{ area: string }>).detail?.area;
      if (typeof area === 'string') setAreas(previous => [...new Set([area, ...previous])].slice(0, 5));
      setState('loading'); setEpoch(value => value + 1);
      clearTimeout(timer);
      // A second read catches changes that raced a concurrent status request.
      timer = setTimeout(() => setEpoch(value => value + 1), 500);
    };
    window.addEventListener('xpoint:saved', saved);
    return () => { clearTimeout(timer); window.removeEventListener('xpoint:saved', saved); };
  }, []);
  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController(); setState('loading');
    void (async () => {
      const options = { signal: controller.signal };
      const first = pointer(await request<Pointer | null>(`${base}/current`, options));
      if (!first) { if (!controller.signal.aborted) setState('empty'); return; }
      const preview = checkedPreview(await request<Preview>(`${base}/${first.version}/preview`, options), first.version);
      const last = pointer(await request<Pointer | null>(`${base}/current`, options));
      if (controller.signal.aborted) return;
      if (!last || last.version !== first.version || last.revision !== first.revision || last.data_sha256 !== first.data_sha256 || preview.snapshot.checksum_sha256 !== first.data_sha256) {
        setState('unknown'); return;
      }
      setState(preview.source_current ? 'current' : 'pending');
      if (preview.source_current) setAreas([]);
    })().catch(() => { if (!controller.signal.aborted) setState('unknown'); });
    return () => controller.abort();
  }, [allowed, epoch]);
  const labels = { loading: 'در حال بررسی وضعیت انتشار…', empty: 'هنوز کاتالوگی منتشر نشده', current: 'در آخرین بررسی، اطلاعات ذخیره‌شده با نسخه منتشرشده یکسان بود', pending: 'تغییرات ذخیره‌شده هنوز منتشر نشده‌اند', unknown: 'وضعیت انتشار تأیید نشد؛ دوباره بررسی کنید' };
  return <section className={`publication-status publication-status-${allowed ? state : 'restricted'}`} aria-label="وضعیت نمایش کاتالوگ">
    <div role="status"><strong>{allowed ? labels[state] : 'اطلاعات ذخیره می‌شود؛ تأیید و انتشار با مدیر بازاریابی یا مدیرکل است'}</strong>
      {areas.length > 0 && <small>ذخیره‌های همین پنل: {areas.join('، ')}؛ این فهرست، گزارش کامل تغییرات همه مدیران نیست.</small>}</div>
    {allowed && <div><a href="#/publication">بررسی و انتشار کاتالوگ</a><button type="button" className="text-button" aria-label="بازخوانی وضعیت انتشار" onClick={() => setEpoch(value => value + 1)}>↻</button></div>}
  </section>;
}

/** Two explicit actions: prepare + preview here, then publish. Never activate on save. */
export function QuickPublish({ focusCampaign, onPublished }: { focusCampaign?: Campaign; onPublished?: () => void }) {
  const mutation = useCatalogWrite();
  const [ready, setReady] = useState<{ preview: Preview; current: Pointer | null } | null>(null), [published, setPublished] = useState(false);
  const [imageStates, setImageStates] = useState<Record<string, boolean>>({});
  const imageState = useCallback((id: string, loaded: boolean) => setImageStates(previous => previous[id] === loaded ? previous : { ...previous, [id]: loaded }), []);
  async function prepare() {
    setReady(null); setPublished(false); setImageStates({});
    const result = await mutation.run(async () => {
      const current = pointer(await request<Pointer | null>(`${base}/current`));
      const prepared = snapshot(await request<Snapshot>(`${base}/prepare`, { method: 'POST', json: { confirmed: true, allow_empty_catalog: false } }));
      const preview = checkedPreview(await request<Preview>(`${base}/${prepared.version}/preview`), prepared.version);
      return { current, preview };
    });
    if (result) setReady(result);
  }
  async function publish() {
    if (!ready || !ready.preview.source_current || ready.preview.snapshot.is_current || !focusMatches || !imagesReady) return;
    const result = await mutation.run(async () => {
      const version = ready.preview.snapshot.version;
      const activated = snapshot(await request<Snapshot>(`${base}/${version}/activate`, { method: 'POST', json: { confirmed: true, expected_current_revision: ready.current?.revision ?? null } }));
      const current = pointer(await request<Pointer | null>(`${base}/current`));
      if (activated.version !== version || current?.version !== version || current.data_sha256 !== ready.preview.snapshot.checksum_sha256) throw new Error('نتیجه انتشار هنوز تأیید نشده است؛ وضعیت را بازخوانی کنید و دوباره منتشر نکنید.');
      return activated;
    });
    if (result) { setPublished(true); onPublished?.(); }
  }
  const preview = ready?.preview;
  const selected = preview?.data.campaigns.find(row => row.id === focusCampaign?.id);
  const focusMatches = !focusCampaign || (focusCampaign.is_enabled
    ? Boolean(selected && selected.title === focusCampaign.title && selected.placement === focusCampaign.placement && (selected.image?.id ?? null) === focusCampaign.media_id && JSON.stringify([...(selected.product_ids ?? [])].sort()) === JSON.stringify((focusCampaign.product_ids ?? []).filter(id => preview?.data.products.some(product => product.id === id)).sort()))
    : !selected);
  const campaigns = selected ? [selected] : preview?.data.campaigns.slice(0, 6) ?? [];
  const imagesReady = campaigns.every(item => !item.image || imageStates[item.image.id] === true);
  if (published) return <Notice>تغییرات در کاتالوگ منتشر شد. صفحه کاتالوگ را بازخوانی کنید.</Notice>;
  return <div className="quick-publish" aria-label="انتشار ساده کاتالوگ"><h2>نمایش تغییرات در کاتالوگ</h2>
    <p className="muted">مرحله بازاریابی: بررسی نسخه و تأیید انتشار. ذخیره‌های تأمین کالا به‌تنهایی وارد کاتالوگ نمی‌شوند.</p>
    <p>ابتدا نتیجه را همین‌جا ببینید؛ فقط با زدن «انتشار در کاتالوگ» نمایش سایت عوض می‌شود.</p>
    {focusCampaign && !focusCampaign.is_enabled && <Notice>«{focusCampaign.title}» غیرفعال ذخیره شده و نمایش داده نمی‌شود. برای نمایش، آن را ویرایش و گزینه نمایش را فعال کنید.</Notice>}
    {!preview && <button type="button" className="primary" disabled={mutation.disabled} onClick={prepare}>بررسی تغییرات برای نمایش</button>}
    {mutation.busy && <p role="status">در حال بررسی و آماده‌سازی؛ لطفاً صبر کنید…</p>}
    {preview && <div className="inset" aria-label="مرور تغییرات قبل از انتشار">
      <p><strong>{number(preview.data.products.length)} کالا · {number(preview.data.categories.length)} دسته · {number(preview.data.campaigns.length)} جشنواره و بنر</strong></p>
      <CreditPreview preview={preview} />
      <p className="issue">این تأیید، همه اطلاعات فعلیِ قابل‌نمایش کاتالوگ را منتشر می‌کند؛ فقط تغییر همین فرم نیست.</p>
      {!preview.source_current && <Notice error>اطلاعات بعد از بررسی تغییر کرده است؛ دوباره بررسی کنید. نسخه قدیمی منتشر نمی‌شود.</Notice>}
      {!focusMatches && <Notice error>تنظیم این جشنواره با آخرین ذخیره شما یکسان نیست؛ فرم را بازخوانی کنید. انتشار متوقف شد.</Notice>}
      {campaigns.map(item => <article className="publication-campaign" key={item.id}><h3>{item.title}</h3>
        {!!item.product_ids?.length && <p>{number(item.product_ids.length)} کالای قابل‌نمایش با تگ این جشنواره · سایر محصولات هم در کاتالوگ باقی می‌مانند.</p>}
        {item.image && <SnapshotCampaignImage version={preview.snapshot.version} id={item.image.id} title={item.title} onReady={imageState} />}
        <p className="muted">{item.placement === 'banner' ? 'بنر تصویری' : 'نوار جشنواره'} · شروع: {date(item.starts_at)} · پایان: {date(item.ends_at)}</p></article>)}
      <details><summary>مشاهده نمونه محصولات و قیمت‌ها</summary><ul>{preview.data.products.slice(0, 20).map(item => <li key={item.id}><bdi>{item.sku}</bdi> · {item.name} · {formatMoney(item.price_rial)} ریال · {item.availability_status}</li>)}</ul></details>
      {preview.snapshot.is_current ? <Notice>همین اطلاعات اکنون در کاتالوگ نمایش داده می‌شود.</Notice> : <div className="gallery-controls">
        <button type="button" className="primary" disabled={mutation.disabled || !preview.source_current || !focusMatches || !imagesReady} onClick={publish}>انتشار در کاتالوگ</button>
        <button type="button" className="secondary" disabled={mutation.disabled} onClick={() => setReady(null)}>فعلاً منتشر نکن</button>
      </div>}
    </div>}
    {mutation.error && <Notice error>{mutation.error}</Notice>}
    {mutation.uncertain && <><p>قبل از تلاش دوباره، وضعیت را از سرور بازخوانی کنید؛ درخواست قبلی خودکار تکرار نمی‌شود.</p><button type="button" className="secondary" onClick={() => window.location.reload()}>بازخوانی وضعیت انتشار</button></>}
  </div>;
}

function SnapshotCampaignImage({ version, id, title, onReady }: { version: string; id: string; title: string; onReady: (id: string, loaded: boolean) => void }) {
  const [src, setSrc] = useState(''), [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); let reader: FileReader | null = null;
    setSrc(''); setError(false); onReady(id, false);
    requestBlob(`${base}/${version}/media/${id}/thumb.webp`, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      if (blob.type !== 'image/webp' || !blob.size || blob.size > 512 * 1024) throw new Error('تصویر پیش‌نمایش معتبر نیست.');
      reader = new FileReader(); reader.onload = () => { if (!controller.signal.aborted && typeof reader?.result === 'string') setSrc(reader.result); };
      reader.onerror = () => { if (!controller.signal.aborted) setError(true); }; reader.readAsDataURL(blob);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => { controller.abort(); if (reader?.readyState === FileReader.LOADING) reader.abort(); };
  }, [version, id, onReady]);
  return src ? <img className="publication-banner-image" src={src} alt={`تصویر آماده انتشار ${title}`} onLoad={() => onReady(id, true)} onError={() => { setError(true); setSrc(''); onReady(id, false); }} />
    : <p role={error ? 'alert' : 'status'}>{error ? 'تصویر پیش‌نمایش دریافت نشد؛ قبل از انتشار وضعیت تصویر را بررسی کنید.' : 'دریافت تصویر آماده انتشار…'}</p>;
}

export function Publication() {
  const [epoch, setEpoch] = useState(0), [offset, setOffset] = useState(0), [state, setState] = useState<State | null>(null);
  const [error, setError] = useState(''), [saved, setSaved] = useState(''), [selected, setSelected] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null), [previewError, setPreviewError] = useState(''), [previewLoading, setPreviewLoading] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); setState(null); setError('');
    Promise.all([request<{ items: Snapshot[]; total: number }>(`${base}?offset=${offset}&limit=25`, { signal: controller.signal }),
      request<Pointer | null>(`${base}/current`, { signal: controller.signal }), request<Pointer | null>(`${base}/previous`, { signal: controller.signal })])
      .then(([page, current, previous]) => {
        if (!Array.isArray(page.items) || !Number.isSafeInteger(page.total) || page.total < page.items.length || page.items.length > 25) throw new Error('فهرست نسخه‌ها کامل نیست.');
        const result = { items: page.items.map(snapshot), total: page.total, current: pointer(current), previous: pointer(previous) };
        if (!controller.signal.aborted) setState(result);
      }).catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, [epoch, offset]);
  useEffect(() => {
    const controller = new AbortController(); setPreview(null); setPreviewError(''); setPreviewLoading(Boolean(selected));
    if (selected) request<Preview>(`${base}/${encodeURIComponent(selected)}/preview`, { signal: controller.signal })
      .then(value => { const result = checkedPreview(value, selected); if (!controller.signal.aborted) setPreview(result); })
      .catch(error => { if (!controller.signal.aborted) setPreviewError(message(error)); })
      .finally(() => { if (!controller.signal.aborted) setPreviewLoading(false); });
    return () => controller.abort();
  }, [selected, epoch]);
  function reload() { setEpoch(value => value + 1); }
  function done(label: string, item?: Snapshot) { setSaved(label); if (item) setSelected(item.version); reload(); }
  return <><header className="page-heading"><span className="eyebrow">به‌روزرسانی نمایش سایت</span><h1>بررسی و انتشار کاتالوگ</h1><p>تغییرات را ببینید و با یک تأیید در کاتالوگ نمایش دهید؛ ساخت و نگهداری نسخه‌ها خودکار انجام می‌شود.</p></header>
    <section className="panel"><QuickPublish onPublished={reload} /></section>
    <details className="panel publication-advanced"><summary>تاریخچه، بازگشت و تنظیمات پیشرفته انتشار</summary>
    <section className="panel"><div className="section-heading"><h2>وضعیت انتشار</h2><button className="secondary" onClick={reload}>بازخوانی وضعیت نسخه‌ها</button></div>
      {!state && !error && <Busy />}{error && <Notice error>{error}</Notice>}{saved && <Notice>{saved}</Notice>}
      {state && <><p>نسخه فعال: {state.current ? <bdi className="code">{state.current.version.slice(0, 19)}</bdi> : 'هنوز نسخه‌ای منتشر نشده است.'}</p>
        {state.previous && <p>نسخه سالم قبلی: <bdi className="code">{state.previous.version.slice(0, 19)}</bdi> <button className="secondary" onClick={() => setSelected(state.previous!.version)}>بررسی نسخه قبلی برای بازگشت</button></p>}
        <PublicationActions key={epoch} state={state} preview={preview?.snapshot.version === selected && !previewLoading ? preview : null} done={done} reload={reload} />
        <div className="account-list">{state.items.map(item => <button className={`account ${selected === item.version ? 'selected' : ''}`} key={item.id} onClick={() => setSelected(item.version)}><span><bdi className="code">{item.version.slice(0, 19)}</bdi><small>{date(item.created_at)}</small></span><span>{item.is_current ? 'نسخه فعال' : stateLabel[item.state]} · {number(item.product_count)} کالا</span></button>)}</div>
        {!state.items.length && <p className="muted">هنوز نسخه‌ای آماده نشده است.</p>}<Pagination offset={offset} limit={25} total={state.total} onChange={setOffset} /></>}
    </section>
    {previewLoading && <Busy />}{previewError && <Notice error>{previewError}</Notice>}
    {preview && preview.snapshot.version === selected && !previewLoading && <section className="panel" aria-label="پیش‌نمایش نسخه آماده"><h2>پیش‌نمایش نسخه انتخاب‌شده</h2><p className="code"><bdi>{preview.snapshot.version}</bdi></p>
      <p>{number(preview.data.products.length)} کالا، {number(preview.data.categories.length)} دسته و {number(preview.data.campaigns.length)} جشنواره</p>
      <CreditPreview preview={preview} />
      {!preview.source_current && <Notice error>اطلاعات محصولات یا قیمت‌ها پس از آماده‌سازی تغییر کرده است؛ برای انتشار عادی نسخه تازه بسازید. بازگشت به نسخه سالم قبلی فقط با تأیید جداگانه ممکن است.</Notice>}
      <p className="muted">۲۰ کالای اول نسخه برای بررسی سریع؛ موجودی کل ستاد و اطلاعات داخلی در داده عمومی نیستند.</p>
      <div className="table-scroll"><table><thead><tr><th>کد و نام</th><th>دسته</th><th>قیمت ریال</th><th>وضعیت</th><th>تصاویر</th></tr></thead><tbody>{preview.data.products.slice(0, 20).map(item => <tr key={item.id}><td><bdi>{item.sku}</bdi> · {item.name}</td><td>{item.category_path.join(' / ')}</td><td>{formatMoney(item.price_rial)}</td><td>{item.availability_status}</td><td>{number(item.images.length)}</td></tr>)}</tbody></table></div>
      {preview.data.products.filter(item => item.video).slice(0, 20).map(item =>
        <PreviewVideo key={`${selected}/${item.id}`} version={selected} id={item.video!.id} name={item.name} />)}
    </section>}</details>
  </>;
}

function PreviewVideo({ version, id, name }: { version: string; id: string; name: string }) {
  const [open, setOpen] = useState(false);
  return <div className="confirmation">
    <button type="button" className="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'بستن پیش‌نمایش ویدئو' : `پیش‌نمایش ویدئوی ${name}`}
    </button>
    {open && <video className="private-video-player" controls playsInline preload="metadata"
      aria-label={`ویدئوی خصوصی ${name}`} src={snapshotVideoUrl(version, id, 'main.mp4')}
      poster={snapshotVideoUrl(version, id, 'poster.webp')} />}
  </div>;
}

function PublicationActions({ state, preview, done, reload }: { state: State; preview: Preview | null; done: (label: string, item?: Snapshot) => void; reload: () => void }) {
  const mutation = useCatalogWrite();
  const [prepareConfirmed, setPrepareConfirmed] = useState(false), [allowEmpty, setAllowEmpty] = useState(false);
  const [publishConfirmed, setPublishConfirmed] = useState(false), [rollbackConfirmed, setRollbackConfirmed] = useState(false), [reconcileConfirmed, setReconcileConfirmed] = useState(false);
  useEffect(() => { setPublishConfirmed(false); setRollbackConfirmed(false); }, [preview?.snapshot.version, state.current?.revision, state.previous?.revision]);
  async function prepare() {
    if (!prepareConfirmed) return;
    const result = await mutation.run(async () => snapshot(await request<Snapshot>(`${base}/prepare`, { method: 'POST', json: { confirmed: true, allow_empty_catalog: allowEmpty } })));
    if (result) done('نسخه فقط آماده شد و منتشر نشده است؛ پیش‌نمایش را بررسی کنید.', result);
  }
  async function activate() {
    if (!publishConfirmed || !preview || !preview.source_current) return;
    const result = await mutation.run(async () => snapshot(await request<Snapshot>(`${base}/${encodeURIComponent(preview.snapshot.version)}/activate`, { method: 'POST', json: { expected_current_revision: state.current?.revision ?? null, confirmed: true } })));
    if (result) done('نسخه انتخاب‌شده فعال شد.', result);
  }
  async function rollback() {
    if (!rollbackConfirmed || !state.current || !state.previous || preview?.snapshot.version !== state.previous.version) return;
    const result = await mutation.run(async () => snapshot(await request<Snapshot>(`${base}/rollback`, { method: 'POST', json: { expected_current_revision: state.current!.revision, confirmed: true } })));
    if (result) done('کاتالوگ به نسخه سالم قبلی برگشت؛ داده‌های مدیریت تغییر نکردند.', result);
  }
  async function reconcile() {
    if (!reconcileConfirmed) return;
    const result = await mutation.run(() => request(`${base}/reconcile`, { method: 'POST', json: { confirmed: true } }));
    if (result) done('وضعیت دیتابیس و فایل انتشار تطبیق داده شد؛ نسخه عمومی در این عملیات تغییر نمی‌کند.');
  }
  return <><fieldset disabled={mutation.disabled}><div className="inset"><h3>۱. آماده‌سازی بدون انتشار</h3><label className="check"><input type="checkbox" checked={prepareConfirmed} onChange={event => setPrepareConfirmed(event.target.checked)} />ساخت یک نسخه آماده از اطلاعات فعلی را تأیید می‌کنم.</label>
      <label className="check"><input type="checkbox" checked={allowEmpty} onChange={event => { setAllowEmpty(event.target.checked); setPrepareConfirmed(false); }} />ساخت نسخه خالی هم مجاز باشد؛ فقط برای تخلیه عمدی کاتالوگ</label><button className="secondary" disabled={!prepareConfirmed} onClick={prepare}>ساخت نسخه آماده؛ بدون انتشار</button></div>
    {preview && <div className="confirmation"><h3>۲. تأیید پیش‌نمایش و فعال‌سازی</h3><p>نسخه مورد تأیید: <bdi className="code">{preview.snapshot.version.slice(0, 19)}</bdi>. تغییرات بعدی محصولات، خودکار وارد این نسخه نمی‌شوند.</p>
      <label className="check"><input type="checkbox" checked={publishConfirmed} disabled={!preview.source_current || preview.snapshot.is_current} onChange={event => setPublishConfirmed(event.target.checked)} />پیش‌نمایش همین نسخه را بررسی کرده‌ام و فعال‌سازی آن را تأیید می‌کنم.</label><button className="primary" disabled={!publishConfirmed || !preview.source_current || preview.snapshot.is_current} onClick={activate}>فعال‌سازی همین نسخه تأییدشده</button></div>}
    {state.previous && preview?.snapshot.version === state.previous.version && <div className="confirmation"><h3>بازگشت به نسخه سالم قبلی</h3><p>قیمت و موجودی عمومی به اطلاعات همین نسخه برمی‌گردند؛ اطلاعات جدید پنل و PostgreSQL پاک یا بازنویسی نمی‌شوند.</p><label className="check"><input type="checkbox" checked={rollbackConfirmed} onChange={event => setRollbackConfirmed(event.target.checked)} />بازگشت عمومی به نسخه سالم قبلی را پس از بررسی تأیید می‌کنم.</label><button className="danger" disabled={!rollbackConfirmed} onClick={rollback}>بازگشت کاتالوگ به نسخه قبلی</button></div>}
    <details><summary>تطبیق وضعیت پس از قطع عملیات انتشار</summary><p>اگر ثبت نهایی انتشار قطع شد، این عملیات نتیجه فایل و دیتابیس را تطبیق می‌دهد؛ نسخه عمومی را عوض نمی‌کند.</p><label className="check"><input type="checkbox" checked={reconcileConfirmed} onChange={event => setReconcileConfirmed(event.target.checked)} />تطبیق وضعیت انتشار را تأیید می‌کنم.</label><button className="secondary" disabled={!reconcileConfirmed} onClick={reconcile}>تطبیق وضعیت</button></details>
  </fieldset>{mutation.busy && <Busy />}{mutation.error && <Notice error>{mutation.error}</Notice>}{mutation.uncertain && <button className="secondary" onClick={reload}>بازخوانی وضعیت و بررسی نتیجه؛ بدون تکرار عملیات</button>}</>;
}
