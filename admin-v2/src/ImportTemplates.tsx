import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { SessionData } from '@xpoint/catalog-client';
import { message, request } from './api';
import { useCatalogWrite } from './catalog-hooks';
import { useContentRead } from './content-hooks';
import { pageData } from './content-model';
import { modes } from './import-options';
import { importTemplate } from './template-model';
import type { ImportTemplate, TemplateConfiguration } from './template-model';
import { Busy, Notice, Pagination } from './ui';

const parsePage = (value: unknown) => pageData(value, importTemplate);
const path = (id: string) => `/admin/import-templates/${encodeURIComponent(id)}`;
interface Props {
  session: SessionData; configuration: () => TemplateConfiguration;
  canUse: boolean; busy: boolean; onUse: (value: ImportTemplate) => void;
}

export function ImportTemplates(props: Props) {
  const [offset, setOffset] = useState(0), [archived, setArchived] = useState(false), [selected, setSelected] = useState<ImportTemplate | null>(null);
  const [writing, setWriting] = useState(false), [saved, setSaved] = useState('');
  const remote = useContentRead(`/admin/import-templates?${new URLSearchParams({ offset: String(offset), limit: '25', archived: archived ? 'archived' : 'active' })}`, parsePage);
  const disabled = props.busy || writing;
  function reload() { setSelected(null); remote.reload(); }
  return <section className="inset" aria-label="قالب‌های ذخیره‌شده Excel"><div className="section-heading"><h3>قالب‌های ذخیره‌شده Excel</h3><button className="secondary" type="button" disabled={disabled} onClick={reload}>بازخوانی قالب‌ها</button></div>
    <p className="muted">فقط نام ستون‌ها، روش ورود، واحد قیمت و برگه ذخیره می‌شوند. تاریخ قیمت، فایل، محدوده موجودی و تأیید شما ذخیره نمی‌شوند و برای هر فایل تازه انتخاب می‌شوند.</p>
    <label className="check"><input type="checkbox" checked={archived} disabled={disabled} onChange={event => { setArchived(event.target.checked); setOffset(0); reload(); }} />نمایش قالب‌های آرشیوشده</label>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}{saved && <Notice>{saved}</Notice>}
    {remote.data && !remote.loading && <><div className="tag-library-list">{remote.data.items.map(item => <div className="account-row" key={item.id}><button type="button" className={`account ${selected?.id === item.id ? 'selected' : ''}`} disabled={disabled} onClick={() => setSelected(item)}><strong>{item.name}</strong><span>{modes.find(mode => mode.id === item.configuration.mode)?.title} · {item.is_shared ? 'مشترک' : 'شخصی'}{!item.can_edit && ' · فقط استفاده'}</span></button>
      {!item.is_archived && <button className="secondary" type="button" disabled={disabled || !props.canUse} onClick={() => props.onUse(item)}>استفاده از این قالب</button>}</div>)}</div>
      {!remote.data.items.length && <p>قالبی در این بخش ثبت نشده است.</p>}
      <Pagination offset={offset} limit={25} total={remote.data.total} onChange={value => { if (!disabled) { setOffset(value); reload(); } }} />
      <TemplateEditor key={`${selected?.id ?? 'new'}:${selected?.revision ?? remote.data.items.map(item => item.revision).join(',')}`} {...props} selected={selected} onBusy={setWriting} onNew={() => setSelected(null)} reload={reload} onSaved={value => { setSaved(`قالب «${value.name}» ${value.is_archived ? 'آرشیو' : 'ذخیره'} شد؛ هیچ محصولی تغییر نکرد.`); reload(); }} />
    </>}
  </section>;
}

function TemplateEditor({ selected, session, configuration, busy, onBusy, onSaved, onNew, reload }: Props & {
  selected: ImportTemplate | null; onBusy: (value: boolean) => void;
  onSaved: (value: ImportTemplate) => void; onNew: () => void; reload: () => void;
}) {
  const mutation = useCatalogWrite();
  const [name, setName] = useState(selected?.name ?? ''), [shared, setShared] = useState(selected?.is_shared ?? false);
  const [replaceConfig, setReplaceConfig] = useState(false), [confirmed, setConfirmed] = useState(false), [error, setError] = useState('');
  useEffect(() => { onBusy(mutation.busy); return () => onBusy(false); }, [mutation.busy, onBusy]);
  useEffect(() => setConfirmed(false), [name, shared, replaceConfig]);
  async function save(event: FormEvent) {
    event.preventDefault(); setError('');
    if (selected && !confirmed) return;
    let config: TemplateConfiguration;
    try { config = selected && !replaceConfig ? selected.configuration : configuration(); }
    catch (error) { setError(message(error)); return; }
    const result = await mutation.run(async () => importTemplate(await request<unknown>(selected ? path(selected.id) : '/admin/import-templates', {
      method: selected ? 'PATCH' : 'POST', json: { name: name.trim(), is_shared: shared, configuration: config,
        ...(selected ? { expected_revision: selected.revision, confirmed: true } : {}) },
    })));
    if (result) onSaved(result);
  }
  async function archive() {
    if (!selected || !confirmed) return;
    const result = await mutation.run(async () => importTemplate(await request<unknown>(`${path(selected.id)}/archive`, { method: 'POST', json: {
      expected_revision: selected.revision, archived: !selected.is_archived, confirmed: true,
    } })));
    if (result) onSaved(result);
  }
  if (selected && !selected.can_edit) return <Notice>این قالب فقط قابل استفاده است؛ تغییر نام، تنظیمات و آرشیو آن در اختیار مدیرکل یا سازنده مجاز است.<button className="secondary" onClick={onNew}>ساخت قالب شخصی</button></Notice>;
  return <div className="content-section"><div className="section-heading"><h3>{selected ? `مدیریت قالب «${selected.name}»` : 'ذخیره تطبیق فعلی به‌عنوان قالب تازه'}</h3>{selected && <button type="button" className="secondary" disabled={mutation.busy || busy} onClick={onNew}>قالب تازه</button>}</div>
    <form onSubmit={save}><fieldset disabled={mutation.disabled || busy}>
      {!selected?.is_archived && <><label>نام قالب<input value={name} required maxLength={120} onChange={event => setName(event.target.value)} /></label>
        {session.is_owner && <label className="check"><input type="checkbox" checked={shared} onChange={event => setShared(event.target.checked)} />قالب مشترک برای مدیران دارای دسترسی مرتبط</label>}
        {selected && <label className="check"><input type="checkbox" checked={replaceConfig} onChange={event => setReplaceConfig(event.target.checked)} />تنظیمات قالب با تطبیق فعلی فایل جایگزین شود؛ در غیر این صورت فقط نام و اشتراک تغییر می‌کند.</label>}</>}
      {selected && <label className="check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />نام، تنظیمات و عملیات انتخابی این قالب را تأیید می‌کنم.</label>}
      <div className="actions">{!selected?.is_archived && <button type="submit" className="primary" disabled={Boolean(selected && !confirmed)}>ذخیره قالب</button>}
        {selected && <button type="button" className={selected.is_archived ? 'secondary' : 'danger'} disabled={!confirmed} onClick={archive}>{selected.is_archived ? 'بازیابی قالب' : 'آرشیو قالب بدون حذف سابقه'}</button>}</div>
    </fieldset></form>
    {(error || mutation.error) && <Notice error>{error || mutation.error}</Notice>}{mutation.uncertain && <button type="button" className="secondary" onClick={reload}>بازخوانی قالب‌ها و بررسی نتیجه</button>}
  </div>;
}
