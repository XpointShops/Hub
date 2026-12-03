import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { message, request } from './api';
import { Busy, Notice, Pagination, date, useRemote } from './ui';
import { useCatalogWrite, useReferences } from './catalog-hooks';
import { categoryChain, changedFields, parentOptions, quantity } from './catalog-model';
import type { Brand, Category, Page } from './catalog-model';
import { CategoryThumbnailEditor } from './CategoryThumbnail';

export function Brands() {
  const [query, setQuery] = useState(''), [q, setQ] = useState(''), [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Brand | null>(null), [writing, setWriting] = useState(false), [epoch, setEpoch] = useState(0);
  const [saved, setSaved] = useState('');
  const remote = useRemote<Page<Brand>>(`/admin/brands?offset=${offset}&limit=25&q=${encodeURIComponent(q)}`);
  function refresh() { setSelected(null); setEpoch(value => value + 1); remote.reload(); }
  return <><header className="page-heading"><span className="eyebrow">فهرست مرجع کالاها</span><h1>مدیریت برندها</h1><p>برند را یک بار تعریف کنید و در کالاها انتخاب کنید؛ غیرفعال‌کردن، اطلاعات یا اتصال کالاها را حذف نمی‌کند.</p></header>
    {saved && <Notice>{saved} انتشار عمومی جداگانه است.</Notice>}<div className="editor-layout"><section className="panel"><div className="section-heading"><h2>برندهای ثبت‌شده</h2><div className="actions">
      <button className="secondary" disabled={writing} onClick={refresh}>بازخوانی برندها</button><button className="secondary" disabled={writing || remote.loading} onClick={() => { setSelected(null); setEpoch(value => value + 1); }}>برند جدید</button></div></div>
      <form className="inline-search" onSubmit={event => { event.preventDefault(); if (writing) return; setQ(query); setOffset(0); setSelected(null); }}><label>جست‌وجوی برند<input maxLength={160} value={query} onChange={event => setQuery(event.target.value)} /></label><button type="submit" className="secondary" disabled={writing}>جست‌وجو</button></form>
      {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}
      {remote.data && !remote.data.items.length && <Notice>هنوز برندی مطابق این جست‌وجو ثبت نشده است؛ از فرم روبه‌رو بسازید.</Notice>}
      <div className="account-list">{remote.data?.items.map(item => <button className={`account ${selected?.id === item.id ? 'selected' : ''}`} key={item.id} disabled={writing}
        onClick={() => setSelected(item)}><span><strong>{item.name}</strong><small>آخرین تغییر: {date(item.updated_at)}</small></span><span>{item.is_enabled ? 'فعال' : 'غیرفعال'}</span></button>)}</div>
      {remote.data && <Pagination offset={offset} limit={25} total={remote.data.total} onChange={value => { if (!writing) { setOffset(value); setSelected(null); } }} />}
    </section>{remote.data && !remote.loading && <BrandEditor key={`${selected?.id ?? 'new'}:${selected?.revision ?? epoch}`} brand={selected} onBusy={setWriting}
      onSaved={item => { setSelected(item); setSaved(`برند «${item.name}» ذخیره شد.`); remote.reload(); }} refresh={refresh} />}</div></>;
}

function BrandEditor({ brand, onSaved, refresh, onBusy }: {
  brand: Brand | null; onSaved: (brand: Brand) => void; refresh: () => void; onBusy: (busy: boolean) => void;
}) {
  const [name, setName] = useState(brand?.name ?? ''), [enabled, setEnabled] = useState(brand?.is_enabled ?? true);
  const [confirmed, setConfirmed] = useState(false), [error, setError] = useState('');
  const mutation = useCatalogWrite();
  useEffect(() => { setConfirmed(false); }, [name, enabled]);
  async function save(event: FormEvent) {
    event.preventDefault(); setError('');
    const fields = brand ? changedFields({ name: brand.name, is_enabled: brand.is_enabled }, { name, is_enabled: enabled }) : { name };
    if (!Object.keys(fields).length) { setError('تغییری برای ذخیره وجود ندارد.'); return; }
    onBusy(true);
    try {
      const result = await mutation.run(() => request<Brand>(brand ? `/admin/brands/${brand.id}` : '/admin/brands', {
        method: brand ? 'PATCH' : 'POST', json: brand ? { ...fields, expected_revision: brand.revision, confirmed } : fields,
      }));
      if (result) onSaved(result);
    } finally { onBusy(false); }
  }
  const sensitive = brand && enabled !== brand.is_enabled;
  return <section className="panel"><h2>{brand ? `ویرایش برند ${brand.name}` : 'تعریف برند جدید'}</h2><form onSubmit={save}><fieldset disabled={mutation.disabled}>
    <label>نام برند<input required maxLength={160} value={name} onChange={event => setName(event.target.value)} /></label>
    {brand && <label className="check"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />برند فعال باشد</label>}
    {sensitive && <div className="confirmation"><p>این تغییر روی قابل‌نمایش‌بودن کالاهای مرتبط در انتشار بعدی اثر دارد.</p><label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />تغییر فعال‌بودن برند را تأیید می‌کنم.</label></div>}
    <button type="submit" className="primary" disabled={Boolean(sensitive && !confirmed)}>{brand ? 'ذخیره برند' : 'ساخت برند'}</button></fieldset></form>
    {(error || mutation.error) && <Notice error>{error || mutation.error}</Notice>}{mutation.uncertain && <button className="secondary" onClick={refresh}>بازخوانی برندها و بررسی نتیجه</button>}
  </section>;
}

export function Categories() {
  const remote = useReferences<Category>('categories');
  const [selectedId, setSelectedId] = useState(''), [q, setQ] = useState(''), [writing, setWriting] = useState(false), [epoch, setEpoch] = useState(0);
  const [saved, setSaved] = useState('');
  const items = remote.items ?? [];
  let structureError = '';
  try { for (const item of items) categoryChain(items, item.id); } catch (error) { structureError = message(error); }
  const selected = items.find(item => item.id === selectedId) ?? null;
  const filtered = items.filter(item => item.path.join(' / ').includes(q.trim()));
  function refresh() { setSelectedId(''); setEpoch(value => value + 1); remote.reload(); }
  return <><header className="page-heading"><span className="eyebrow">گروه اصلی / دسته‌بندی / زیرمجموعه</span><h1>مدیریت دسته‌ها</h1><p>ساختار موجود را حفظ کنید؛ جابه‌جایی فقط مسیر و سطح زیرشاخه را تغییر می‌دهد، نه شناسه یا اتصال کالاها را.</p></header>
    {saved && <Notice>{saved} اتصال کالاها حفظ شده؛ انتشار عمومی جداگانه است.</Notice>}<div className="editor-layout"><section className="panel"><div className="section-heading"><h2>مسیرهای ثبت‌شده</h2><div className="actions"><button className="secondary" disabled={writing} onClick={refresh}>بازخوانی دسته‌ها</button>
      <button className="secondary" disabled={writing || !remote.items} onClick={() => { setSelectedId(''); setEpoch(value => value + 1); }}>دسته جدید</button></div></div>
      <label>جست‌وجوی مسیر دسته<input maxLength={160} value={q} onChange={event => setQ(event.target.value)} /></label>
      {remote.error && <Notice error>{remote.error}</Notice>}{structureError && <Notice error>{structureError}</Notice>}
      {!remote.items && !remote.error && <Busy />}
      {remote.items && !filtered.length && <Notice>مسیری مطابق جست‌وجو نیست؛ نام دسته را تغییر دهید یا مسیر تازه تعریف کنید.</Notice>}
      {!structureError && <div className="account-list taxonomy-list">{filtered.map(item => <button className={`account taxonomy-level-${item.level} ${selectedId === item.id ? 'selected' : ''}`} key={item.id}
        disabled={writing} onClick={() => setSelectedId(item.id)}><span><strong>{item.name}</strong><small>{item.path.join(' / ')}</small></span>
        <span>{['', 'گروه اصلی', 'دسته‌بندی', 'زیرمجموعه'][item.level]}<small>{item.effective_enabled ? 'فعال' : item.is_enabled ? 'والد غیرفعال' : 'غیرفعال'}</small></span></button>)}</div>}
    </section>{remote.items && !structureError && <CategoryEditor key={`${selected?.id ?? 'new'}:${selected?.revision ?? epoch}`} category={selected} items={items} onBusy={setWriting}
      onSaved={item => { setSelectedId(item.id); setSaved(`دسته «${item.name}» ذخیره شد.`); remote.reload(); }} refresh={refresh} />}</div></>;
}

function CategoryEditor({ category, items, onSaved, refresh, onBusy }: {
  category: Category | null; items: Category[]; onSaved: (item: Category) => void; refresh: () => void; onBusy: (busy: boolean) => void;
}) {
  const [name, setName] = useState(category?.name ?? ''), [slug, setSlug] = useState(category?.slug ?? '');
  const [parent, setParent] = useState(category?.parent_id ?? ''), [order, setOrder] = useState(String(category?.sort_order ?? 0));
  const [enabled, setEnabled] = useState(category?.is_enabled ?? true), [confirmed, setConfirmed] = useState(false), [error, setError] = useState('');
  const mutation = useCatalogWrite(), parents = parentOptions(items, category?.id ?? '');
  const sensitive = category && (parent !== (category.parent_id ?? '') || enabled !== category.is_enabled);
  useEffect(() => { setConfirmed(false); }, [name, slug, parent, order, enabled]);
  async function save(event: FormEvent) {
    event.preventDefault(); setError('');
    let fields: Record<string, unknown>;
    try {
      const sortOrder = quantity(order);
      if (sortOrder === null) throw new Error('ترتیب نمایش عدد صحیح و نامنفی لازم دارد.');
      fields = { name, slug, parent_id: parent || null, sort_order: sortOrder };
      if (category) fields = changedFields({ name: category.name, slug: category.slug, parent_id: category.parent_id, sort_order: category.sort_order,
        is_enabled: category.is_enabled }, { ...fields, is_enabled: enabled });
      if (!Object.keys(fields).length) throw new Error('تغییری برای ذخیره وجود ندارد.');
      if (sensitive && !confirmed) throw new Error('جابه‌جایی یا فعال‌بودن دسته را تأیید کنید.');
    } catch (error) { setError(message(error)); return; }
    onBusy(true);
    try {
      const result = await mutation.run(() => request<Category>(category ? `/admin/categories/${category.id}` : '/admin/categories', {
        method: category ? 'PATCH' : 'POST', json: category ? { ...fields, expected_revision: category.revision, confirmed } : fields,
      }));
      if (result) onSaved(result);
    } finally { onBusy(false); }
  }
  const parentNode = items.find(item => item.id === parent), level = parentNode ? parentNode.level + 1 : 1;
  const resultingPath = [...(parentNode?.path ?? []), name || 'نام دسته جدید'].join(' / ');
  return <section className="panel"><h2>{category ? `ویرایش دسته ${category.name}` : 'تعریف دسته جدید'}</h2><form onSubmit={save}><fieldset disabled={mutation.disabled}>
    <label>نام دسته<input required maxLength={160} value={name} onChange={event => setName(event.target.value)} /></label>
    <label>شناسه مسیر؛ انگلیسی و خط تیره<input required dir="ltr" maxLength={200} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="four-door" value={slug} onChange={event => setSlug(event.target.value)} /></label>
    <label>والد دسته<select value={parent} onChange={event => setParent(event.target.value)}><option value="">بدون والد؛ گروه اصلی باشد</option>{parents.map(item =>
      <option key={item.id} value={item.id}>{item.path.join(' / ')}{!item.effective_enabled ? ' (غیرفعال)' : ''}</option>)}</select></label>
    <div className="category-breadcrumb"><strong>{resultingPath}</strong><small>سطح نتیجه: {['', 'گروه اصلی', 'دسته‌بندی', 'زیرمجموعه'][level]}؛ بیش از سه سطح مجاز نیست.</small></div>
    <label>ترتیب نمایش؛ عدد کمتر جلوتر<input inputMode="numeric" dir="ltr" maxLength={10} value={order} onChange={event => setOrder(event.target.value)} /></label>
    {category && <label className="check"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />خود دسته فعال باشد</label>}
    {sensitive && <div className="confirmation"><p>فرزندان هم مسیر جدید را دنبال می‌کنند؛ شناسه‌ها و اتصال کالاها حفظ می‌شوند. فعال‌بودن والد روی کل شاخه اثر دارد.</p>
      <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />جابه‌جایی یا تغییر فعال‌بودن این شاخه را تأیید می‌کنم.</label></div>}
    <button type="submit" className="primary" disabled={Boolean(sensitive && !confirmed)}>{category ? 'ذخیره دسته و مسیر' : 'ساخت دسته'}</button>
  </fieldset></form>{(error || mutation.error) && <Notice error>{error || mutation.error}</Notice>}
    {mutation.uncertain && <button className="secondary" onClick={refresh}>بازخوانی ساختار و بررسی نتیجه</button>}
    {category ? <CategoryThumbnailEditor category={category} mutation={mutation} onSaved={onSaved} onBusy={onBusy} />
      : <p className="muted">برای انتخاب تصویر کارت، ابتدا دسته را ذخیره کنید.</p>}
  </section>;
}
