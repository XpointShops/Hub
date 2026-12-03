import { useEffect, useState } from 'react';
import type { SessionData } from '@xpoint/catalog-client';
import { request, message } from './api';
import { can } from './catalog-model';
import { useCatalogWrite } from './catalog-hooks';
import { useContentRead } from './content-hooks';
import { mediaAsset } from './content-model';
import { ImageUpload, MediaThumbnail } from './Media';
import { useUnsavedChanges } from './form-safety';
import { Busy, Notice, number, useRemote } from './ui';
import { creditSeeds, creditView, initialCreditPartners, validatePartners } from './credit-model';
import type { CreditPartner, CreditView } from './credit-model';
import sprite from '../../assets/credit-partners-source.png';
import '../../catalog-v2/credit-partners.css';
import './credits.css';

function CustomLogo({ id }: { id: string }) {
  const remote = useContentRead(`/admin/media/${id}`, mediaAsset);
  return remote.data ? <MediaThumbnail asset={remote.data} /> : <small>{remote.error || 'دریافت لوگو…'}</small>;
}
function CreditLogo({ partner }: { partner: CreditPartner }) {
  const seed = creditSeeds.find(item => item.name === partner.name);
  if (partner.logo_media_id) return <CustomLogo id={partner.logo_media_id} />;
  if (!seed) return <span className="credit-monogram" aria-hidden="true">{partner.name.slice(0, 1)}</span>;
  const scale = Math.min(72 / seed.width, 44 / seed.height);
  return <span className="credit-logo" aria-hidden="true"><span className="credit-logo-mark" style={{ width: seed.width * scale, height: seed.height * scale, backgroundImage: `url("${sprite}")`, backgroundSize: `${478 * scale}px ${705 * scale}px`, backgroundPosition: `${-seed.x * scale}px ${-seed.y * scale}px` }} /></span>;
}
export function CreditPartners({ session }: { session: SessionData }) {
  const remote = useRemote<unknown>('/admin/credit-partners'), mutation = useCatalogWrite();
  const [base, setBase] = useState<CreditView | null>(null), [rows, setRows] = useState<CreditPartner[]>([]);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [uploading, setUploading] = useState<string | null>(null);
  useEffect(() => { if (remote.data) { try { const view = creditView(remote.data); setBase(view); setRows(structuredClone(view.document.partners)); } catch (error) { setError(message(error)); } } }, [remote.data]);
  const dirty = base !== null && JSON.stringify(rows) !== JSON.stringify(base.document.partners);
  useUnsavedChanges(dirty, mutation.busy);
  function change(id: string, value: Partial<CreditPartner>) { setRows(items => items.map(item => item.id === id ? { ...item, ...value } : item)); setNotice(''); }
  function move(index: number, step: number) { setRows(items => { const result = [...items], next = index + step; if (next >= 0 && next < result.length) [result[index], result[next]] = [result[next], result[index]]; return result; }); }
  async function save() {
    setError(''); setNotice(''); if (!base) return;
    try { validatePartners(rows); } catch (error) { setError(message(error)); return; }
    const result = await mutation.run(async () => creditView(await request('/admin/credit-partners', { method: 'PUT', json: { expected_revision: base.revision, document: { partners: rows }, confirmed: true } })));
    if (result) { setBase(result); setRows(structuredClone(result.document.partners)); setNotice('فهرست ذخیره شد؛ برای نمایش عمومی، بازاریابی باید نسخهٔ کاتالوگ را بررسی و منتشر کند.'); }
  }
  function prepare() { setRows(items => [...items, ...initialCreditPartners().filter(seed => !items.some(item => item.id === seed.id || item.name.trim() === seed.name))]); }
  if (remote.loading) return <Busy />;
  return <section aria-labelledby="creditManagementTitle"><header className="page-heading"><span className="eyebrow">محتوای خرید اعتباری</span><h1 id="creditManagementTitle">لندتک‌های ما</h1><p>لوگو، توضیحات، ترتیب و نمایش همکاران؛ انتشار با همان تأیید کاتالوگ انجام می‌شود.</p></header>
    {(remote.error || error || mutation.error) && <Notice error>{remote.error || error || mutation.error}</Notice>}{notice && <Notice>{notice}</Notice>}
    {base && <><div className="credit-management-actions"><button className="secondary" disabled={mutation.busy || rows.length >= 48} onClick={prepare}>آماده‌سازی {number(creditSeeds.length)} همکار تصویر</button><button className="secondary" disabled={mutation.busy || rows.length >= 48} onClick={() => setRows(items => [...items, { id: crypto.randomUUID(), name: '', description: '', is_enabled: true, logo_media_id: null }])}>افزودن همکار</button><button className="primary" disabled={!dirty || mutation.busy} onClick={save}>{mutation.busy ? 'در حال ذخیره…' : 'ذخیرهٔ فهرست همکاران'}</button></div>
      <p className="muted">فقط شرایط تأییدشده را وارد کنید؛ اطلاعات وام یا شعب پذیرنده از روی نام شرکت حدس زده نمی‌شوند. مورد دوازدهم را می‌توانید جدا اضافه کنید.</p>
      <fieldset className="credit-management-grid" disabled={mutation.busy}>{rows.map((partner, index) => <article className="panel credit-editor-card" key={partner.id}>
        <div className="credit-editor-top"><CreditLogo partner={partner} /><span className="muted">جایگاه {number(index + 1)}</span><label className="check"><input type="checkbox" checked={partner.is_enabled} onChange={event => change(partner.id, { is_enabled: event.target.checked })} />نمایش در نسخهٔ بعد</label></div>
        <label>نام همکار<input value={partner.name} maxLength={160} onChange={event => change(partner.id, { name: event.target.value })} /></label><label>راهنمای خرید و شرایط تأییدشده<textarea value={partner.description} maxLength={4000} rows={4} onChange={event => change(partner.id, { description: event.target.value })} placeholder="در صورت خالی‌بودن، کاربر برای استعلام به امور مشتریان راهنمایی می‌شود." /></label>
        <div className="actions"><button className="secondary" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`بالا بردن ${partner.name || 'همکار'}`}>↑ بالاتر</button><button className="secondary" disabled={index === rows.length - 1} onClick={() => move(index, 1)} aria-label={`پایین بردن ${partner.name || 'همکار'}`}>↓ پایین‌تر</button>{can(session, 'media.manage') && <button className="secondary" onClick={() => setUploading(uploading === partner.id ? null : partner.id)}>بارگذاری لوگو</button>}<button className="secondary danger" onClick={() => { if (window.confirm(`«${partner.name || 'این همکار'}» از فهرست نسخهٔ بعد حذف شود؟ نسخهٔ منتشرشده هنوز تغییر نمی‌کند.`)) setRows(items => items.filter(item => item.id !== partner.id)); }}>حذف از فهرست</button></div>
        {uploading === partner.id && <ImageUpload mutation={mutation} label="لوگوی همکار" buttonLabel="بارگذاری و انتخاب لوگو" onUploaded={asset => { change(partner.id, { logo_media_id: asset.id }); setUploading(null); }} />}
      </article>)}</fieldset>{!rows.length && <Notice>هنوز همکاری ثبت نشده؛ با «آماده‌سازی» فهرست تصویر را برای بررسی وارد کنید.</Notice>}
      {can(session, 'catalog.publish') && <p><a className="secondary" href="#/publication">بررسی و انتشار نسخهٔ کاتالوگ ↗</a></p>}</>}
  </section>;
}
