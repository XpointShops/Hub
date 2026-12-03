import { lazy, Suspense, useState } from 'react';
import { DESCRIPTION_LIMIT } from './description-text';
import { ToolBoundary } from './ToolBoundary';
const TextEditor = lazy(() => import('./TextEditor'));
export function DescriptionEditor({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled: boolean }) {
  const [enhanced, setEnhanced] = useState(false);
  const plain = <textarea aria-label="توضیحات کالا" rows={4} maxLength={DESCRIPTION_LIMIT} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} />;
  return <div className="description-editor"><div className="section-heading"><span>توضیحات کالا</span><button type="button" className="secondary" disabled={disabled} onClick={() => setEnhanced(!enhanced)}>{enhanced ? 'حالت متن ساده' : 'ویرایشگر متن و فهرست'}</button></div>
    {enhanced ? <ToolBoundary fallback={<><p role="alert">ویرایشگر بارگذاری نشد؛ متن ساده در دسترس است و تغییرات حفظ شده‌اند.</p>{plain}</>}><Suspense fallback={<p role="status">بارگذاری ویرایشگر…</p>}><TextEditor value={value} onChange={onChange} disabled={disabled} /></Suspense></ToolBoundary> : plain}
    <p className="muted">متن و فهرست به‌صورت متن امن در کاتالوگ ذخیره می‌شوند؛ HTML، لینک فعال و عکس در توضیحات مجاز نیست.</p>
    <small>{value.length.toLocaleString('fa-IR')} / {DESCRIPTION_LIMIT.toLocaleString('fa-IR')}</small>
    {value.length > DESCRIPTION_LIMIT && <p role="alert">توضیحات بیش از ۲۰٬۰۰۰ نویسه است؛ پیش از ذخیره کوتاه‌تر کنید.</p>}</div>;
}
