import { useState } from 'react';
import { modes, statusLabels } from './import-options';
import { Busy, Notice, Pagination, date, useRemote } from './ui';
import { BatchDetail } from './BatchDetail';
import { canImport } from './ImportCenter';
import type { SessionData } from '@xpoint/catalog-client';
import type { BatchPage, RowPage } from './types';

export function History() {
  const [offset, setOffset] = useState(0);
  const { data, loading, error, reload } = useRemote<BatchPage>(`/admin/imports?offset=${offset}&limit=25`);
  return <><header className="page-heading"><span className="eyebrow">هر فایل، یک رسید قابل پیگیری</span><h1>تاریخچه ورود اطلاعات</h1>
    <p>فایل‌ها، نتیجه اعمال و برگشت تغییرات را اینجا بررسی کنید.</p></header>
    <section className="panel"><div className="section-heading"><h2>فایل‌های ثبت‌شده</h2><button className="secondary" onClick={reload}>بازخوانی</button></div>
      {loading && <Busy />}{error && <Notice error>{error}</Notice>}
      {data && !data.items.length && <Notice>هنوز فایلی ثبت نکرده‌اید. از مرکز به‌روزرسانی، فایل جدید انتخاب کنید.</Notice>}
      {data && data.items.length > 0 && <><p className="muted">در گوشی، برای دیدن همه ستون‌ها جدول را افقی بکشید.</p><div className="table-scroll" tabIndex={0} role="region" aria-label="جدول فایل‌ها؛ قابل پیمایش افقی"><table><thead><tr><th>نام فایل</th><th>نوع تغییر</th><th>وضعیت</th><th>زمان ثبت</th><th>عملیات</th></tr></thead>
        <tbody>{data.items.map(batch => <tr key={batch.id}><td><bdi>{batch.original_filename}</bdi></td><td>{modes.find(mode => mode.id === batch.mode)?.title ?? batch.mode}</td>
          <td><span className="badge">{statusLabels[batch.status] ?? batch.status}</span></td><td>{date(batch.created_at)}</td><td><a href={`#/history/${batch.id}`}>مشاهده جزئیات</a></td></tr>)}</tbody></table></div>
        <Pagination offset={offset} limit={25} total={data.total} onChange={setOffset} /></>}
    </section></>;
}
export function HistoryDetail({ id, session }: { id: string; session: SessionData }) {
  const { data, loading, error, reload } = useRemote<RowPage>(`/admin/imports/${encodeURIComponent(id)}`);
  const canWrite = data && canImport(session, data.batch.mode) && (session.is_owner || data.batch.created_by_id === session.user_id)
    && (data.batch.mode !== 'combined' || !data.batch.scope_json.inventory_policy || canImport(session, 'inventory'));
  return <><header className="page-heading"><a href="#/history">بازگشت به تاریخچه</a><h1>جزئیات فایل</h1></header>
    {loading && <Busy />}{error && <><Notice error>{error}</Notice><button className="secondary" onClick={reload}>تلاش دوباره</button></>}
    {data && <BatchDetail key={data.batch.id} initial={data} canWrite={Boolean(canWrite)} />}</>;
}
