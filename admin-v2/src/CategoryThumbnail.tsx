import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { request } from './api';
import type { Category } from './catalog-model';
import { useCatalogWrite } from './catalog-hooks';
import { useContentRead } from './content-hooks';
import { mediaAsset } from './content-model';
import type { MediaAsset } from './content-model';
import { MediaPicker, MediaThumbnail } from './Media';
import { Busy, Notice } from './ui';

function CurrentImage({ id }: { id: string }) {
  const current = useContentRead(`/admin/media/${encodeURIComponent(id)}`, mediaAsset);
  return <>{current.loading && <Busy />}{current.data && <MediaThumbnail asset={current.data} />}
    {current.error && <Notice error>پیش‌نمایش تصویر فعلی دریافت نشد؛ اتصال قبلی حفظ شده است. برای تغییر یا حذف، انتخاب تازه را تأیید کنید.</Notice>}</>;
}

/** Separate confirmed command; never changes a category parent, name or product link. */
export function CategoryThumbnailEditor({ category, mutation, onSaved, onBusy }: {
  category: Category; mutation: ReturnType<typeof useCatalogWrite>;
  onSaved: (category: Category) => void; onBusy: (busy: boolean) => void;
}) {
  const original = category.thumbnail_media_id ?? null;
  const [selected, setSelected] = useState<string | null>(original), [chosen, setChosen] = useState<MediaAsset | null>(null);
  const [picker, setPicker] = useState(false), [confirmed, setConfirmed] = useState(false);
  const changed = selected !== original;
  useEffect(() => { setConfirmed(false); }, [selected]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!changed || !confirmed) return;
    onBusy(true);
    try {
      const result = await mutation.run(() => request<Category>(`/admin/categories/${category.id}/thumbnail`, {
        method: 'POST', json: { media_id: selected, expected_revision: category.revision, confirmed: true },
      }));
      if (result) onSaved(result);
    } finally { onBusy(false); }
  }
  return <section className="content-section" aria-label="تصویر کارت دسته"><h3>تصویر کارت دسته</h3>
    <p className="muted">این تصویر فقط برای کارت دسته است؛ ساختار زیرمجموعه‌ها و تصاویر کالاها تغییر نمی‌کنند. نمایش در سایت به انتشار نسخه جدید نیاز دارد.</p>
    {chosen ? <MediaThumbnail asset={chosen} /> : selected ? <CurrentImage id={selected} /> : <p>تصویری برای دسته انتخاب نشده است.</p>}
    <div className="actions"><button type="button" className="secondary" disabled={mutation.disabled} onClick={() => setPicker(value => !value)}>{picker ? 'بستن انتخاب تصاویر دسته' : 'انتخاب تصویر دسته از کتابخانه'}</button>
      {selected && <button type="button" className="secondary" disabled={mutation.disabled} onClick={() => { setSelected(null); setChosen(null); setPicker(false); }}>برداشتن تصویر دسته</button>}</div>
    {picker && <MediaPicker purpose="category" selected={selected ? [selected] : []} disabled={mutation.disabled} onChoose={asset => { setSelected(asset.id); setChosen(asset); setPicker(false); }} />}
    <form onSubmit={save}><fieldset disabled={mutation.disabled}><label className="check"><input type="checkbox" checked={confirmed} disabled={!changed} onChange={event => setConfirmed(event.target.checked)} />تغییر یا برداشتن تصویر این دسته را تأیید می‌کنم.</label>
      <button className="primary" type="submit" disabled={!changed || !confirmed}>ذخیره تصویر دسته</button></fieldset></form>
  </section>;
}
