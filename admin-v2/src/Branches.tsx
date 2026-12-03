import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { SessionData } from '@xpoint/catalog-client';
import { request, message } from './api';
import { can } from './catalog-model';
import { Busy, Notice, number, useRemote } from './ui';
import { useUnsavedChanges } from './form-safety';
import { branchDigits, branchPhones, branchPin } from './branch-fields';
import seed from '../../branches-v2/seed.json';
import provinces from '../../branches-v2/source/assets/provinces.json';
import './branches.css';

export interface BranchRecord {
  id: string; name: string; category: string; status: string; province: string; city: string;
  address: string; phone: string; phones: string[]; hours: string; latitude?: number | null; longitude?: number | null;
  neshanUrl?: string | null; photo?: { src: string; width: number; height: number } | null;
  locationMethod?: string | null; locationCode?: string | null;
}
export interface BranchDocument { updatedAt: string; source?: string | null; nextBranchNumber?: number; branches: BranchRecord[] }
interface Directory { document: BranchDocument | null; revision: string; published_revision: string | null; has_unpublished_changes: boolean }
const types: Record<string, string> = { xpoint: 'ایکس‌پوینت', maadiran: 'مادیران', kanon: 'کانون', xvision: 'ایکس‌ویژن‌شاپ' };
const provinceNames = provinces.features.map(f => f.properties['name:fa']).sort((a, b) => a.localeCompare(b, 'fa'));
const normalize = (text: string) => text.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\u200c/g, ' ').trim().toLowerCase();
const blank = (): BranchRecord => ({ id: '', name: '', category: 'xpoint', status: 'فعال', province: '', city: '', address: '', phone: '', phones: [], hours: '', latitude: null, longitude: null });

export function Branches({ session }: { session: SessionData }) {
  const remote = useRemote<Directory>('/admin/branches');
  const [base, setBase] = useState<Directory | null>(null), [draft, setDraft] = useState<BranchDocument | null>(null);
  const [editing, setEditing] = useState<BranchRecord | null>(null), [editDirty, setEditDirty] = useState(false);
  const [q, setQ] = useState(''), [type, setType] = useState(''), [province, setProvince] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const writable = can(session, 'branches.manage'), publisher = can(session, 'catalog.publish');
  const dirty = JSON.stringify(draft) !== JSON.stringify(base?.document ?? null);
  useUnsavedChanges(dirty || editDirty, busy);
  useEffect(() => {
    if (remote.data) { setBase(remote.data); setDraft(structuredClone(remote.data.document)); setConfirmed(false); }
  }, [remote.data]);
  function load(value: Directory) { setBase(value); setDraft(structuredClone(value.document)); setConfirmed(false); }
  async function save() {
    if (!base || !draft || busy || editing) return;
    setBusy(true); setError(''); setNotice('');
    try { load(await request<Directory>('/admin/branches', { method: 'PUT', json: { expected_revision: base.revision, document: draft, confirmed: true } })); setNotice('پیش‌نویس شعب ذخیره شد؛ فهرست عمومی هنوز تغییر نکرده است.'); }
    catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  async function publish() {
    if (!base || !confirmed || dirty || editing || busy) return;
    setBusy(true); setError(''); setNotice('');
    try { load(await request<Directory>('/admin/branches/publish', { method: 'POST', json: { expected_revision: base.revision, confirmed: true } })); setNotice('فهرست تأییدشدهٔ شعب منتشر شد.'); }
    catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  function start(record?: BranchRecord) {
    if (editDirty && !window.confirm('تغییرات فرم ذخیره نشده؛ کنار گذاشته شود؟')) return;
    setEditing(structuredClone(record ?? blank())); setEditDirty(false);
  }
  function remove(record: BranchRecord) {
    if (!draft || !window.confirm(`«${record.name}» از پیش‌نویس حذف شود؟ فهرست عمومی تا انتشار تغییر نمی‌کند.`)) return;
    setDraft({ ...draft, branches: draft.branches.filter(b => b.id !== record.id) }); setConfirmed(false);
  }
  function update(record: BranchRecord) {
    if (!draft) return;
    const next = Math.max(draft.nextBranchNumber ?? 1, ...draft.branches.map(b => Number(b.id.slice(7)) + 1));
    const saved = { ...record, id: record.id || `branch-${String(next).padStart(3, '0')}` };
    setDraft({ ...draft, nextBranchNumber: record.id ? next : next + 1, branches: record.id ? draft.branches.map(b => b.id === record.id ? saved : b) : [...draft.branches, saved] });
    setEditing(null); setEditDirty(false); setConfirmed(false);
  }
  const rows = (draft?.branches ?? []).filter(b => (!type || b.category === type) && (!province || b.province === province) && (!q || normalize([b.name, b.city, b.province, b.address].join(' ')).includes(normalize(q))));
  return <><header className="page-heading"><span className="eyebrow">از کاتالوگ تا فروشگاه</span><h1>شعب و محل خرید</h1><p>آدرس، تماس، ساعت کاری و موقعیت شعب؛ با همان حساب مدیریت کاتالوگ.</p><a className="secondary" href="/branches/" target="_blank" rel="noopener noreferrer">مشاهده نقشهٔ منتشرشده ↗</a></header>
    {remote.loading && <Busy />}{(remote.error || error) && <Notice error>{remote.error || error}</Notice>}{notice && <Notice>{notice}</Notice>}
    {base && !draft && <section className="panel"><h2>آماده‌سازی فهرست شعب</h2><p>هنوز داده‌ای در نسخهٔ ۲ وارد نشده است. کپی فهرست عمومی انتقال داده می‌شود؛ هیچ شعبه‌ای در سایت قبلی تغییر نمی‌کند.</p>{writable && <button className="primary" onClick={() => setDraft(structuredClone(seed) as BranchDocument)}>آماده‌سازی {number(seed.branches.length)} شعبه برای بررسی</button>}</section>}
    {draft && <><div className="branch-summary"><span><strong>{number(draft.branches.length)}</strong> شعبه</span><span><strong>{number(draft.branches.filter(b => b.status === 'فعال').length)}</strong> فعال</span><span><strong>{number(new Set(draft.branches.map(b => b.province)).size)}</strong> استان</span><span>{dirty ? 'تغییرات ذخیره‌نشده' : base?.has_unpublished_changes ? 'در انتظار تأیید بازاریابی' : 'هماهنگ با نسخهٔ منتشرشده'}</span></div>
      <section className="panel"><div className="section-heading"><h2>فهرست شعب</h2><div className="actions">{writable && <button className="primary" disabled={busy} onClick={() => start()}>افزودن شعبه</button>}<button className="secondary" disabled={busy || dirty || editDirty} onClick={remote.reload}>دریافت نسخهٔ تازه</button></div></div>
        <div className="branch-filters"><label>جست‌وجوی نام، شهر یا آدرس<input type="search" value={q} onChange={e => setQ(e.target.value)} /></label><label>نوع فروشگاه<select value={type} onChange={e => setType(e.target.value)}><option value="">همه</option>{Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label>استان<select value={province} onChange={e => setProvince(e.target.value)}><option value="">همه استان‌ها</option>{provinceNames.map(name => <option key={name}>{name}</option>)}</select></label></div>
        <p className="muted">{number(rows.length)} نتیجه</p><div className="branch-management-list">{rows.map(branch => <article key={branch.id} className="branch-management-card">
          {branch.photo && <img src={`/branches/${branch.photo.src}`} alt={`سردرب ${branch.name}`} width={branch.photo.width} height={branch.photo.height} loading="lazy" />}
          <div><small>{types[branch.category]} · {branch.province} / {branch.city}</small><h3>{branch.name}</h3><p>{branch.address}</p><p><bdi>{branch.phone || 'شماره ثبت نشده'}</bdi> · {branch.status}</p><div className="actions">{writable && <><button className="secondary" disabled={busy} onClick={() => start(branch)}>ویرایش {branch.name}</button><button className="secondary" disabled={busy || !!editing} onClick={() => remove(branch)}>حذف از پیش‌نویس</button></>}{branch.latitude != null && branch.longitude != null && <a href={`https://neshan.org/maps/routing/car/destination/${branch.latitude},${branch.longitude}`} target="_blank" rel="noopener noreferrer">نمایش مسیر ↗</a>}</div></div>
        </article>)}</div>{!rows.length && <Notice>شعبه‌ای با این فیلترها پیدا نشد؛ جست‌وجو یا استان را تغییر دهید.</Notice>}</section>
      {editing && writable && <BranchEditor key={editing.id || 'new'} record={editing} onChange={() => setEditDirty(true)} onSave={update} onCancel={() => { if (!editDirty || window.confirm('تغییرات فرم کنار گذاشته شود؟')) { setEditing(null); setEditDirty(false); } }} />}
      <section className="panel branch-publication"><h2>ذخیره و انتشار شعب</h2><p>ذخیرهٔ پیش‌نویس جدا از انتشار عمومی است؛ تأیید با مدیر دارای دسترسی انتشار است.</p>{writable && <div className="actions"><button className="primary" disabled={!dirty || busy || !!editing} onClick={save}>{busy ? 'در حال انجام…' : 'ذخیرهٔ پیش‌نویس شعب'}</button><button className="secondary" disabled={!dirty || busy || !!editing} onClick={() => { if (window.confirm('تغییرات ذخیره‌نشده کنار گذاشته شود؟')) { setDraft(structuredClone(base?.document ?? null)); setConfirmed(false); } }}>کنارگذاشتن تغییرات</button></div>}
        {publisher && <><label className="check"><input type="checkbox" checked={confirmed} disabled={busy || dirty || !!editing} onChange={e => setConfirmed(e.target.checked)} />فهرست ذخیره‌شده را بررسی کرده‌ام و انتشارش را تأیید می‌کنم.</label><button className="primary" disabled={busy || dirty || !!editing || !confirmed || !base?.has_unpublished_changes} onClick={publish}>انتشار فهرست تأییدشدهٔ شعب</button></>}
      </section></>}
  </>;
}

function BranchEditor({ record, onSave, onCancel, onChange }: { record: BranchRecord; onSave: (value: BranchRecord) => void; onCancel: () => void; onChange: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  const [value, setValue] = useState(record), [error, setError] = useState('');
  const [pin, setPin] = useState('');
  const change = (key: keyof BranchRecord, text: string) => { setValue(previous => ({ ...previous, [key]: text })); onChange(); };
  const [lat, setLat] = useState(String(record.latitude ?? '')), [lon, setLon] = useState(String(record.longitude ?? ''));
  function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    const latitude = Number(branchDigits(lat)), longitude = Number(branchDigits(lon));
    const phone = branchDigits(value.phone);
    const phones = phone === record.phone ? record.phones : branchPhones(phone);
    if (phones.some(p => !/^0[0-9]{10}$/.test(p))) { setError('هر شماره تماس باید ۱۱ رقم و با صفر آغاز شود.'); return; }
    if (!lat.trim() || !lon.trim() || !Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < 24 || latitude > 40 || longitude < 44 || longitude > 64) { setError('پین دقیق شعبه را وارد کنید؛ موقعیت شهر حدس زده نمی‌شود.'); return; }
    const moved = record.latitude !== latitude || record.longitude !== longitude;
    const saved = { ...value, phone, phones: [...new Set(phones)], latitude, longitude, neshanUrl: `https://neshan.org/maps/routing/car/destination/${latitude},${longitude}`, locationMethod: moved ? 'user_provided_map_pin' : record.locationMethod };
    if (moved) delete saved.locationCode;
    onSave(saved);
  }
  return <dialog ref={dialog} className="branch-editor-dialog" aria-labelledby="branch-editor-title" onCancel={event => { event.preventDefault(); onCancel(); }}><section className="panel branch-editor"><h2 id="branch-editor-title">{record.id ? `ویرایش ${record.name}` : 'شعبه جدید'}</h2><form onSubmit={submit}><label>پیوند پین یا مختصات دقیق<input dir="ltr" value={pin} placeholder="35.7,51.4" onChange={event => { const text = event.target.value; setPin(text); const pair = branchPin(text); if (pair) { setLat(String(pair[0])); setLon(String(pair[1])); onChange(); setError(''); } else if (text) setError('از این پیوند مختصات دقیق پیدا نشد؛ عرض و طول جغرافیایی را وارد کنید.'); }} /></label><div className="branch-form-grid">
    {(['name', 'city', 'address', 'phone', 'hours'] as const).map(key => <label key={key}>{{ name: 'نام شعبه', city: 'شهر', address: 'آدرس', phone: 'شماره تماس با کد شهر', hours: 'ساعت کاری' }[key]}<input required={['name', 'city', 'address'].includes(key)} maxLength={key === 'address' ? 2000 : key === 'hours' || key === 'phone' ? 1000 : 160} value={value[key]} onChange={e => change(key, e.target.value)} /></label>)}
    <label>استان<select required value={value.province} onChange={e => change('province', e.target.value)}><option value="">انتخاب استان</option>{provinceNames.map(name => <option key={name}>{name}</option>)}</select></label>
    <label>نوع فروشگاه<select value={value.category} onChange={e => change('category', e.target.value)}>{Object.entries(types).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
    <label>وضعیت<select value={value.status} onChange={e => change('status', e.target.value)}>{['فعال', 'در حال بازسازی', 'غیرفعال', 'طراحی مجدد'].map(name => <option key={name}>{name}</option>)}</select></label>
    <label>عرض جغرافیایی<input required dir="ltr" inputMode="decimal" value={lat} onChange={e => { setLat(e.target.value); onChange(); }} /></label><label>طول جغرافیایی<input required dir="ltr" inputMode="decimal" value={lon} onChange={e => { setLon(e.target.value); onChange(); }} /></label>
    </div>{error && <Notice error>{error}</Notice>}<p className="muted">عکس فعلی حفظ می‌شود. «ثبت در پیش‌نویس» هنوز چیزی روی سایت منتشر نمی‌کند.</p><div className="actions"><button className="primary" type="submit">ثبت در پیش‌نویس</button><button className="secondary" type="button" onClick={onCancel}>بستن فرم</button></div></form></section></dialog>;
}
