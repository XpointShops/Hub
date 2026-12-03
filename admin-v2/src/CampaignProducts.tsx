import { useEffect, useState } from 'react';
import { request, message } from './api';
import { useContentRead } from './content-hooks';
import { Busy, Notice, Pagination, number } from './ui';

interface Choice { id: string; sku: string; name: string; is_draft: boolean; archived: boolean }
export function campaignProducts(value: unknown): { items: Choice[]; total: number; offset: number; limit: number } {
  const row = value as { items: Choice[]; total: number; offset: number; limit: number };
  if (!row || !Array.isArray(row.items) || !Number.isSafeInteger(row.total) || row.total < 0 || !Number.isSafeInteger(row.offset) || row.offset < 0 || !Number.isSafeInteger(row.limit) || row.limit < 1 || row.limit > 2000 || row.items.length > row.limit || row.items.length > row.total) throw new Error('فهرست محصولات جشنواره کامل نیست.');
  for (const item of row.items) if (!item || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(item.id) || typeof item.sku !== 'string' || typeof item.name !== 'string' || typeof item.is_draft !== 'boolean' || typeof item.archived !== 'boolean') throw new Error('اطلاعات محصول جشنواره معتبر نیست.');
  if (new Set(row.items.map(item => item.id)).size !== row.items.length) throw new Error('فهرست کالاها تکراری است.');
  return row;
}

/** Only reads the minimal marketing selection endpoint; never changes products/tags. */
export function CampaignProducts({ campaignId, selected, onChange, disabled }: { campaignId?: string; selected: string[]; onChange: (value: string[]) => void; disabled: boolean }) {
  const [query, setQuery] = useState(''), [search, setSearch] = useState(''), [offset, setOffset] = useState(0);
  const [known, setKnown] = useState<Record<string, Choice>>({}), [selectedError, setSelectedError] = useState(''), [epoch, setEpoch] = useState(0);
  const remote = useContentRead(`/admin/campaign-products?${new URLSearchParams({ q: search, offset: String(offset), limit: '25' })}`, campaignProducts);
  useEffect(() => {
    if (remote.data) setKnown(previous => ({ ...previous, ...Object.fromEntries(remote.data!.items.map(row => [row.id, row])) }));
  }, [remote.data]);
  useEffect(() => {
    if (!campaignId) return;
    const controller = new AbortController(); setSelectedError('');
    request<unknown>(`/admin/campaigns/${encodeURIComponent(campaignId)}/products`, { signal: controller.signal })
      .then(value => { const result = campaignProducts(value); if (!controller.signal.aborted) setKnown(previous => ({ ...previous, ...Object.fromEntries(result.items.map(row => [row.id, row])) })); })
      .catch(error => { if (!controller.signal.aborted) setSelectedError(message(error)); });
    return () => controller.abort();
  }, [campaignId, epoch]);
  function toggle(id: string) { onChange(selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id].sort()); }
  return <section className="campaign-product-picker" aria-label="انتخاب محصولات جشنواره">
    <p className="muted">کلیک، دستهٔ مشترک کالاهای انتخابی را باز می‌کند؛ محصولات جشنواره با تگ نام آن، بالای فهرست پیشنهادی می‌آیند و بقیهٔ کالاهای دسته هم باقی می‌مانند. اگر دستهٔ مشترک نداشته باشند، مقصد کل کاتالوگ است. کالای مخفی یا پیش‌نویس عمومی نمی‌شود.</p>
    <div className="section-heading"><strong>{number(selected.length)} کالای انتخاب‌شده</strong>{selected.length > 0 && <button type="button" className="secondary" disabled={disabled} onClick={() => onChange([])}>برداشتن همه انتخاب‌ها</button>}</div>
    {selectedError && <Notice error>{selectedError}<button type="button" className="secondary" onClick={() => setEpoch(value => value + 1)}>بازخوانی نام کالاهای انتخاب‌شده</button></Notice>}
    <ul className="campaign-selected-products">{selected.map(id => <li key={id}><span>{known[id]?.name ?? 'کالای انتخاب‌شده'} <bdi>{known[id]?.sku ?? id}</bdi>{known[id]?.archived ? ' · آرشیوشده؛ از انتخاب بردارید' : ''}</span><button type="button" className="secondary" disabled={disabled} aria-label={`برداشتن ${known[id]?.name ?? id}`} onClick={() => toggle(id)}>×</button></li>)}</ul>
    <div className="inline-search"><label>جست‌وجوی نام یا کد کالا<input value={query} maxLength={160} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); setSearch(query); setOffset(0); } }} /></label><button type="button" className="secondary" disabled={disabled} onClick={() => { setSearch(query); setOffset(0); }}>جست‌وجوی کالاها</button></div>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}<button type="button" className="secondary" onClick={remote.reload}>تلاش دوباره</button></Notice>}
    {remote.data && <><div className="campaign-product-choices">{remote.data.items.map(row => <label className="check" key={row.id}><input type="checkbox" checked={selected.includes(row.id)} disabled={disabled || row.archived || !selected.includes(row.id) && selected.length >= 2000} onChange={() => toggle(row.id)} /><span>{row.name}<small><bdi>{row.sku}</bdi>{row.is_draft ? ' · پیش‌نویس' : ''}</small></span></label>)}</div>{!remote.data.items.length && <p>کالایی با این نام یا کد پیدا نشد.</p>}<Pagination offset={offset} limit={25} total={remote.data.total} onChange={setOffset} /></>}
  </section>;
}
