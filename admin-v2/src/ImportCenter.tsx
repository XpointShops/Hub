import { useRef, useState } from 'react';
import { message, request } from './api';
import { BatchDetail } from './BatchDetail';
import { ImportTemplates } from './ImportTemplates';
import { ExcelDownload } from './ExcelDownload';
import { reusableConfiguration, templateMatches } from './template-model';
import type { ImportTemplate } from './template-model';
import { buildOptions, fieldLabels, fields, modes, requiredFields, suggestMapping, tehranToday } from './import-options';
import { Busy, Notice, Value, number } from './ui';
import type { SessionData } from '@xpoint/catalog-client';
import type { ImportMode, Inspection, InventoryPolicy, Mapping, RowPage } from './types';

export function canImport(session: SessionData, mode: string): boolean {
  return session.is_owner || session.permissions.includes(`imports.${mode === 'combined' ? 'prices' : mode}`);
}
export function ImportCenter({ session }: { session: SessionData }) {
  const availableModes = modes.filter(mode => canImport(session, mode.id));
  const [mode, setMode] = useState<ImportMode>(availableModes[0]?.id ?? 'prices');
  const [file, setFile] = useState<File | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [currency, setCurrency] = useState('');
  const [priceDate, setPriceDate] = useState(tehranToday());
  const [policy, setPolicy] = useState<'' | InventoryPolicy>('');
  const [scope, setScope] = useState('');
  const [scopeConfirmed, setScopeConfirmed] = useState(false);
  const [preview, setPreview] = useState<RowPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [templatesOpen, setTemplatesOpen] = useState(false), [savedTemplate, setSavedTemplate] = useState<ImportTemplate | null>(null);
  const currentRequest = useRef(0);
  async function inspect(selectedFile: File, sheet?: string) {
    const generation = ++currentRequest.current;
    setBusy(true); setError(''); setInspection(null); setPreview(null); setSavedTemplate(null); setScopeConfirmed(false);
    try {
      if (!/\.(xlsx|csv)$/i.test(selectedFile.name) || selectedFile.size > 10 * 1024 * 1024) throw new Error('فایل CSV یا XLSX، حداکثر ۱۰ مگابایت انتخاب کنید.');
      const body = new FormData(); body.set('file', selectedFile);
      if (sheet) body.set('sheet_name', sheet);
      const result = await request<Inspection>('/admin/imports/inspect', { method: 'POST', body });
      if (currentRequest.current !== generation) return;
      setInspection(result); setMapping(suggestMapping(mode, result.headers));
    } catch (error) { if (generation === currentRequest.current) setError(message(error)); }
    finally { if (generation === currentRequest.current) setBusy(false); }
  }
  function changeMode(next: ImportMode) {
    setMode(next); setPreview(null); setPolicy(''); setScopeConfirmed(false); setCurrency(''); setSavedTemplate(null);
    if (inspection) setMapping(suggestMapping(next, inspection.headers));
  }
  function useTemplate(template: ImportTemplate) {
    setError('');
    if (!inspection || !templateMatches(template.configuration, inspection.headers, inspection.sheet_name)) {
      setError('ستون‌ها یا نام برگه این فایل با قالب یکسان نیست؛ ابتدا برگه درست را انتخاب کنید یا تطبیق تازه بسازید.'); return;
    }
    if (!canImport(session, template.configuration.mode)) { setError('دسترسی استفاده از این نوع قالب فعال نیست.'); return; }
    setMode(template.configuration.mode); setMapping({ ...template.configuration.mapping });
    setCurrency(template.configuration.currency ?? ''); setPolicy(template.configuration.inventory_policy ?? '');
    setScope(''); setScopeConfirmed(false); setPreview(null); setSavedTemplate(template);
  }
  async function getPreview() {
    if (!file || !inspection) return;
    setBusy(true); setError(''); setPreview(null);
    try {
      const options = buildOptions({ mode, mapping, currency, priceDate, policy, scope, scopeConfirmed, sheetName: inspection.sheet_name });
      const body = new FormData(); body.set('file', file);
      const runtime = savedTemplate ? { expected_revision: savedTemplate.revision,
        ...(options.price_date ? { price_date: options.price_date } : {}),
        ...(options.snapshot_scope_skus ? { snapshot_scope_skus: options.snapshot_scope_skus, snapshot_confirmed: options.snapshot_confirmed } : {}),
      } : options;
      body.set('options', JSON.stringify(runtime));
      const path = savedTemplate ? `/admin/imports/preview-from-template/${encodeURIComponent(savedTemplate.id)}` : '/admin/imports/preview';
      setPreview(await request<RowPage>(path, { method: 'POST', body }));
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  if (!availableModes.length) return <Notice>ورود فایل برای این حساب فعال نیست. برای تعیین دسترسی با مدیرکل هماهنگ کنید.</Notice>;
  return <><header className="page-heading"><span className="eyebrow">اطلاعات دقیق، تغییرات قابل برگشت</span>
    <h1>مرکز به‌روزرسانی هوشمند</h1><p>فایل را انتخاب کنید، ستون‌ها را تطبیق بدهید و قبل از ذخیره، نتیجه را ببینید.</p></header>
    <ol className="steps" aria-label="مراحل ورود فایل">{['انتخاب فایل', 'تطبیق ستون‌ها', 'بررسی پیش‌نمایش', 'تأیید تغییرات'].map((label, index) =>
      <li key={label} className={(preview ? ['applied', 'rolled_back'].includes(preview.batch.status) ? 3 : 2 : inspection ? 1 : 0) === index ? 'active' : ''}><span>{number(index + 1)}</span>{label}</li>)}</ol>
    <section className="panel"><h2>چه اطلاعاتی را به‌روزرسانی می‌کنید؟</h2>
      <div className="mode-grid">{availableModes.map(item => <button key={item.id} aria-pressed={mode === item.id}
        className={`mode ${mode === item.id ? 'selected' : ''}`} disabled={busy} onClick={() => changeMode(item.id)}>
        <strong>{item.title}</strong><span>{item.description}</span></button>)}</div>
      <ExcelDownload mode={mode} />
      <label className="upload"><strong>فایل Excel یا CSV را انتخاب کنید</strong><span>حداکثر ۱۰ مگابایت · کد کالا را در Excel به‌صورت متن نگه دارید.</span>
        <input type="file" accept=".xlsx,.csv" disabled={busy} onChange={event => {
          const selected = event.target.files?.[0]; if (selected) { setFile(selected); void inspect(selected); }
        }} /></label>
      {file && <p className="muted">فایل انتخاب‌شده: <bdi>{file.name}</bdi></p>}
      <details open={templatesOpen} onToggle={event => setTemplatesOpen(event.currentTarget.open)}><summary>قالب‌های ذخیره‌شده؛ استفاده دوباره از تطبیق ستون‌ها</summary>
        {templatesOpen && <ImportTemplates session={session} busy={busy} canUse={Boolean(inspection)} onUse={useTemplate}
          configuration={() => {
            if (!inspection) throw new Error('ابتدا فایل را انتخاب و ستون‌هایش را تطبیق دهید.');
            return reusableConfiguration({ mode, mapping, currency, policy, sheetName: inspection.sheet_name });
          }} />}</details>
      {savedTemplate && <Notice>قالب «{savedTemplate.name}» انتخاب شده است؛ تاریخ قیمت و محدوده موجودی را برای همین فایل بررسی و تازه تأیید کنید.</Notice>}
      {inspection && <><div className="section-heading"><p>{number(inspection.row_count)} ردیف داده خوانده شد.</p>
        {inspection.sheet_names?.length > 1 && <label>برگه Excel<select value={inspection.sheet_name ?? ''} disabled={busy}
          onChange={event => { if (file) void inspect(file, event.target.value); }}>
          {inspection.sheet_names.map(sheet => <option key={sheet} value={sheet}>{sheet}</option>)}</select></label>}</div>
        <h3>هر فیلد از کدام ستون خوانده شود؟</h3><p className="muted">پیشنهادها را بررسی کنید؛ ستون نامرتبط را انتخاب نکنید.</p>
        <div className="form-grid">{fields[mode].map(field => <label key={field}><span>{fieldLabels[field]} {requiredFields(mode).includes(field) && <span className="required">*</span>}</span>
          <select value={mapping[field] ?? ''} disabled={busy} onChange={event => { setMapping({ ...mapping, [field]: event.target.value }); setPreview(null); setSavedTemplate(null); }}>
            <option value="">انتخاب نکن</option>{inspection.headers.map(header => <option key={header} value={header}>{header}</option>)}</select></label>)}</div>
        {['prices', 'combined'].includes(mode) && <div className="form-grid inset"><label>واحد قیمت داخل فایل<select value={currency} disabled={busy}
          onChange={event => { setCurrency(event.target.value); setPreview(null); setSavedTemplate(null); }}><option value="">واحد را انتخاب کنید</option><option value="rial">ریال</option><option value="toman">تومان</option></select></label>
          <label>تاریخ قیمت روز<input type="date" value={priceDate} max={tehranToday()} disabled={busy} onChange={event => { setPriceDate(event.target.value); setPreview(null); }} /></label></div>}
        {['inventory', 'combined'].includes(mode) && <div className="inset"><label>روش تغییر موجودی<select value={policy} disabled={busy} onChange={event => {
          setPolicy(event.target.value as typeof policy); setScopeConfirmed(false); setPreview(null); setSavedTemplate(null);
        }}><option value="">{mode === 'combined' ? 'فقط قیمت؛ موجودی تغییر نکند' : 'روش را انتخاب کنید'}</option>
          {(session.is_owner || session.permissions.includes('imports.inventory')) && <><option value="match_only">فقط تعداد یا وضعیت کدهای داخل فایل</option>
            <option value="mark_available">کدهای داخل فایل موجود شوند</option>{session.is_owner && <option value="complete_snapshot">جایگزینی کامل موجودی در محدوده مشخص</option>}</>}</select></label>
          <p className="muted">این بخش موجودی مستقل ستاد را تغییر می‌دهد؛ موجودی شعب جمع زده نمی‌شود. قیمت به‌تنهایی نشانه موجودی نیست.</p>
          {policy === 'complete_snapshot' && <div className="snapshot-warning"><Notice error>کدهای غایب از فایل، فقط در محدوده زیر ناموجود می‌شوند. از فایل ناقص استفاده نکنید.</Notice>
            <label>کدهای دقیق محدوده؛ هر کد در یک خط<textarea rows={5} value={scope} disabled={busy} onChange={event => { setScope(event.target.value); setScopeConfirmed(false); setPreview(null); }} /></label>
            <label className="check"><input type="checkbox" checked={scopeConfirmed} onChange={event => { setScopeConfirmed(event.target.checked); setPreview(null); }} />کامل‌بودن فایل برای همین محدوده را تأیید می‌کنم.</label></div>}
        </div>}
        <details className="sample"><summary>نمونه ردیف‌های فایل</summary><div className="table-scroll"><table><thead><tr>{inspection.headers.map(header => <th key={header}>{header}</th>)}</tr></thead>
          <tbody>{inspection.sample.slice(0, 5).map((row, index) => <tr key={index}>{inspection.headers.map(header => <td key={header}><Value value={row[header]} /></td>)}</tr>)}</tbody></table></div></details>
        <div className="actions"><button className="primary" disabled={busy} onClick={getPreview}>ساخت پیش‌نمایش، بدون تغییر محصولات</button></div>
      </>}
      {busy && <Busy />}{error && <Notice error>{error}</Notice>}
    </section>
    {preview && <BatchDetail key={preview.batch.id} initial={preview} onChange={setPreview} />}
  </>;
}
