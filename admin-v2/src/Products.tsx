import { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { schemaResolver } from './form-validation';
import { inventoryFormSchema, priceFormSchema } from './product-form-schema';
import type { InventoryFields, PriceFields } from './product-form-schema';
import { confirmDiscard, navigateAfterSave, useUnsavedChanges } from './form-safety';
import type { FormEvent } from 'react';
import type { SessionData } from '@xpoint/catalog-client';
import { message, request } from './api';
import { Busy, Notice, Pagination, Value, date, number, useRemote } from './ui';
import { useCatalogWrite, useReferences } from './catalog-hooks';
import { CategoryPicker } from './CategoryPicker';
import { ProductMedia } from './Media';
import { ProductTable } from './ProductTable';
import { ExcelDownload } from './ExcelDownload';
import { DescriptionEditor } from './DescriptionEditor';
import { DESCRIPTION_LIMIT } from './description-text';
import { QuickPublish } from './Publication';
import { BulkProductTags, ProductTagEditor } from './Tags';
import { tehranToday } from './import-options';
import { can, changedFields, formatMoney, integerText, largePriceChange, moneyRial, quantity, visibilityLabels } from './catalog-model';
import type { Brand, Category, InventoryEvent, Page, Price, Product, ProductSummary, Visibility } from './catalog-model';

type Metadata = Record<string, unknown>;
const available = ['موجود', 'ناموجود', 'عدم نمایش'] as const;
const initialFilters = { q: '', category_id: '', brand_id: '', availability: '', archived: 'active', visibility: 'all',
  missing_price: false, missing_images: false, latest_import: false, updated_since: '' };
const quickViews: { label: string; changes: Partial<typeof initialFilters> }[] = [
  { label: 'همه کالاها', changes: {} }, { label: 'موجود', changes: { availability: 'موجود' } },
  { label: 'ناموجود', changes: { availability: 'ناموجود' } }, { label: 'بدون قیمت', changes: { missing_price: true } },
  { label: 'بدون تصویر', changes: { missing_images: true } }, { label: 'پنهان و پیش‌نویس', changes: { visibility: 'hidden' } },
];
const endpoint = (id: string) => `/admin/products/${encodeURIComponent(id)}`;
const publicationNote = 'ذخیره در نسخه جدید انجام می‌شود؛ انتشار عمومی، عملیات جداگانه است.';
const businessDay = (value: string | null) => value ? new Intl.DateTimeFormat('fa-IR', {
  dateStyle: 'medium', timeZone: 'Asia/Tehran',
}).format(new Date(`${value}T12:00:00+03:30`)) : 'ثبت نشده';

export function Products({ session }: { session: SessionData }) {
  const [form, setForm] = useState(initialFilters), [filters, setFilters] = useState(initialFilters);
  const [offset, setOffset] = useState(0), [selection, setSelection] = useState<Map<string, ProductSummary>>(new Map());
  const [warning, setWarning] = useState('');
  const [quickId, setQuickId] = useState<string | null>(null);
  const brands = useReferences<Brand>('brands'), categories = useReferences<Category>('categories');
  const query = new URLSearchParams({ offset: String(offset), limit: '25' });
  for (const [key, value] of Object.entries(filters)) if (value !== '' && value !== false)
    query.set(key, key === 'updated_since' ? `${value}T00:00:00+03:30` : String(value));
  const remote = useRemote<Page<ProductSummary>>(`/admin/products?${query}`);
  const manage = can(session, 'products.manage');
  const [bulkEpoch, setBulkEpoch] = useState(0);
  function reload() { setSelection(new Map()); setBulkEpoch(value => value + 1); remote.reload(); }
  function select(items: ProductSummary[], checked: boolean) {
    if (!confirmDiscard()) return;
    setWarning('');
    const next = new Map(selection);
    for (const item of items) checked ? next.set(item.id, item) : next.delete(item.id);
    if (next.size > 100) { setWarning('در هر نوبت حداکثر ۱۰۰ کالا انتخاب کنید.'); return; }
    setSelection(next);
  }
  const rows = remote.data?.items ?? [];
  function applyFilters(event: FormEvent) { event.preventDefault(); if (!confirmDiscard()) return; setOffset(0); setSelection(new Map()); setBulkEpoch(value => value + 1); setFilters({ ...form }); }
  function quickView(changes: Partial<typeof initialFilters>) {
    if (!confirmDiscard()) return;
    const next = { ...initialFilters, q: form.q, ...changes };
    setForm(next); setFilters(next); setOffset(0); setSelection(new Map()); setBulkEpoch(value => value + 1);
  }
  return <><header className="page-heading"><span className="eyebrow">اطلاعات پایه و به‌روزرسانی روزانه</span><h1>مدیریت کالاها</h1><p>کالا را با کد، نام، برند یا مسیر دسته پیدا کنید؛ قیمت و موجودی از هم مستقل‌اند.</p></header>
    <section className="panel"><div className="section-heading"><h2>فهرست کالاها</h2><div className="actions"><button className="secondary" onClick={() => { if (confirmDiscard()) reload(); }}>بازخوانی فهرست کالاها</button>
      {manage && <a className="button-link primary" href="#/products/new">ساخت کالای جدید</a>}</div></div>
      <div className="quick-product-views" role="group" aria-label="فیلترهای سریع کالا">{quickViews.map(view => <button key={view.label} type="button" aria-pressed={Object.entries(initialFilters).every(([key, value]) => key === 'q' || filters[key as keyof typeof initialFilters] === (view.changes[key as keyof typeof initialFilters] ?? value))} onClick={() => quickView(view.changes)}>{view.label}</button>)}</div>
      <form onSubmit={applyFilters}><label>جست‌وجوی کالا<input value={form.q} maxLength={160} placeholder="کد، نام، برند یا دسته" onChange={event => setForm({ ...form, q: event.target.value })} /></label>
        <details className="advanced-filters"><summary>فیلترهای بیشتر؛ دسته، وضعیت، قیمت و آرشیو</summary><div className="form-grid">
        <label>برند فیلتر<select value={form.brand_id} onChange={event => setForm({ ...form, brand_id: event.target.value })} disabled={!brands.items}><option value="">همه برندها</option>{brands.items?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>وضعیت موجودی فیلتر<select value={form.availability} onChange={event => setForm({ ...form, availability: event.target.value })}><option value="">همه وضعیت‌ها</option>{available.map(value => <option key={value}>{value}</option>)}</select></label>
        <label>آرشیو<select value={form.archived} onChange={event => setForm({ ...form, archived: event.target.value })}><option value="active">غیرآرشیو</option><option value="archived">فقط آرشیوشده</option><option value="all">همه کالاها</option></select></label>
        <label>نمایش فیلتر<select value={form.visibility} onChange={event => setForm({ ...form, visibility: event.target.value })}><option value="all">همه حالت‌ها</option><option value="visible">آماده نمایش پس از انتشار</option><option value="hidden">پنهان / پیش‌نویس / آرشیو</option></select></label>
        <label>به‌روزشده از تاریخ (میلادی)<input type="date" value={form.updated_since} onChange={event => setForm({ ...form, updated_since: event.target.value })} /></label></div>
        {categories.items && <CategoryPicker categories={categories.items} value={form.category_id} prefix="فیلتر " includeDisabled onChange={category_id => setForm({ ...form, category_id })} />}
        <div className="filter-checks">{([['missing_price', 'بدون قیمت'], ['missing_images', 'بدون تصویر'], ['latest_import', 'واردشده در آخرین فایل اعمال‌شده']] as const).map(([key, label]) =>
          <label className="check" key={key}><input type="checkbox" checked={form[key]} onChange={event => setForm({ ...form, [key]: event.target.checked })} />{label}</label>)}</div></details>
        <div className="actions"><button type="submit" className="primary">اعمال فیلترها</button><button type="button" className="secondary" onClick={() => { setForm(initialFilters); setFilters(initialFilters); setOffset(0); setSelection(new Map()); }}>پاک‌کردن فیلترها</button></div>
      </form>
      {(brands.error || categories.error) && <Notice error>{brands.error || categories.error}<button className="secondary" onClick={() => { brands.reload(); categories.reload(); }}>بازخوانی برند و دسته‌ها</button></Notice>}
    </section>
    {warning && <Notice error>{warning}</Notice>}
    {manage && selection.size > 0 && brands.items && categories.items && <BulkEditor key={bulkEpoch} selected={[...selection.values()]} brands={brands.items} categories={categories.items}
      onDone={reload} onClear={() => { setSelection(new Map()); setBulkEpoch(value => value + 1); }} />}
    <section className="panel" aria-label="نتیجه فهرست کالاها">{remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}
      {remote.data && <><p className="muted">{number(remote.data.total)} کالا مطابق فیلترها · موجودی کل فقط در پنل مدیریت است.</p>
        <div className="actions"><ExcelDownload items={rows} scope="همین صفحه" />{manage && selection.size > 0 && <ExcelDownload items={[...selection.values()]} scope={`${number(selection.size)} کالای انتخاب‌شده`} />}</div>
        {rows.length > 0 && <p className="mobile-product-hint muted">برای ویرایش، نام کالا را انتخاب کنید.</p>}
        {!rows.length ? <Notice>کالایی مطابق این فیلترها پیدا نشد؛ فیلترها را تغییر دهید یا کالای جدید بسازید.</Notice> : <ProductTable rows={rows} session={session} selection={selection} select={select} quick={setQuickId} offset={offset} total={remote.data.total} />}
        <Pagination offset={offset} limit={25} total={remote.data.total} onChange={setOffset} /></>}
    </section>{quickId && <QuickProductEditor id={quickId} session={session} onClose={changed => { setQuickId(null); if (changed) reload(); }} />}</>;
}

function QuickProductEditor({ id, session, onClose }: { id: string; session: SessionData; onClose: (changed: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const remote = useRemote<Product>(endpoint(id));
  const [product, setProduct] = useState<Product | null>(null), [saved, setSaved] = useState('');
  const [kind, setKind] = useState<'price' | 'inventory'>(can(session, 'imports.prices') ? 'price' : 'inventory');
  const changed = useRef(false);
  const mutation = useCatalogWrite();
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  useEffect(() => { if (remote.data) setProduct(remote.data); }, [remote.data]);
  function close() { if (!mutation.busy && confirmDiscard()) onClose(changed.current); }
  async function save(part: 'price' | 'inventory', body: Metadata) {
    if (!product) return;
    const result = await mutation.run(() => request<Product>(`${endpoint(id)}/${part}`, { method: 'POST', json: { ...body, expected_revision: product.revision } }));
    if (result) { changed.current = true; setProduct(result); setSaved(part === 'price' ? 'قیمت روز ثبت شد؛ موجودی تغییر نکرد.' : 'موجودی ثبت شد؛ قیمت تغییر نکرد.'); }
  }
  return <dialog className="quick-editor-dialog" ref={dialog} aria-labelledby="quick-editor-title" onCancel={event => { event.preventDefault(); close(); }}>
    <header className="quick-editor-header"><div><h2 id="quick-editor-title">ویرایش سریع قیمت و موجودی</h2><p>{product?.name ?? 'دریافت پرونده تازه کالا…'}</p>{product && <bdi className="code">{product.sku}</bdi>}</div><button className="secondary" type="button" disabled={mutation.busy} onClick={close}>بستن ویرایش سریع</button></header>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}{mutation.error && <Notice error>{mutation.error}<button type="button" className="secondary" onClick={() => { if (confirmDiscard()) onClose(true); }}>بستن و بازخوانی فهرست</button></Notice>}
    {saved && <Notice>{saved} انتشار کاتالوگ جداگانه است.</Notice>}
    {product && product.archived_at && <Notice>این کالا آرشیوشده است؛ برای بازیابی، پرونده آن را باز کنید.</Notice>}
    {product && !product.archived_at && <><label className="quick-edit-kind">چه چیزی را تغییر می‌دهید؟<select value={kind} disabled={mutation.busy} onChange={event => { if (confirmDiscard()) setKind(event.target.value as 'price' | 'inventory'); }}>
      {can(session, 'imports.prices') && <option value="price">قیمت روز</option>}{can(session, 'imports.inventory') && <option value="inventory">موجودی و وضعیت</option>}
    </select></label><div key={`${product.revision}:${kind}`} className="quick-editor-forms">
      {kind === 'price' && can(session, 'imports.prices') && <PriceEditor product={product} disabled={mutation.disabled} onSave={body => save('price', body)} />}
      {kind === 'inventory' && can(session, 'imports.inventory') && <InventoryEditor product={product} disabled={mutation.disabled} onSave={body => save('inventory', body)} />}
    </div></>}
  </dialog>;
}

function displayState(product: ProductSummary) { return product.archived_at ? 'آرشیوشده' : product.is_draft ? 'پیش‌نویس' : product.public_visible ? 'آماده نمایش پس از انتشار' : 'پنهان'; }

function BulkEditor({ selected, brands, categories, onDone, onClear }: {
  selected: ProductSummary[]; brands: Brand[]; categories: Category[]; onDone: () => void; onClear: () => void;
}) {
  const mutation = useCatalogWrite();
  const [fields, setFields] = useState<string[]>([]), [brand, setBrand] = useState(''), [category, setCategory] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('hidden'), [description, setDescription] = useState(''), [draft, setDraft] = useState(true);
  const [confirmed, setConfirmed] = useState(false), [error, setError] = useState('');
  const [tagsOpen, setTagsOpen] = useState(false);
  useUnsavedChanges(fields.length > 0);
  const signature = selected.map(item => `${item.id}:${item.revision}`).join(',');
  useEffect(() => { setConfirmed(false); }, [signature, fields, brand, category, visibility, description, draft]);
  async function apply(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!fields.length || !confirmed) { setError('فیلد تغییر و تأیید انتخاب‌ها لازم است.'); return; }
    const values: Metadata = { brand_id: brand || null, category_id: category || null, description: description || null, visibility_override: visibility, is_draft: draft };
    const changes = Object.fromEntries(fields.map(key => [key, values[key]]));
    const result = await mutation.run(() => request<Product[]>('/admin/products/bulk', { method: 'PATCH', json: {
      items: selected.map(item => ({ id: item.id, expected_revision: item.revision })), changes, confirmed: true,
    } }));
    if (result) onDone();
  }
  return <section className="panel bulk-editor" aria-label="ویرایش گروهی کالاها"><h2>ویرایش {number(selected.length)} کالای انتخاب‌شده</h2>
    <details><summary>بررسی کدهای انتخاب‌شده</summary><ul className="selected-products">{selected.map(item => <li key={item.id}><bdi className="code">{item.sku}</bdi> — {item.name}</li>)}</ul></details>
    <form onSubmit={apply}><fieldset disabled={mutation.disabled}><div className="filter-checks">{([['brand_id', 'برند'], ['category_id', 'دسته‌بندی'], ['description', 'توضیحات'], ['visibility_override', 'قاعده نمایش'], ['is_draft', 'پیش‌نویس']] as const).map(([key, label]) =>
      <label className="check" key={key}><input type="checkbox" checked={fields.includes(key)} onChange={event => setFields(event.target.checked ? [...fields, key] : fields.filter(item => item !== key))} />تغییر {label}</label>)}</div>
      {fields.includes('brand_id') && <BrandSelect items={brands} value={brand} onChange={setBrand} />}
      {fields.includes('category_id') && <CategoryPicker categories={categories} value={category} onChange={setCategory} />}
      {fields.includes('description') && <label>توضیح مشترک؛ خالی یعنی پاک‌کردن<textarea rows={3} maxLength={20000} value={description} onChange={event => setDescription(event.target.value)} /></label>}
      {fields.includes('visibility_override') && <VisibilitySelect value={visibility} onChange={setVisibility} />}
      {fields.includes('is_draft') && <label className="check"><input type="checkbox" checked={draft} onChange={event => setDraft(event.target.checked)} />کالاهای انتخاب‌شده پیش‌نویس باشند</label>}
      <div className="confirmation"><p>فقط فیلدهای تیک‌خورده تغییر می‌کنند. تعارض حتی یک کالا، کل عملیات را متوقف می‌کند.</p><label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />کدهای انتخاب‌شده و تغییرات گروهی را تأیید می‌کنم.</label>
        <button type="submit" className="primary" disabled={!fields.length || !confirmed}>ذخیره گروهی تغییرات تأییدشده</button></div></fieldset></form>
    <details open={tagsOpen} onToggle={event => setTagsOpen(event.currentTarget.open)}><summary>برچسب‌گذاری گروهی کالاهای انتخاب‌شده</summary>
      {tagsOpen && <BulkProductTags key={signature} selected={selected} mutation={mutation} onRefresh={onDone} onSaved={onDone} />}</details>
    {(error || mutation.error) && <Notice error>{error || mutation.error}</Notice>}
    <button className="secondary" disabled={mutation.busy} onClick={() => { if (confirmDiscard()) (mutation.uncertain ? onDone : onClear)(); }}>{mutation.uncertain ? 'بازخوانی کالاها و انتخاب دوباره' : 'لغو انتخاب‌ها'}</button>
  </section>;
}

export function ProductDetail({ id, session }: { id: string; session: SessionData }) {
  const remote = useRemote<Product>(endpoint(id));
  return <><header className="page-heading"><a href="#/products">بازگشت به فهرست کالاها</a><h1>پرونده کالا</h1><p>{publicationNote}</p></header>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}<button className="secondary" onClick={remote.reload}>بازخوانی پرونده</button></Notice>}
    {remote.data && !remote.loading && <RecordEditor key={`${remote.data.id}:${remote.data.revision}`} initial={remote.data} session={session} reload={remote.reload} />}</>;
}

function RecordEditor({ initial, session, reload }: { initial: Product; session: SessionData; reload: () => void }) {
  const [product, setProduct] = useState(initial), [epoch, setEpoch] = useState(0), [saved, setSaved] = useState('');
  const [mediaOpen, setMediaOpen] = useState(true), [tagsOpen, setTagsOpen] = useState(false), [tagsVisited, setTagsVisited] = useState(false);
  const mutation = useCatalogWrite();
  const guardedReload = () => { if (confirmDiscard()) reload(); };
  function contentSaved(value: Product, label: string) { setProduct(value); setEpoch(current => current + 1); setSaved(label); }
  async function save(path: string, body: Metadata, label: string, method = 'POST') {
    setSaved('');
    const result = await mutation.run(() => request<Product>(path, { method, json: { ...body, expected_revision: product.revision } }));
    if (result) { setProduct(result); setEpoch(value => value + 1); setSaved(label); }
  }
  return <><section className="panel"><div className="section-heading"><div><h2>{product.name}</h2><bdi className="code">{product.sku}</bdi></div><button className="secondary" disabled={mutation.busy} onClick={guardedReload}>بازخوانی پرونده</button></div>
    <dl className="record-facts"><div><dt>وضعیت موجودی</dt><dd>{product.availability_status}</dd></div><div><dt>نمایش داده فعلی</dt><dd>{displayState(product)}</dd></div>
      <div><dt>قیمت روز به ریال</dt><dd>{formatMoney(product.current_price_rial)}<small>{businessDay(product.price_business_date)}</small></dd></div>
      <div><dt>موجودی کل مستقل ستاد</dt><dd><Value value={product.hq_quantity} /><small>فقط در پنل؛ نه جمع شعب و نه عدد عمومی</small></dd></div></dl>
    <p className="muted">{product.category_path.join(' / ') || 'دسته‌ای ثبت نشده'} · {product.brand_name ?? 'بدون برند'}</p>
    {mutation.busy && <Busy />}{mutation.error && <Notice error>{mutation.error}</Notice>}{saved && <Notice>{saved} {publicationNote}</Notice>}</section>
    {saved && can(session, 'catalog.publish') && <section className="panel"><QuickPublish key={product.revision} /></section>}
    <div key={`forms:${product.revision}:${epoch}`}>
      {!product.archived_at && can(session, 'products.manage') && <MetadataEditor product={product} disabled={mutation.disabled} onSave={values => save(endpoint(product.id), values, 'مشخصات ذخیره شد.', 'PATCH')} />}
      {!can(session, 'products.manage') && <section className="panel"><h2>مشخصات کالا؛ فقط مشاهده</h2><p>{product.description || 'توضیحی ثبت نشده است.'}</p><ReadSpecifications value={product.specifications} /></section>}
      {!product.archived_at && <div className="editor-layout">
        {can(session, 'imports.prices') && <PriceEditor product={product} disabled={mutation.disabled} onSave={values => save(`${endpoint(product.id)}/price`, values, 'قیمت روز ثبت شد.')} />}
        {can(session, 'imports.inventory') && <InventoryEditor product={product} disabled={mutation.disabled} onSave={values => save(`${endpoint(product.id)}/inventory`, values, 'موجودی مستقل ستاد ذخیره شد.')} />}
      </div>}
      {can(session, 'products.manage') && <ArchiveEditor product={product} disabled={mutation.disabled} onSave={values => save(`${endpoint(product.id)}/archive`, values, product.archived_at ? 'کالا به پیش‌نویس مخفی برگشت.' : 'کالا آرشیو شد؛ اطلاعات حذف نشد.')} />}
      <details className="panel" open={mediaOpen} onToggle={event => setMediaOpen(event.currentTarget.open)}><summary>تصاویر، گالری و ویدئوی کالا</summary>
        <ProductMedia product={product} session={session} mutation={mutation} onSaved={contentSaved} refresh={guardedReload} /></details>
      <details className="panel" open={tagsOpen} onToggle={event => { setTagsOpen(event.currentTarget.open); if (event.currentTarget.open) setTagsVisited(true); }}><summary>برچسب‌های کالا</summary>
        {tagsVisited && <ProductTagEditor product={product} session={session} mutation={mutation} onSaved={contentSaved} refresh={guardedReload} />}</details>
    </div>
    {(can(session, 'imports.prices') || can(session, 'imports.inventory')) && <ProductHistory key={`history:${product.revision}:${epoch}`} product={product} session={session} />}
  </>;
}

export function NewProduct() {
  const mutation = useCatalogWrite();
  const [probeSku, setProbeSku] = useState(''), [checking, setChecking] = useState(false), [probeError, setProbeError] = useState('');
  async function save(values: Metadata) {
    setProbeSku(String(values.sku));
    const result = await mutation.run(() => request<Product>('/admin/products', { method: 'POST', json: values }));
    if (result) navigateAfterSave(`/products/${result.id}`);
  }
  async function check() {
    setChecking(true); setProbeError('');
    try {
      const found = await request<Page<ProductSummary>>(`/admin/products?q=${encodeURIComponent(probeSku)}&archived=all&limit=100`);
      const item = found.items.find(item => item.sku === probeSku);
      if (item && confirmDiscard()) navigateAfterSave(`/products/${item.id}`);
      else setProbeError('نتیجه قطعی ساخت پیدا نشد. از فهرست کالاها کد را بررسی کنید؛ درخواست ساخت خودکار تکرار نمی‌شود.');
    } catch (error) { setProbeError(message(error)); } finally { setChecking(false); }
  }
  return <><header className="page-heading"><a href="#/products">بازگشت به فهرست کالاها</a><h1>ساخت کالای جدید</h1><p>کالا همیشه مخفی و پیش‌نویس ساخته می‌شود؛ قیمت یا موجودی آن حدس زده نمی‌شود.</p></header>
    {mutation.error && <Notice error>{mutation.error}</Notice>}{probeError && <Notice error>{probeError}</Notice>}
    {mutation.uncertain && <button className="secondary" disabled={checking} onClick={check}>بررسی نتیجه ساخت با کد کالا</button>}
    <MetadataEditor disabled={mutation.disabled} onSave={save} /></>;
}

function BrandSelect({ items, value, onChange }: { items: Brand[]; value: string; onChange: (value: string) => void }) {
  return <label>برند کالا<select value={value} onChange={event => onChange(event.target.value)}><option value="">بدون برند؛ پاک‌کردن انتخاب</option>{items.map(item =>
    <option key={item.id} value={item.id} disabled={!item.is_enabled}>{item.name}{!item.is_enabled ? ' (غیرفعال)' : ''}</option>)}</select></label>;
}
function VisibilitySelect({ value, onChange }: { value: Visibility; onChange: (value: Visibility) => void }) {
  return <label>قاعده نمایش<select value={value} onChange={event => onChange(event.target.value as Visibility)}>{Object.entries(visibilityLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>;
}
function ReadSpecifications({ value }: { value: Record<string, unknown> }) {
  return <dl className="changes">{Object.entries(value).map(([key, item]) => <div key={key}><dt>{key}</dt><dd><Value value={item} /></dd></div>)}</dl>;
}
function MetadataEditor({ product, disabled, onSave }: { product?: Product; disabled: boolean; onSave: (values: Metadata) => Promise<void> }) {
  const brands = useReferences<Brand>('brands'), categories = useReferences<Category>('categories');
  const [sku, setSku] = useState(''), [name, setName] = useState(product?.name ?? ''), [description, setDescription] = useState(product?.description ?? '');
  const [brand, setBrand] = useState(product?.brand_id ?? ''), [category, setCategory] = useState(product?.category_id ?? '');
  const [draft, setDraft] = useState(product?.is_draft ?? true), [visibility, setVisibility] = useState<Visibility>(product?.visibility_override ?? 'hidden');
  const [confirmed, setConfirmed] = useState(false), [error, setError] = useState('');
  const initialSpecs = product?.specifications ?? {}, editableSpecs = Object.values(initialSpecs).every(item => typeof item === 'string');
  const [specs, setSpecs] = useState<string[][]>(editableSpecs ? Object.entries(initialSpecs).map(([key, value]) => [key, String(value)]) : []);
  const [specDirty, setSpecDirty] = useState(false);
  const confirmOthers = useUnsavedChanges(Boolean(sku || name !== (product?.name ?? '') || description !== (product?.description ?? '') || brand !== (product?.brand_id ?? '') || category !== (product?.category_id ?? '') || draft !== (product?.is_draft ?? true) || visibility !== (product?.visibility_override ?? 'hidden') || specDirty));
  const sensitive = Boolean(product && (draft !== product.is_draft || visibility !== product.visibility_override));
  useEffect(() => { setConfirmed(false); }, [sku, name, description, brand, category, draft, visibility, specs]);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    try {
      if (description.length > DESCRIPTION_LIMIT) throw new Error('توضیحات بیش از ۲۰٬۰۰۰ نویسه است.');
      let values: Metadata = { name, brand_id: brand || null, category_id: category || null, description: description || null };
      if (specDirty) {
        if (specs.some(([key]) => !key.trim()) || new Set(specs.map(([key]) => key.trim())).size !== specs.length) throw new Error('عنوان ویژگی‌ها خالی یا تکراری نباشد.');
        values.specifications = Object.fromEntries(specs.map(([key, value]) => [key.trim(), value]));
      }
      if (product) {
        values = changedFields({ name: product.name, brand_id: product.brand_id, category_id: product.category_id, description: product.description,
          is_draft: product.is_draft, visibility_override: product.visibility_override, specifications: product.specifications }, { ...values, is_draft: draft, visibility_override: visibility });
        if (!Object.keys(values).length) throw new Error('تغییری برای ذخیره وجود ندارد.');
        if (sensitive && !confirmed) throw new Error('تغییر پیش‌نویس یا نمایش را تأیید کنید.');
        if (sensitive) values.confirmed = true;
      } else values.sku = sku;
      if (confirmOthers()) await onSave(values);
    } catch (error) { setError(message(error)); }
  }
  return <section className="panel"><h2>{product ? 'ویرایش مشخصات کالا' : 'مشخصات کالای تازه'}</h2>
    {(brands.error || categories.error) && <Notice error>{brands.error || categories.error}<button className="secondary" onClick={() => { brands.reload(); categories.reload(); }}>بازخوانی فهرست‌های مرجع</button></Notice>}
    {(!brands.items || !categories.items) && !(brands.error || categories.error) && <Busy />}
    <form onSubmit={submit}><fieldset disabled={disabled || !brands.items || !categories.items}>
      {!product && <label>کد کالا؛ صفرهای ابتدا حفظ می‌شوند<input required dir="ltr" autoComplete="off" maxLength={80} value={sku} onChange={event => setSku(event.target.value)} /></label>}
      <label>نام کالا<input required maxLength={500} value={name} onChange={event => setName(event.target.value)} /></label>
      {brands.items && <BrandSelect items={brands.items} value={brand} onChange={setBrand} />}
      {categories.items && <CategoryPicker categories={categories.items} value={category} onChange={setCategory} />}
      <DescriptionEditor value={description} onChange={setDescription} disabled={disabled || !brands.items || !categories.items} />
      <details><summary>مشخصات فنی کالا</summary>{!editableSpecs ? <><p className="muted">ویژگی‌های ترکیبی فعلاً فقط خواندنی‌اند؛ با ذخیره سایر مشخصات بدون تغییر حفظ می‌شوند.</p><ReadSpecifications value={initialSpecs} /></> : <>
        {specs.map(([key, value], index) => <div className="spec-row" key={index}><label>عنوان ویژگی {number(index + 1)}<input required maxLength={160} value={key} onChange={event => { setSpecs(specs.map((item, at) => at === index ? [event.target.value, item[1]] : item)); setSpecDirty(true); }} /></label>
          <label>مقدار ویژگی {number(index + 1)}<input maxLength={1000} value={value} onChange={event => { setSpecs(specs.map((item, at) => at === index ? [item[0], event.target.value] : item)); setSpecDirty(true); }} /></label>
          <button type="button" className="text-button" aria-label={`حذف ویژگی ${number(index + 1)}`} onClick={() => { setSpecs(specs.filter((_, at) => at !== index)); setSpecDirty(true); }}>حذف</button></div>)}
        <button type="button" className="secondary" disabled={specs.length >= 64} onClick={() => { setSpecs([...specs, ['', '']]); setSpecDirty(true); }}>افزودن ویژگی فنی</button></>}</details>
      {product && <><label className="check"><input type="checkbox" checked={draft} onChange={event => setDraft(event.target.checked)} />پیش‌نویس و نیازمند بررسی باشد</label><VisibilitySelect value={visibility} onChange={setVisibility} />
        <p className="muted">اجازه نمایش، «عدم نمایش» یا آرشیو را دور نمی‌زند. وضعیت موجودی را از بخش مستقل موجودی تغییر دهید.</p></>}
      {sensitive && <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />تغییر پیش‌نویس یا قاعده نمایش این کالا را تأیید می‌کنم.</label>}
      <button type="submit" className="primary sticky-save" disabled={(sensitive && !confirmed) || description.length > DESCRIPTION_LIMIT}>{product ? 'ذخیره مشخصات کالا' : 'ساخت پیش‌نویس مخفی'}</button>
    </fieldset></form>{error && <Notice error>{error}</Notice>}
  </section>;
}

function PriceEditor({ product, disabled, onSave }: { product: Product; disabled: boolean; onSave: (body: Metadata) => Promise<void> }) {
  const id = useId(), [error, setError] = useState('');
  const { register, watch, setValue, handleSubmit, formState: { errors, isSubmitting } } = useForm<PriceFields>({
    defaultValues: { amount: '', currency: '', day: tehranToday(), confirmed: false, largeConfirmed: false },
    resolver: schemaResolver(priceFormSchema(product.current_price_rial, tehranToday())), mode: 'onSubmit',
  });
  const { amount, currency, day, confirmed, largeConfirmed } = watch();
  const confirmOthers = useUnsavedChanges(Boolean(amount || currency || day !== tehranToday()));
  let rial: string | null = null, inputError = '';
  try { if (amount && currency) rial = moneyRial(amount, currency); } catch (error) { inputError = message(error); }
  const large = rial !== null && largePriceChange(product.current_price_rial, rial);
  function reconfirm() { setValue('confirmed', false); setValue('largeConfirmed', false); }
  async function submit(values: PriceFields) {
    setError('');
    try {
      if (confirmOthers()) await onSave({ amount: integerText(values.amount), currency: values.currency, business_date: values.day, confirmed: true, large_change_confirmed: values.largeConfirmed });
    } catch (error) { setError(message(error)); }
  }
  const amountError = errors.amount?.message || inputError;
  return <section className="panel" aria-label="ثبت قیمت روز"><h2>قیمت روز</h2><p className="muted">فقط قیمت تغییر می‌کند؛ موجودی و نمایش کالا دست‌نخورده می‌مانند.</p>
    <form noValidate onSubmit={handleSubmit(submit)}><fieldset disabled={disabled || isSubmitting}><label>قیمت جدید<input {...register('amount', { onChange: reconfirm })} required inputMode="numeric" dir="ltr" maxLength={80} aria-invalid={Boolean(amountError)} aria-describedby={amountError ? `${id}-amount` : undefined} /></label>
      {amountError && <p className="field-error" role="alert" id={`${id}-amount`}>{amountError}</p>}
      <label>واحد قیمت جدید<select {...register('currency', { onChange: reconfirm })} required aria-invalid={Boolean(errors.currency)} aria-describedby={errors.currency ? `${id}-currency` : undefined}><option value="">واحد را انتخاب کنید</option><option value="rial">ریال</option><option value="toman">تومان</option></select></label>
      {errors.currency && <p className="field-error" role="alert" id={`${id}-currency`}>{errors.currency.message}</p>}
      <label>تاریخ قیمت روز (میلادی)<input {...register('day', { onChange: reconfirm })} required type="date" max={tehranToday()} aria-invalid={Boolean(errors.day)} aria-describedby={errors.day ? `${id}-day` : undefined} /></label>
      {errors.day && <p className="field-error" role="alert" id={`${id}-day`}>{errors.day.message}</p>}
      {rial !== null && <p className="price-receipt">مبلغ نهایی: <strong>{formatMoney(rial)} ریال</strong></p>}
      {large && <Notice>تغییر نسبت به قیمت قبلی بیش از ۵۰٪ است؛ مبلغ و واحد را دوباره بررسی کنید.</Notice>}
      <label className="check"><input type="checkbox" {...register('confirmed')} aria-invalid={Boolean(errors.confirmed)} aria-describedby={errors.confirmed ? `${id}-confirmed` : undefined} />مبلغ، واحد و تاریخ قیمت را تأیید می‌کنم.</label>
      {errors.confirmed && <p className="field-error" role="alert" id={`${id}-confirmed`}>{errors.confirmed.message}</p>}
      {large && <label className="check"><input type="checkbox" {...register('largeConfirmed')} aria-invalid={Boolean(errors.largeConfirmed)} aria-describedby={errors.largeConfirmed ? `${id}-large` : undefined} />تغییر بیش از ۵۰٪ را جداگانه تأیید می‌کنم.</label>}
      {large && errors.largeConfirmed && <p className="field-error" role="alert" id={`${id}-large`}>{errors.largeConfirmed.message}</p>}
      <button type="submit" className="primary sticky-save" disabled={!rial || !currency || !confirmed || (large && !largeConfirmed)}>ثبت قیمت روز تأییدشده</button>
    </fieldset></form>{error && <Notice error>{error}</Notice>}
  </section>;
}

function InventoryEditor({ product, disabled, onSave }: { product: Product; disabled: boolean; onSave: (body: Metadata) => Promise<void> }) {
  const id = useId(), [error, setError] = useState('');
  const { register, watch, setValue, handleSubmit, formState: { errors, isSubmitting } } = useForm<InventoryFields>({
    defaultValues: { changeQuantity: false, count: product.hq_quantity === null ? '' : String(product.hq_quantity), status: '', confirmed: false },
    resolver: schemaResolver(inventoryFormSchema), mode: 'onSubmit',
  });
  const { changeQuantity, status, confirmed } = watch();
  const confirmOthers = useUnsavedChanges(changeQuantity || Boolean(status));
  function reconfirm() { setValue('confirmed', false); }
  async function submit(values: InventoryFields) {
    setError('');
    try {
      if (confirmOthers()) await onSave({ ...(values.changeQuantity ? { quantity: quantity(values.count) } : {}), ...(values.status ? { availability_status: values.status } : {}), confirmed: true });
    } catch (error) { setError(message(error)); }
  }
  return <section className="panel" aria-label="تغییر موجودی مستقل ستاد"><h2>موجودی مستقل ستاد</h2><p className="muted">تعداد، وضعیت و پنهان‌سازی دستی مستقل‌اند. موجودی شعب تغییر نمی‌کند.</p>
    <form noValidate onSubmit={handleSubmit(submit)}><fieldset disabled={disabled || isSubmitting}>
      <label className="check"><input type="checkbox" {...register('changeQuantity', { onChange: reconfirm })} />تعداد مستقل ستاد تغییر کند</label>
      {changeQuantity && <label>تعداد جدید ستاد؛ خالی یعنی نامشخص<input {...register('count', { onChange: reconfirm })} inputMode="numeric" dir="ltr" maxLength={30} aria-invalid={Boolean(errors.count)} aria-describedby={errors.count ? `${id}-count` : undefined} /></label>}
      {changeQuantity && errors.count && <p className="field-error" role="alert" id={`${id}-count`}>{errors.count.message}</p>}
      <label>وضعیت جدید موجودی<select {...register('status', { onChange: reconfirm })} aria-invalid={Boolean(errors.status)} aria-describedby={errors.status ? `${id}-status` : undefined}><option value="">بدون تغییر وضعیت فعلی</option>{available.map(item => <option key={item}>{item}</option>)}</select></label>
      {errors.status && <p className="field-error" role="alert" id={`${id}-status`}>{errors.status.message}</p>}
      <p className="muted">تغییر تعداد، وضعیت را حدس نمی‌زند؛ «موجود»کردن هم پیش‌نویس یا پنهان‌سازی دستی را برنمی‌دارد.</p>
      <label className="check"><input type="checkbox" {...register('confirmed')} aria-invalid={Boolean(errors.confirmed)} aria-describedby={errors.confirmed ? `${id}-confirmed` : undefined} />تغییر موجودی مستقل ستاد را تأیید می‌کنم.</label>
      {errors.confirmed && <p className="field-error" role="alert" id={`${id}-confirmed`}>{errors.confirmed.message}</p>}
      <button type="submit" className="primary sticky-save" disabled={!confirmed || (!changeQuantity && !status)}>ذخیره موجودی تأییدشده</button>
    </fieldset></form>{error && <Notice error>{error}</Notice>}
  </section>;
}

function ArchiveEditor({ product, disabled, onSave }: { product: Product; disabled: boolean; onSave: (body: Metadata) => Promise<void> }) {
  const [confirmed, setConfirmed] = useState(false), archived = Boolean(product.archived_at);
  const confirmOthers = useUnsavedChanges(false);
  return <section className="panel"><h2>{archived ? 'بازیابی کالا' : 'آرشیو کالا'}</h2><p className="muted">{archived ? 'بازیابی، کالا را پیش‌نویس و مخفی نگه می‌دارد تا دوباره بررسی شود.' : 'کالا و تاریخچه قیمت/موجودی حذف نمی‌شوند؛ فقط از نمایش کنار می‌رود.'}</p>
    <fieldset disabled={disabled}><label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{archived ? 'بازیابی به پیش‌نویس مخفی را تأیید می‌کنم.' : 'آرشیوشدن این کالا را تأیید می‌کنم.'}</label>
      <button className="danger" disabled={!confirmed} onClick={() => { if (confirmOthers()) void onSave({ archived: !archived, confirmed: true }); }}>{archived ? 'بازیابی به پیش‌نویس مخفی' : 'آرشیو کالای تأییدشده'}</button></fieldset>
  </section>;
}

function ProductHistory({ product, session }: { product: Product; session: SessionData }) {
  const [kind, setKind] = useState(can(session, 'imports.prices') ? 'prices' : 'inventory-history');
  const [offset, setOffset] = useState(0);
  return <section className="panel"><h2>تاریخچه این کالا</h2><div className="actions history-tabs" role="group" aria-label="انتخاب تاریخچه">
    {can(session, 'imports.prices') && <button className={kind === 'prices' ? 'primary' : 'secondary'} onClick={() => { setKind('prices'); setOffset(0); }}>تاریخچه قیمت</button>}
    {can(session, 'imports.inventory') && <button className={kind === 'inventory-history' ? 'primary' : 'secondary'} onClick={() => { setKind('inventory-history'); setOffset(0); }}>تاریخچه موجودی</button>}</div>
    {kind === 'prices' ? <PriceHistory id={product.id} offset={offset} setOffset={setOffset} /> : <InventoryHistory id={product.id} offset={offset} setOffset={setOffset} />}</section>;
}
function PriceHistory({ id, offset, setOffset }: { id: string; offset: number; setOffset: (offset: number) => void }) {
  const remote = useRemote<Page<Price>>(`${endpoint(id)}/prices?offset=${offset}&limit=25`);
  return <>{remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}{remote.data && <>
    {!remote.data.items.length ? <Notice>هنوز قیمتی ثبت نشده است.</Notice> : <div className="table-scroll"><table><thead><tr><th>تاریخ قیمت</th><th>مبلغ ریال</th><th>منبع</th><th>وضعیت</th></tr></thead><tbody>
      {remote.data.items.map(item => <tr key={item.id}><td>{businessDay(item.business_date)}</td><td>{formatMoney(item.amount_rial)}</td><td>{item.source === 'manual' ? 'ثبت دستی' : item.source === 'daily_import' ? 'فایل قیمت روز' : 'منبع اولیه'}</td><td>{item.valid_to ? `پایان: ${date(item.valid_to)}` : 'قیمت فعال'}</td></tr>)}</tbody></table></div>}
    <Pagination offset={offset} limit={25} total={remote.data.total} onChange={setOffset} /></>}</>;
}
function InventoryHistory({ id, offset, setOffset }: { id: string; offset: number; setOffset: (offset: number) => void }) {
  const remote = useRemote<Page<InventoryEvent>>(`${endpoint(id)}/inventory-history?offset=${offset}&limit=25`);
  return <>{remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}{remote.data && <>
    {!remote.data.items.length ? <Notice>هنوز تغییری در موجودی ثبت نشده است.</Notice> : <div className="table-scroll"><table><thead><tr><th>زمان و مسئول</th><th>محدوده</th><th>تعداد قبل / بعد</th><th>وضعیت قبل / بعد</th></tr></thead><tbody>
      {remote.data.items.map(item => <tr key={item.id}><td>{date(item.created_at)}<small className="block">{item.actor_name ?? 'حساب پیشین'}</small></td><td>{item.branch_id ? 'شعبه؛ نه ستاد' : 'مستقل ستاد'}</td><td><Value value={item.before_quantity} /> / <Value value={item.after_quantity} /></td><td>{item.before_status ?? 'ثبت نشده'} / {item.after_status ?? 'ثبت نشده'}</td></tr>)}</tbody></table></div>}
    <Pagination offset={offset} limit={25} total={remote.data.total} onChange={setOffset} /></>}</>;
}
