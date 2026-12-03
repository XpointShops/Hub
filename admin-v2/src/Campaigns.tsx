import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { SessionData } from '@xpoint/catalog-client';
import { message, request } from './api';
import { campaign, campaignPage, tehranInput, tehranUTC } from './campaign-model';
import type { Campaign } from './campaign-model';
import { useCatalogWrite } from './catalog-hooks';
import { useContentRead } from './content-hooks';
import { mediaAsset } from './content-model';
import { ImageUpload, MediaPicker, MediaThumbnail } from './Media';
import { can } from './catalog-model';
import { QuickPublish } from './Publication';
import { Busy, Notice, Pagination, date } from './ui';
import { confirmDiscard, useUnsavedChanges } from './form-safety';
import { ToolBoundary } from './ToolBoundary';
import { CampaignProducts } from './CampaignProducts';
import { CreditPartners } from './CreditPartners';
const CampaignCalendar = lazy(() => import('./CampaignCalendar'));

const labels = { disabled: 'غیرفعال', scheduled: 'زمان‌بندی‌شده', active: 'فعال در تنظیمات', ended: 'پایان‌یافته' };
export function Campaigns({ session }: { session: SessionData }) {
  const [section, setSection] = useState('campaigns');
  return <><nav className="actions content-management-tabs" aria-label="محتوای سایت"><button type="button" aria-pressed={section === 'campaigns'} onClick={() => { if (section !== 'campaigns' && confirmDiscard()) setSection('campaigns'); }}>جشنواره‌ها و بنرها</button><button type="button" aria-pressed={section === 'credit'} onClick={() => { if (section !== 'credit' && confirmDiscard()) setSection('credit'); }}>لندتک‌های ما</button></nav>{section === 'credit' ? <CreditPartners session={session} /> : <FestivalCampaigns session={session} />}</>;
}

function FestivalCampaigns({ session }: { session: SessionData }) {
  const [query, setQuery] = useState(''), [search, setSearch] = useState(''), [offset, setOffset] = useState(0), [epoch, setEpoch] = useState(0);
  const [selected, setSelected] = useState<Campaign | null>(null), [editing, setEditing] = useState(false), [saved, setSaved] = useState('');
  const [savedCampaign, setSavedCampaign] = useState<Campaign | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const remote = useContentRead(`/admin/campaigns?${new URLSearchParams({ q: search, offset: String(offset), limit: '12' })}`, campaignPage);
  function refresh() { setEditing(false); setSelected(null); remote.reload(); setEpoch(value => value + 1); }
  return <><header className="page-heading"><span className="eyebrow">اطلاع‌رسانی کاتالوگ</span><h1>جشنواره‌ها و بنرها</h1><p>زمان‌بندی، متن، دکمه و تصویر را اینجا تنظیم کنید. نمایش در سایت فقط پس از انتشار نسخه تأییدشده انجام می‌شود.</p></header>
    {saved && !editing && <Notice>{saved}</Notice>}
    {!editing && savedCampaign && can(session, 'catalog.publish') && <section className="panel"><QuickPublish key={savedCampaign.revision} focusCampaign={savedCampaign} /></section>}
    {!editing && <section className="panel"><div className="section-heading"><h2>بنرها و جشنواره‌های ثبت‌شده</h2><div className="gallery-controls"><button className="primary" onClick={() => { setSelected(null); setEditing(true); setEpoch(value => value + 1); }}>افزودن بنر یا جشنواره</button><button className="secondary" onClick={refresh}>بازخوانی فهرست</button></div></div>
      <form className="inline-search" onSubmit={event => { event.preventDefault(); refresh(); setOffset(0); setSearch(query); }}><label>جست‌وجوی عنوان<input maxLength={160} value={query} onChange={event => setQuery(event.target.value)} /></label><button className="secondary">جست‌وجو</button></form>
      <details open={calendarOpen} onToggle={event => setCalendarOpen(event.currentTarget.open)}><summary>تقویم و هم‌پوشانی زمان‌بندی‌ها</summary>
        {calendarOpen && <ToolBoundary fallback={<Notice error>تقویم بارگذاری نشد؛ فهرست اصلی در دسترس است.</Notice>}><Suspense fallback={<Busy />}><CampaignCalendar onChoose={row => { if (confirmDiscard()) { setSelected(row); setEditing(true); setEpoch(value => value + 1); } }} /></Suspense></ToolBoundary>}
      </details>{remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}
      {remote.data && <><div className="account-list">{remote.data.items.map(row => <button key={row.id} className={`account ${selected?.id === row.id ? 'selected' : ''}`} onClick={() => { setSelected(row); setEditing(true); setEpoch(value => value + 1); }}><span>{row.title}<small>{row.placement === 'banner' ? 'بنر تصویری' : 'نوار جشنواره'} · {labels[row.state]}</small></span><span>شروع: {date(row.starts_at)}<small>پایان: {date(row.ends_at)}</small></span></button>)}</div>
        {!remote.data.items.length && <Notice>هنوز جشنواره‌ای ثبت نشده است.</Notice>}<Pagination offset={offset} limit={12} total={remote.data.total} onChange={value => { refresh(); setOffset(value); }} /></>}
    </section>}{!editing && !savedCampaign && can(session, 'catalog.publish') && <section className="panel"><QuickPublish key="current" /></section>}
    {editing && <CampaignEditor key={`${selected?.id ?? 'new'}:${epoch}`} original={selected} uploadAllowed={can(session, 'media.manage')} close={() => setEditing(false)} onSaved={row => { setSaved(`«${row.title}» ذخیره شد؛ هنوز کاتالوگ تغییر نکرده است.`); setSavedCampaign(row); refresh(); }} refresh={refresh} />}
    {!editing && savedCampaign && !can(session, 'catalog.publish') && <Notice>تنظیمات ذخیره شد؛ مدیر دارای دسترسی انتشار باید نمایش در کاتالوگ را تأیید کند.</Notice>}
  </>;
}

function CampaignImage({ id }: { id: string }) {
  const remote = useContentRead(`/admin/media/${encodeURIComponent(id)}`, mediaAsset);
  return <>{remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}{remote.data && <MediaThumbnail asset={remote.data} variant="main" />}</>;
}

function CampaignEditor({ original, uploadAllowed, close, onSaved, refresh }: { original: Campaign | null; uploadAllowed: boolean; close: () => void; onSaved: (row: Campaign) => void; refresh: () => void }) {
  const mutation = useCatalogWrite();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, []);
  const [title, setTitle] = useState(original?.title ?? ''), [description, setDescription] = useState(original?.description ?? '');
  const [ctaText, setCtaText] = useState(original?.cta_text ?? ''), [ctaUrl, setCtaUrl] = useState(original?.cta_url ?? '/#products');
  const [placement, setPlacement] = useState<Campaign['placement'] | ''>(original?.placement ?? ''), [enabled, setEnabled] = useState(original?.is_enabled ?? false);
  const [starts, setStarts] = useState(tehranInput(original?.starts_at ?? null)), [ends, setEnds] = useState(tehranInput(original?.ends_at ?? null));
  const [mediaId, setMediaId] = useState(original?.media_id ?? null), [picker, setPicker] = useState(false), [error, setError] = useState('');
  const [previewSize, setPreviewSize] = useState('desktop');
  const [target, setTarget] = useState(original?.product_ids?.length ? 'products' : 'link');
  const [productIds, setProductIds] = useState<string[]>(original?.product_ids ?? []);
  useUnsavedChanges(title !== (original?.title ?? '') || description !== (original?.description ?? '') || ctaText !== (original?.cta_text ?? '') || ctaUrl !== (original?.cta_url ?? '/#products') || placement !== (original?.placement ?? '') || enabled !== (original?.is_enabled ?? false) || starts !== tehranInput(original?.starts_at ?? null) || ends !== tehranInput(original?.ends_at ?? null) || mediaId !== (original?.media_id ?? null) || target !== (original?.product_ids?.length ? 'products' : 'link') || JSON.stringify([...productIds].sort()) !== JSON.stringify([...(original?.product_ids ?? [])].sort()));
  async function save(event: FormEvent) {
    event.preventDefault(); setError('');
    let values;
    try {
      if (!placement) throw new Error('ابتدا بنر تصویری یا نوار جشنواره را انتخاب کنید.');
      if (target === 'products' && !productIds.length) throw new Error('حداقل یک محصول برای جشنواره انتخاب کنید.');
      values = { title: title.trim(), description: description.trim() || null, cta_text: ctaText.trim() || null, cta_url: target === 'products' ? null : ctaUrl.trim() || null, product_ids: target === 'products' ? [...productIds].sort() : [], placement, is_enabled: enabled, media_id: mediaId, starts_at: tehranUTC(starts), ends_at: tehranUTC(ends), confirmed: true };
      if (!values.title) throw new Error('عنوان جشنواره را وارد کنید.');
      if (values.starts_at && values.ends_at && values.ends_at <= values.starts_at) throw new Error('پایان باید بعد از شروع باشد.');
      if (enabled && placement === 'banner' && !mediaId) throw new Error('برای بنر فعال، تصویر را انتخاب کنید.');
    } catch (error) { setError(message(error)); return; }
    const result = await mutation.run(async () => campaign(await request<unknown>(original ? `/admin/campaigns/${encodeURIComponent(original.id)}` : '/admin/campaigns', { method: original ? 'PATCH' : 'POST', json: { ...values, ...(original ? { expected_revision: original.revision } : {}) } })));
    if (result) onSaved(result);
  }
  const mediaLabel = placement === 'banner' ? 'عکس بنر' : 'عکس جشنواره';
  return <section className="panel" aria-label="ویرایش جشنواره"><div className="section-heading"><h2 className="campaign-editor-heading" ref={heading} tabIndex={-1}>{original ? `ویرایش «${original.title}»` : 'چه چیزی می‌خواهید نمایش دهید؟'}</h2><button className="secondary" disabled={mutation.busy} onClick={() => { if (confirmDiscard()) close(); }}>بستن ویرایشگر</button></div>
    <div className="campaign-type-choices" role="group" aria-label="نوع محتوای جدید">
      <button type="button" aria-label="بنر تصویری" aria-pressed={placement === 'banner'} disabled={mutation.disabled} onClick={() => setPlacement('banner')}><strong>بنر تصویری</strong><span>عکس بزرگ در بالای کاتالوگ، با لینک دلخواه</span></button>
      <button type="button" aria-label="نوار جشنواره" aria-pressed={placement === 'festival'} disabled={mutation.disabled} onClick={() => setPlacement('festival')}><strong>نوار جشنواره</strong><span>عنوان، توضیح و دکمه در نوار اطلاع‌رسانی</span></button>
    </div>
    {!placement && <p className="campaign-next-step">اول نوع نمایش را انتخاب کنید؛ سپس عکس و تنظیمات همان بخش باز می‌شود.</p>}
    {placement && <><div className="inset"><h3>{placement === 'banner' ? 'تصویر بنر' : 'تصویر جشنواره؛ اختیاری'}</h3>
      {uploadAllowed ? <ImageUpload mutation={mutation} label={mediaLabel} buttonLabel={`آپلود و انتخاب ${mediaLabel}`} onUploaded={asset => { setMediaId(asset.id); setPicker(false); }} /> : <p className="muted">برای این حساب، انتخاب از کتابخانه ممکن است؛ آپلود عکس تازه به دسترسی رسانه نیاز دارد.</p>}
      {mediaId && <button type="button" className="danger" disabled={mutation.disabled} onClick={() => setMediaId(null)}>برداشتن تصویر از جشنواره</button>}
      <button type="button" className="secondary" disabled={mutation.disabled} onClick={() => setPicker(!picker)}>{picker ? 'بستن کتابخانه تصاویر' : 'انتخاب تصویر از کتابخانه'}</button>
      {picker && <MediaPicker purpose="campaign" selected={mediaId ? [mediaId] : []} disabled={mutation.disabled} onChoose={asset => { setMediaId(asset.id); setPicker(false); }} />}
    </div>
    <section className={`campaign-live-preview preview-${previewSize}`} aria-label="پیش‌نمایش زنده محتوا"><div className="section-heading"><h3>پیش‌نمایش؛ هنوز منتشر نشده</h3><div className="gallery-controls" role="group" aria-label="اندازه پیش‌نمایش">
      <button type="button" className="secondary" aria-pressed={previewSize === 'desktop'} onClick={() => setPreviewSize('desktop')}>رایانه</button><button type="button" className="secondary" aria-pressed={previewSize === 'mobile'} onClick={() => setPreviewSize('mobile')}>گوشی</button></div></div>
      <div className={`campaign-preview-frame ${placement}`}>
        {mediaId ? <CampaignImage id={mediaId} /> : placement === 'banner' && <p>عکس بنر را آپلود یا انتخاب کنید.</p>}
        {placement === 'festival' && <div className="festival-preview-copy"><strong>{title || 'عنوان جشنواره'}</strong><p>{description}</p></div>}
      </div><small>نمایش تقریبی قاب؛ برای دیدن نتیجه نهایی، پس از ذخیره پیش‌نمایش انتشار را بررسی کنید.</small>
    </section>
    <form onSubmit={save}><fieldset disabled={mutation.disabled}>
      <label>عنوان<input maxLength={250} required value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label>توضیحات<textarea maxLength={20000} value={description} onChange={event => setDescription(event.target.value)} /></label>
      <label>مقصد کلیک روی بنر یا جشنواره<select value={target} onChange={event => setTarget(event.target.value)}><option value="link">لینک دلخواه</option><option value="products">محصولات جشنواره</option></select></label>
      {target === 'products' && <CampaignProducts campaignId={original?.id} selected={productIds} onChange={setProductIds} disabled={mutation.disabled} />}
      <details className="campaign-options"><summary>لینک و زمان‌بندی؛ اختیاری</summary><div className="editor-layout"><label>متن دکمه<input maxLength={120} placeholder={target === 'products' ? 'مشاهده محصولات جشنواره' : ''} value={ctaText} onChange={event => setCtaText(event.target.value)} /></label>{target === 'link' && <label>لینک دکمه<input dir="ltr" maxLength={1000} value={ctaUrl} onChange={event => setCtaUrl(event.target.value)} /></label>}</div>
      {target === 'link' && <p className="muted">لینک باید HTTPS یا مسیر داخلی مانند /#products باشد؛ کد HTML و آدرس فایل پذیرفته نمی‌شود.</p>}
      <div className="editor-layout"><label>شروع به وقت تهران<input type="datetime-local" value={starts} onChange={event => setStarts(event.target.value)} /></label><label>پایان به وقت تهران<input type="datetime-local" value={ends} onChange={event => setEnds(event.target.value)} /></label></div>
      <p className="muted">زمان خالی یعنی بدون محدودیت همان بازه. ساعت تهران مستقل از منطقه زمانی رایانه محاسبه می‌شود.</p></details>
      <label className="check"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />نمایش این جشنواره در کاتالوگ فعال باشد.</label>
    </fieldset><div className="confirmation sticky-save"><p>با ذخیره، تنظیمات و تصویر انتخاب‌شده ثبت می‌شوند. بعد، همین‌جا نمایش در کاتالوگ را بررسی و تأیید کنید.</p><button className="primary" disabled={mutation.disabled}>{placement === 'banner' ? 'ذخیره بنر' : 'ذخیره جشنواره'}</button></div></form></>}
    {error && <Notice error>{error}</Notice>}{mutation.error && <Notice error>{mutation.error}</Notice>}{mutation.uncertain && <button className="secondary" onClick={() => { if (confirmDiscard()) refresh(); }}>بازخوانی نتیجه از سرور</button>}
  </section>;
}
