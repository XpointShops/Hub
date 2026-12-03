import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { SessionData } from '@xpoint/catalog-client';
import { message, request } from './api';
import { can } from './catalog-model';
import type { Product, ProductSummary } from './catalog-model';
import { useCatalogWrite, useReferences } from './catalog-hooks';
import { useContentRead } from './content-hooks';
import { productTags, sameIds, tagData, tagPage, tagSelection } from './content-model';
import type { ProductTags as ProductTagsData, Tag } from './content-model';
import { Busy, Notice, Pagination, number } from './ui';

type Mutation = ReturnType<typeof useCatalogWrite>;
const productPath = (id: string) => `/admin/products/${encodeURIComponent(id)}`;
const normalized = (value: string) => value.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\s_-]+/g, ' ').trim().toLocaleLowerCase('fa');

export function TagLibrary({ session }: { session: SessionData }) {
  const [search, setSearch] = useState(''), [query, setQuery] = useState(''), [offset, setOffset] = useState(0), [selected, setSelected] = useState<Tag | null>(null);
  const [writing, setWriting] = useState(false), [saved, setSaved] = useState('');
  const remote = useContentRead(`/admin/tags?${new URLSearchParams({ q: query, offset: String(offset), limit: '25' })}`, tagPage);
  const manage = can(session, 'products.manage');
  function refresh() { setSelected(null); remote.reload(); }
  return <><header className="page-heading"><span className="eyebrow">برچسب‌های قابل استفاده مجدد</span><h1>مدیریت برچسب‌ها</h1><p>برچسب فقط برای معرفی کالا است؛ موجودی، قیمت و نمایش کالا را تعیین نمی‌کند.</p></header>
    <div className="editor-layout"><section className="panel"><div className="section-heading"><h2>برچسب‌های کاتالوگ</h2><button className="secondary" disabled={writing} onClick={refresh}>بازخوانی برچسب‌ها</button></div>
      <form className="inline-search" onSubmit={event => { event.preventDefault(); refresh(); setOffset(0); setQuery(search); }}><label>جست‌وجوی برچسب<input maxLength={160} disabled={writing} value={search} onChange={event => setSearch(event.target.value)} /></label><button className="secondary" disabled={writing}>جست‌وجوی برچسب</button></form>
      {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}{saved && <Notice>{saved}</Notice>}
      <div className="tag-library-list">{remote.data?.items.map(tag => <button type="button" className={`account ${selected?.id === tag.id ? 'selected' : ''}`} key={tag.id} disabled={writing || !manage} onClick={() => setSelected(tag)}><strong>{tag.name}</strong><span>{manage ? 'ویرایش نام' : 'فقط مشاهده'}</span></button>)}</div>
      {remote.data && !remote.data.items.length && <Notice>برچسبی با این نام پیدا نشد.</Notice>}
      {remote.data && <Pagination offset={offset} limit={25} total={remote.data.total} onChange={value => { if (!writing) { refresh(); setOffset(value); } }} />}
    </section>
    {manage && remote.data && !remote.loading && <TagForm key={`${selected?.id ?? 'new'}:${selected?.revision ?? remote.data.items.map(item => item.revision).join(',')}`} tag={selected} onBusy={setWriting} refresh={refresh} onSaved={tag => { setSaved(`برچسب «${tag.name}» ذخیره شد.`); refresh(); }} onNew={() => setSelected(null)} />}
    {!manage && <section className="panel"><h2>فقط مشاهده</h2><p>برای ساخت، تغییر نام و اتصال برچسب به کالا، دسترسی مدیریت کالاها لازم است.</p></section>}</div>
  </>;
}

function TagForm({ tag, onBusy, onSaved, refresh, onNew }: { tag: Tag | null; onBusy: (value: boolean) => void; onSaved: (tag: Tag) => void; refresh: () => void; onNew: () => void }) {
  const mutation = useCatalogWrite();
  const [name, setName] = useState(tag?.name ?? ''), [confirmed, setConfirmed] = useState(false), [error, setError] = useState('');
  useEffect(() => { setConfirmed(false); }, [name]);
  useEffect(() => { onBusy(mutation.busy); return () => onBusy(false); }, [mutation.busy, onBusy]);
  async function save(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!name.trim() || name.trim() === tag?.name) { setError('نام تازه و غیرخالی وارد کنید.'); return; }
    const value = await mutation.run(async () => tagData(await request<unknown>(tag ? `/admin/tags/${encodeURIComponent(tag.id)}` : '/admin/tags', { method: tag ? 'PATCH' : 'POST', json: tag ? { name: name.trim(), expected_revision: tag.revision, confirmed } : { name: name.trim() } })));
    if (value) onSaved(value);
  }
  return <section className="panel"><div className="section-heading"><h2>{tag ? 'تغییر نام برچسب' : 'ساخت برچسب تازه'}</h2>{tag && <button className="secondary" disabled={mutation.disabled} onClick={onNew}>برچسب تازه</button>}</div>
    <form onSubmit={save}><fieldset disabled={mutation.disabled}><label>نام برچسب<input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
      {tag && <div className="confirmation"><p>نام این برچسب برای تمام کالاهای متصل تغییر می‌کند؛ شناسه و اتصال‌های قبلی حفظ می‌شوند.</p><label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />تغییر نام برچسب در کالاهای مرتبط را تأیید می‌کنم.</label></div>}
      <button type="submit" className="primary" disabled={Boolean(tag && !confirmed)}>{tag ? 'ذخیره نام برچسب' : 'ساخت برچسب'}</button></fieldset></form>
    {(error || mutation.error) && <Notice error>{error || mutation.error}</Notice>}{mutation.uncertain && <button className="secondary" onClick={refresh}>بازخوانی برچسب‌ها و بررسی نتیجه</button>}
  </section>;
}

function useTagOptions() {
  const remote = useReferences<Tag>('tags');
  const checked = useMemo(() => {
    if (!remote.items) return { items: null, error: '' };
    try { return { items: remote.items.map(tagData), error: '' }; }
    catch (error) { return { items: null, error: message(error) }; }
  }, [remote.items]);
  return { ...remote, items: checked.items, error: remote.error || checked.error };
}

function TagChoices({ tags, chosen, setChosen, disabled, onCreate }: { tags: Tag[]; chosen: string[]; setChosen: (ids: string[]) => void; disabled: boolean; onCreate?: (name: string) => Promise<void> }) {
  const [search, setSearch] = useState('');
  const exact = tags.find(tag => normalized(tag.name) === normalized(search));
  const matching = tags.filter(tag => normalized(tag.name).includes(normalized(search)));
  const selected = tags.filter(tag => chosen.includes(tag.id));
  return <><label>پیداکردن برچسب برای انتخاب<input placeholder="نام دلخواه؛ مثلاً مناسب هدیه یا ویژه نمایندگی" value={search} maxLength={120} disabled={disabled} onChange={event => setSearch(event.target.value)} /></label>
    <p className="muted">نام برچسب دلخواه است؛ به گزینه‌هایی مثل «پرفروش» محدود نیست.</p>
    {onCreate && search.trim() && !exact && <button type="button" className="secondary" disabled={disabled || chosen.length >= 32} onClick={async () => { await onCreate(search.trim()); }}>ساخت و انتخاب «{search.trim()}»</button>}
    {exact && !chosen.includes(exact.id) && <button type="button" className="secondary" disabled={disabled || chosen.length >= 32} onClick={() => setChosen([...chosen, exact.id])}>انتخاب «{exact.name}»</button>}
    <p className="muted">{number(chosen.length)} برچسب انتخاب شده؛ حداکثر ۳۲ برچسب.</p>
    <div className="tag-chips">{selected.map(tag => <button type="button" className="secondary" key={tag.id} disabled={disabled} aria-label={`برداشتن برچسب ${tag.name} از انتخاب`} onClick={() => setChosen(chosen.filter(id => id !== tag.id))}>{tag.name} ×</button>)}</div>
    <div className="tag-choices">{matching.slice(0, 50).map(tag => <label className="check" key={tag.id}><input type="checkbox" checked={chosen.includes(tag.id)} disabled={disabled || (!chosen.includes(tag.id) && chosen.length >= 32)} onChange={event => setChosen(event.target.checked ? [...chosen, tag.id] : chosen.filter(id => id !== tag.id))} />{tag.name}</label>)}</div>
    {matching.length > 50 && <p className="muted">۵۰ نتیجه اول نمایش داده شده است؛ با جست‌وجو انتخاب را دقیق‌تر کنید.</p>}
    {!matching.length && <p className="muted">برچسبی با این عبارت پیدا نشد.{onCreate ? ' همین‌جا آن را بسازید؛ اتصال به کالا با ذخیرهٔ انتخاب نهایی انجام می‌شود.' : ' برچسب تازه را از بخش مدیریت برچسب‌ها بسازید.'}</p>}
  </>;
}

export function ProductTagEditor({ product, session, mutation, onSaved, refresh }: { product: Product; session: SessionData; mutation: Mutation; onSaved: (value: Product, label: string) => void; refresh: () => void }) {
  const remote = useContentRead(`${productPath(product.id)}/tags`, productTags);
  const manage = can(session, 'products.manage') && !product.archived_at;
  return <section className="content-section" aria-label="برچسب‌های کالا"><div className="section-heading"><h3>برچسب‌های این کالا</h3><button className="secondary" disabled={mutation.busy} onClick={refresh}>بازخوانی پرونده و برچسب‌ها</button></div>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}
    {remote.data && !remote.loading && (manage ? <SingleTags key={remote.data.revision} current={remote.data} product={product} mutation={mutation} onSaved={onSaved} /> : <><div className="tag-chips">{remote.data.items.map(tag => <span className="badge" key={tag.id}>{tag.name}</span>)}</div>{!remote.data.items.length && <Notice>برچسبی به این کالا متصل نیست.</Notice>}<p className="muted">برچسب‌ها برای این حساب فقط قابل مشاهده‌اند.</p></>)}
  </section>;
}

function SingleTags({ current, product, mutation, onSaved }: { current: ProductTagsData; product: Product; mutation: Mutation; onSaved: (value: Product, label: string) => void }) {
  const options = useTagOptions(), [chosen, setChosen] = useState(current.items.map(tag => tag.id)), [confirmed, setConfirmed] = useState(false);
  const confirmOthers = useUnsavedChanges(!sameIds(chosen, current.items.map(tag => tag.id)));
  useEffect(() => { setConfirmed(false); }, [chosen]);
  const known = options.items && current.items.every(tag => options.items!.some(item => item.id === tag.id));
  async function create(name: string) {
    const created = await mutation.run(async () => tagData(await request<unknown>('/admin/tags', { method: 'POST', json: { name } })));
    if (created) { setChosen(previous => [...new Set([...previous, created.id])]); options.reload(); }
  }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!confirmed || !known || !confirmOthers()) return;
    const result = await mutation.run(async () => {
      productTags(await request<unknown>(`${productPath(product.id)}/tags`, { method: 'PATCH', json: { expected_revision: current.revision, tag_ids: chosen, operation: 'replace', confirmed: true } }));
      return request<Product>(productPath(product.id));
    });
    if (result) onSaved(result, 'برچسب‌های کالا ذخیره شد؛ قیمت، موجودی و نمایش تغییری نکرد.');
  }
  return <>{!options.items && !options.error && <Busy />}{options.error && <Notice error>{options.error}<button className="secondary" onClick={options.reload}>بازخوانی فهرست برچسب‌ها</button></Notice>}
    {options.items && !known && <Notice error>یک برچسب قبلی در فهرست مرجع نیست؛ پرونده و برچسب‌ها را بازخوانی کنید. هیچ موردی خودکار حذف نمی‌شود.</Notice>}
    {options.items && known && <form onSubmit={save}><fieldset disabled={mutation.disabled}><TagChoices tags={options.items} chosen={chosen} setChosen={setChosen} disabled={mutation.disabled} onCreate={create} />
      <div className="confirmation"><p>فقط برچسب‌های انتخاب‌شده به این کالا متصل می‌مانند؛ اصل برچسب‌ها و کالا حذف نمی‌شوند.</p><label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />انتخاب نهایی برچسب‌های این کالا را تأیید می‌کنم.</label><button className="primary" disabled={!confirmed || sameIds(chosen, current.items.map(tag => tag.id))}>ذخیره برچسب‌های تأییدشده</button></div>
    </fieldset></form>}{mutation.error && <Notice error>{mutation.error}</Notice>}
  </>;
}

export function BulkProductTags({ selected, mutation, onRefresh, onSaved }: { selected: ProductSummary[]; mutation: Mutation; onRefresh: () => void; onSaved: () => void }) {
  const [current, setCurrent] = useState<ProductTagsData[] | null>(null), [error, setError] = useState('');
  const signature = selected.map(item => item.id).join(',');
  useEffect(() => {
    const controller = new AbortController(); setCurrent(null); setError('');
    const ids = selected.map(item => item.id);
    request<unknown>('/admin/products/tags/selection', { method: 'POST', json: { ids }, signal: controller.signal }).then(data => {
      const rows = tagSelection(data, ids); if (!controller.signal.aborted) setCurrent(rows);
    }).catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, [signature]);
  return <section className="inset" aria-label="برچسب گروهی کالاها"><h3>برچسب‌گذاری {number(selected.length)} کالای انتخاب‌شده</h3>
    {!current && !error && <Busy />}{error && <Notice error>{error}<button className="secondary" onClick={onRefresh}>بازخوانی کالاها و انتخاب دوباره</button></Notice>}
    {current && <BulkTagsForm selected={selected} current={current} mutation={mutation} onSaved={onSaved} />}
    {mutation.error && <Notice error>{mutation.error}</Notice>}
  </section>;
}

function BulkTagsForm({ selected, current, mutation, onSaved }: { selected: ProductSummary[]; current: ProductTagsData[]; mutation: Mutation; onSaved: () => void }) {
  const options = useTagOptions();
  const [chosen, setChosen] = useState<string[]>([]), [operation, setOperation] = useState('add'), [confirmed, setConfirmed] = useState(false);
  useEffect(() => { setConfirmed(false); }, [chosen, operation]);
  async function create(name: string) {
    const created = await mutation.run(async () => tagData(await request<unknown>('/admin/tags', { method: 'POST', json: { name } })));
    if (created) { setChosen(previous => [...new Set([...previous, created.id])]); options.reload(); }
  }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!confirmed || (!chosen.length && operation !== 'replace')) return;
    const result = await mutation.run(async () => tagSelection(await request<unknown>('/admin/products/tags/bulk', { method: 'PATCH', json: { items: current.map(item => ({ id: item.product_id, expected_revision: item.revision })), tag_ids: chosen, operation, confirmed: true } }), current.map(item => item.product_id)));
    if (result) onSaved();
  }
  return <>{!options.items && !options.error && <Busy />}{options.error && <Notice error>{options.error}</Notice>}
    <details><summary>بررسی برچسب فعلی کالاهای انتخاب‌شده</summary><ul className="selected-products">{current.map((item, index) => <li key={item.product_id}><bdi className="code">{selected[index]?.sku}</bdi> — {item.items.map(tag => tag.name).join('، ') || 'بدون برچسب'}</li>)}</ul></details>
    {options.items && <form onSubmit={save}><fieldset disabled={mutation.disabled}><label>روش تغییر گروهی برچسب‌ها<select value={operation} onChange={event => setOperation(event.target.value)}><option value="add">افزودن؛ برچسب‌های قبلی حفظ شوند</option><option value="remove">برداشتن فقط برچسب‌های انتخاب‌شده</option><option value="replace">جایگزینی تمام برچسب‌ها با این انتخاب</option></select></label>
      <TagChoices tags={options.items} chosen={chosen} setChosen={setChosen} disabled={mutation.disabled} onCreate={operation === 'remove' ? undefined : create} />
      <div className="confirmation"><p>{operation === 'replace' ? 'همه برچسب‌های قبلی این کالاها با انتخاب جدید جایگزین می‌شوند؛ انتخاب خالی یعنی برداشتن همه اتصال‌های برچسب.' : 'فقط اتصال برچسب‌های مشخص‌شده تغییر می‌کند؛ قیمت، موجودی و نمایش دست‌نخورده می‌مانند.'}</p><label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />کالاهای انتخاب‌شده، روش تغییر و برچسب‌ها را تأیید می‌کنم.</label>
        <button type="submit" className="primary" disabled={!confirmed || (!chosen.length && operation !== 'replace')}>ذخیره گروهی برچسب‌های تأییدشده</button></div>
    </fieldset></form>}
  </>;
}
import { useUnsavedChanges } from './form-safety';
