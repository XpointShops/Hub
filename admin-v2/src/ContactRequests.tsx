import { useState } from 'react';
import { download, message, request } from './api';
import { useCatalogWrite } from './catalog-hooks';
import { useContentRead } from './content-hooks';
import { pageData } from './content-model';
import { Busy, Notice, Pagination, date } from './ui';
import { confirmDiscard, useUnsavedChanges } from './form-safety';
const labels = { new: 'جدید', following: 'در حال پیگیری', contacted: 'تماس گرفته شد', closed: 'بسته‌شده', erased: 'شماره پاک شده', expired: 'مهلت نگهداری گذشته' };
type Status = keyof typeof labels;
interface Contact { id: string; product_id: string | null; product_name: string; product_sku: string; phone: string | null; note: string | null; status: Status; created_at: string; updated_at: string; expires_at: string; consent_at: string; revision: string }
function contact(value: unknown): Contact {
  const row = value as Contact;
  if (!row || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.id) || typeof row.product_name !== 'string' || typeof row.product_sku !== 'string' || !Object.hasOwn(labels, row.status) || row.phone !== null && !/^09[0-9]{9}$/.test(row.phone) || row.note !== null && (typeof row.note !== 'string' || row.note.length > 1000) || !/^[a-f0-9]{64}$/.test(row.revision) || ['created_at', 'updated_at', 'consent_at', 'expires_at'].some(key => !Number.isFinite(Date.parse(row[key as 'created_at'])))) throw new Error('پاسخ درخواست تماس معتبر نیست؛ فهرست را بازخوانی کنید.');
  return row;
}
const contactPage = (value: unknown) => pageData(value, contact);
interface Customer { id: string; phone: string; full_name: string; request_count: number; first_requested_at: string; last_requested_at: string; consent_at: string; revision: string }
function customer(value: unknown): Customer {
  const row = value as Customer;
  if (!row || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.id) || typeof row.phone !== 'string' || !/^09[0-9]{9}$/.test(row.phone) || typeof row.full_name !== 'string' || !Number.isSafeInteger(row.request_count) || row.request_count < 1 || !/^[a-f0-9]{64}$/.test(row.revision) || ['first_requested_at', 'last_requested_at', 'consent_at'].some(key => !Number.isFinite(Date.parse(row[key as 'last_requested_at'])))) throw new Error('پاسخ فهرست مشتریان معتبر نیست؛ بازخوانی کنید.');
  return row;
}
const customerPage = (value: unknown) => pageData(value, customer);
export function Customers() {
  const [offset, setOffset] = useState(0), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const remote = useContentRead(`/admin/customers?offset=${offset}&limit=25`, customerPage);
  async function exportCustomers() { if (!window.confirm('فایل Excel شامل نام و شماره مشتریان است. فقط برای پیگیری مجاز دریافت و در جای امن نگهداری شود. ادامه می‌دهید؟')) return; setBusy(true); setError(''); try { await download('/admin/customers/export.xlsx', 'xpoint-customers.xlsx', { method: 'POST', json: { confirmed: true } }); } catch (reason) { setError(message(reason)); } finally { setBusy(false); } }
  async function eraseCustomer(row: Customer) { if (!window.confirm('نام و شماره این مشتری از دفتر مشتریان و شماره/یادداشت درخواست‌های مرتبط پاک شود؟ فایل‌های Excel قبلاً دریافت‌شده باید جداگانه پاک شوند.')) return; setBusy(true); setError(''); try { await request(`/admin/customers/${row.id}/erase`, { method: 'POST', json: { expected_revision: row.revision, confirmed: true } }); remote.reload(); } catch (reason) { setError(message(reason)); remote.reload(); } finally { setBusy(false); } }
  return <><header className="page-heading"><span className="eyebrow">دفتر خصوصی بازاریابی</span><h1>مشتریان</h1><p>نام و شماره با رضایت مشتری ذخیره می‌شود؛ با پایان مهلت درخواست تماس از این دفتر حذف نمی‌شود و برای پیگیری بعدی قابل دریافت است.</p></header><section className="panel"><div className="section-heading"><h2>نام و شماره‌های ثبت‌شده</h2><div className="actions"><button className="secondary" disabled={busy || !remote.data?.total} onClick={exportCustomers}>دریافت Excel مشتریان</button><button className="secondary" onClick={remote.reload}>بازخوانی فهرست</button></div></div><p className="muted">نام و شماره توسط کاربر وارد شده و تأیید هویت نشده است. رضایت برای پاسخ و پیگیری است، نه پیامک تبلیغاتی. پاک‌کردن از دفتر، اطلاعات تماس درخواست‌های مرتبط را هم پاک می‌کند؛ نسخه‌های پشتیبان و Excel سیاست نگهداری جدا دارند.</p>
    {error && <Notice error>{error}</Notice>}{remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}{remote.data && <><p>{new Intl.NumberFormat('fa-IR').format(remote.data.total)} مشتری ثبت‌شده</p><div className="customer-list">{remote.data.items.map(row => <article className="customer-card" key={row.id}><div><h3>{row.full_name}</h3><a href={`tel:${row.phone}`} aria-label={`تماس با مشتری ${row.phone}`}><bdi>{row.phone}</bdi></a><p>اولین ثبت: {date(row.first_requested_at)}</p><small>آخرین درخواست: {date(row.last_requested_at)} · {new Intl.NumberFormat('fa-IR').format(row.request_count)} درخواست</small></div><button className="secondary danger" disabled={busy} onClick={() => eraseCustomer(row)}>پاک‌کردن اطلاعات مشتری</button></article>)}</div>{!remote.data.items.length && <Notice>هنوز مشتری با رضایت ثبت در دفتر ثبت نشده است.</Notice>}<Pagination offset={offset} limit={25} total={remote.data.total} onChange={setOffset} /></>}
  </section></>;
}
export function ContactRequests() {
  const [status, setStatus] = useState('new'), [q, setQ] = useState(''), [search, setSearch] = useState(''), [offset, setOffset] = useState(0), [selected, setSelected] = useState<Contact | null>(null);
  const remote = useContentRead(`/admin/contact-requests?${new URLSearchParams({ offset: String(offset), limit: '25', q: search, ...(status ? { status } : {}) })}`, contactPage);
  return <><header className="page-heading"><span className="eyebrow">پیگیری بازاریابی</span><h1>درخواست‌های تماس</h1><p>درخواست واقعی مشتری درباره محصول؛ جدا از آمار بی‌نام کاتالوگ. ثبت درخواست به‌معنی سفارش یا رزرو نیست.</p></header><section className="panel"><div className="section-heading"><h2>صندوق درخواست‌ها</h2><button className="secondary" onClick={remote.reload}>بازخوانی فهرست</button></div>
    <form className="inline-search" onSubmit={e => { e.preventDefault(); setSearch(q); setOffset(0); }}><label>وضعیت درخواست<select value={status} onChange={e => { setStatus(e.target.value); setOffset(0); }}><option value="">همه</option>{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>نام یا کد محصول<input maxLength={160} value={q} onChange={e => setQ(e.target.value)} /></label><button className="secondary">جست‌وجو</button></form>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}{remote.data && <><div className="account-list">{remote.data.items.map(row => <button className="account" key={row.id} onClick={() => { if (confirmDiscard()) setSelected(row); }}><span><strong>{row.product_name}</strong><small><bdi>{row.product_sku}</bdi> · {labels[row.status]}</small></span><span><bdi>{row.phone || 'شماره در دسترس نیست'}</bdi><small>{date(row.created_at)}</small></span></button>)}</div>{!remote.data.items.length && <Notice>درخواستی با این فیلتر پیدا نشد.</Notice>}<Pagination offset={offset} limit={25} total={remote.data.total} onChange={setOffset} /></>}
  </section>{selected && <ContactEditor key={selected.id + selected.revision} row={selected} onSaved={value => { setSelected(value); remote.reload(); }} onClose={() => { if (confirmDiscard()) { setSelected(null); remote.reload(); } }} />}</>;
}
function ContactEditor({ row, onSaved, onClose }: { row: Contact; onSaved: (row: Contact) => void; onClose: () => void }) {
  const [status, setStatus] = useState(row.status), [note, setNote] = useState(row.note ?? '');
  const mutation = useCatalogWrite(); useUnsavedChanges(status !== row.status || note !== (row.note ?? ''));
  const editable = !['erased', 'expired'].includes(row.status);
  async function save() { const value = await mutation.run(async () => contact(await request(`/admin/contact-requests/${row.id}`, { method: 'PATCH', json: { status, note: note.trim() || null, expected_revision: row.revision, confirmed: true } }))); if (value) onSaved(value); }
  async function erase() { if (!window.confirm('شماره و یادداشت این مشتری از درخواست پاک شوند؟ این عملیات قابل بازگشت نیست.')) return; const value = await mutation.run(async () => contact(await request(`/admin/contact-requests/${row.id}/erase`, { method: 'POST', json: { expected_revision: row.revision, confirmed: true } }))); if (value) onSaved(value); }
  return <section className="panel" aria-label="پیگیری درخواست تماس"><div className="section-heading"><h2>{row.product_name}</h2><button className="secondary" onClick={onClose}>بستن پیگیری</button></div><p><bdi>{row.product_sku}</bdi> · اجازه تماس ثبت شده: {date(row.consent_at)}</p><p className="muted">شماره و یادداشت پس از پایان مهلت ۹۰روزه نمایش داده نمی‌شوند. برای حذف زودتر، «پاک‌کردن شماره و یادداشت» را بزنید.</p>
    {row.phone && <a className="button-link" href={`tel:${row.phone}`}>تماس با مشتری · <bdi>{row.phone}</bdi></a>}
    {editable && <form onSubmit={e => { e.preventDefault(); void save(); }}><fieldset disabled={mutation.disabled}><label htmlFor="contactFollowupStatus">نتیجه پیگیری</label><select id="contactFollowupStatus" value={status} onChange={e => setStatus(e.target.value as Status)}>{Object.entries(labels).filter(([value]) => !['erased', 'expired'].includes(value)).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><label>یادداشت پیگیری<textarea value={note} maxLength={1000} onChange={e => setNote(e.target.value)} /></label></fieldset><div className="actions"><button className="primary" disabled={mutation.disabled}>ذخیره پیگیری</button><button type="button" className="danger" disabled={mutation.disabled} onClick={erase}>پاک‌کردن شماره و یادداشت</button></div></form>}
    {mutation.error && <Notice error>{mutation.error}</Notice>}{mutation.uncertain && <Notice error>نتیجه ذخیره هنوز تأیید نشده است؛ فهرست را بازخوانی کنید و دوباره ارسال نکنید.</Notice>}
  </section>;
}
