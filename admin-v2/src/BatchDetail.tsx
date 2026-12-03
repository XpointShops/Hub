import { useState } from 'react';
import { download, message, request } from './api';
import { actionLabels, fieldLabels, statusLabels } from './import-options';
import { Busy, Notice, Pagination, Value, date, number } from './ui';
import type { RowPage } from './types';

export function BatchDetail({ initial, canWrite = true, onChange }: {
  initial: RowPage; canWrite?: boolean; onChange?: (page: RowPage) => void;
}) {
  const [page, setPage] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [snapshotConfirmed, setSnapshotConfirmed] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const batch = page.batch;
  const endpoint = `/admin/imports/${encodeURIComponent(batch.id)}`;
  const snapshot = batch.scope_json.inventory_policy === 'complete_snapshot';
  const actionable = Number(batch.summary_json.add ?? 0) + Number(batch.summary_json.update ?? 0);
  async function refresh(offset = page.offset) {
    setBusy(true); setError(''); setConfirmed(false); setSnapshotConfirmed(false);
    try {
      const updated = await request<RowPage>(`${endpoint}?offset=${offset}&limit=100`);
      setPage(updated); onChange?.(updated); setNeedsRefresh(false);
    }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  async function operate(operation: 'apply' | 'rollback') {
    setBusy(true); setError('');
    try {
      await request(`${endpoint}/${operation}`, { method: 'POST', json: operation === 'apply' ? {
        preview_digest: batch.summary_json.preview_digest, confirmed: true,
        snapshot_confirmed: snapshotConfirmed,
      } : { confirmed: true } });
      setConfirmed(false); setSnapshotConfirmed(false);
      await refresh(0);
    } catch (error) {
      setError(`${message(error)} نتیجه را از سرور بازخوانی کنید؛ درخواست را خودکار تکرار نکردیم.`);
      setNeedsRefresh(true);
    } finally { setBusy(false); }
  }
  async function getFile(type: 'source' | 'report.csv') {
    setBusy(true); setError('');
    try { await download(`${endpoint}/${type}`, type === 'source' ? batch.original_filename : `import-${batch.id}.csv`); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <section className="panel" aria-label="پیش‌نمایش و نتیجه ورود فایل">
    <div className="section-heading"><div><span className="eyebrow">رسید ورود اطلاعات</span>
      <h2>{batch.original_filename}</h2><p className="muted">{date(batch.created_at)} · {statusLabels[batch.status] ?? batch.status}</p></div>
      <div className="actions"><button className="secondary" disabled={busy} onClick={() => getFile('report.csv')}>گزارش خطا و هشدار</button>
        <button className="text-button" disabled={busy} onClick={() => getFile('source')}>فایل اصلی</button>
        <button className="text-button" disabled={busy} onClick={() => refresh()}>بازخوانی نتیجه</button></div></div>
    <h3 className="import-summary-heading">{batch.status === 'rolled_back' ? 'خلاصه طرح اولیه فایل؛ تغییرات برگشت داده شده‌اند' : 'خلاصه تغییرات فایل'}</h3>
    <div className="summary-strip">{Object.entries(actionLabels).map(([key, label]) =>
      <div key={key}><strong>{number(Number(batch.summary_json[key] ?? 0))}</strong><span>{label}</span></div>)}</div>
    {error && <Notice error>{error}</Notice>}
    {busy && <Busy />}
    {batch.status === 'applied' && <Notice>تغییرات در دیتابیس ذخیره شدند. این عملیات به‌تنهایی چیزی روی سایت عمومی منتشر نمی‌کند.</Notice>}
    {batch.status === 'rolled_back' && <Notice>تغییرات این فایل برگشت داده شدند. محصولات تازه آرشیو شده‌اند، نه حذف.</Notice>}
    {batch.status === 'previewed' && Number(batch.summary_json.error) > 0 && <Notice error>ابتدا ردیف‌های خطادار را در فایل اصلاح کنید و پیش‌نمایش تازه بگیرید. هیچ تغییری اعمال نشده است.</Notice>}
    {canWrite && (batch.status === 'applied' || (page.can_apply && actionable > 0)) && <div className="confirmation">
      <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={busy} />
        {batch.status === 'applied' ? 'برگشت این فایل و آرشیوشدن محصولات تازه را تأیید می‌کنم.' : 'پیش‌نمایش، واحد قیمت و هشدارها را بررسی کردم؛ تغییرات را تأیید می‌کنم.'}</label>
      {snapshot && batch.status === 'previewed' && <label className="check"><input type="checkbox" checked={snapshotConfirmed}
        onChange={event => setSnapshotConfirmed(event.target.checked)} disabled={busy} />کامل‌بودن فایل و ناموجودشدن کدهای غایب در محدوده مشخص‌شده را دوباره تأیید می‌کنم.</label>}
      <button className={batch.status === 'applied' ? 'danger' : 'primary'} disabled={busy || needsRefresh || !confirmed ||
        (snapshot && batch.status === 'previewed' && !snapshotConfirmed)}
        onClick={() => operate(batch.status === 'applied' ? 'rollback' : 'apply')}>
        {batch.status === 'applied' ? 'برگشت تغییرات این فایل' : 'اعمال تغییرات تأییدشده'}</button>
    </div>}
    <p className="muted import-table-hint">برای دیدن همه ستون‌ها جدول را افقی پیمایش کنید. کد کالا به‌صورت کامل و با صفرهای ابتدا نمایش داده می‌شود.</p>
    <div className="table-scroll" tabIndex={0} role="region" aria-label="ردیف‌های فایل؛ قابل پیمایش افقی با صفحه‌کلید و لمس"><table><caption className="sr-only">ردیف‌های فایل و تغییرات پیشنهادی</caption>
      <thead><tr><th scope="col">ردیف</th><th scope="col">کد کالا</th><th scope="col">{batch.status === 'rolled_back' ? 'عملیات اولیه' : 'نتیجه'}</th><th scope="col">تغییرات و پیام‌ها</th></tr></thead>
      <tbody>{page.items.map(row => <tr key={row.row_number}><td>{row.normalized_data.source_row == null ? 'محدوده موجودی' : number(row.normalized_data.source_row)}</td>
        <td><bdi dir="ltr" className="code import-sku">{row.sku ?? '—'}</bdi></td><td><span className={`badge ${row.action === 'error' ? 'bad' : ''}`}>{actionLabels[row.action] ?? row.action}</span></td>
        <td><dl className="changes">{Object.entries(row.normalized_data.changes ?? {}).map(([key, value]) =>
          <div key={key}><dt>{fieldLabels[key] ?? key}</dt><dd><Value value={value} /></dd></div>)}</dl>
          {row.errors.map((issue, index) => <p className="issue" key={`e${index}`}>{issue.message}</p>)}
          {row.normalized_data.warnings?.map((issue, index) => <p className="warning" key={`w${index}`}>{issue.message}</p>)}
          {!!row.normalized_data.category_suggestions?.length && <p className="muted">پیشنهاد، بدون اعمال خودکار: {row.normalized_data.category_suggestions.map(path => path.join(' ← ')).join(' / ')}</p>}
        </td></tr>)}</tbody></table></div>
    <Pagination offset={page.offset} limit={page.limit} total={page.total} onChange={offset => { if (!busy) void refresh(offset); }} />
  </section>;
}
