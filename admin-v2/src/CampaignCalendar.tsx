import { useEffect, useMemo, useState } from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import listPlugin from '@fullcalendar/list';
import luxonPlugin from '@fullcalendar/luxon3';
import faLocale from '@fullcalendar/core/locales/fa';
import { request, message } from './api';
import { campaignPage } from './campaign-model';
import type { Campaign } from './campaign-model';
import { calendarEvents, overlappingCampaigns } from './campaign-calendar-model';
import { Busy, Notice } from './ui';
export default function CampaignCalendar({ onChoose }: { onChoose: (item: Campaign) => void }) {
  const [items, setItems] = useState<Campaign[] | null>(null), [error, setError] = useState(''), [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setItems(null); setError('');
    async function load() {
      const all: Campaign[] = [], ids = new Set<string>(); let total: number | null = null;
      for (let offset = 0; offset <= 4900; offset += 100) {
        const page = campaignPage(await request(`/admin/campaigns?offset=${offset}&limit=100`, { signal: controller.signal }));
        if (page.total > 5000 || (total !== null && total !== page.total)) throw new Error('فهرست تقویم بزرگ یا هم‌زمان تغییر کرده است؛ بازخوانی کنید.');
        total = page.total;
        for (const item of page.items) { if (ids.has(item.id)) throw new Error('فهرست هنگام دریافت تغییر کرد؛ بازخوانی کنید.'); ids.add(item.id); all.push(item); }
        if (all.length === total) { if (!controller.signal.aborted) setItems(all); return; }
        if (!page.items.length) break;
      }
      throw new Error('تقویم کامل دریافت نشد؛ هیچ نتیجه ناقصی نمایش داده نمی‌شود.');
    }
    load().catch(reason => { if (!controller.signal.aborted) setError(message(reason)); }); return () => controller.abort();
  }, [epoch]);
  const events = useMemo(() => calendarEvents(items ?? []), [items]), overlaps = useMemo(() => overlappingCampaigns(items ?? []), [items]);
  return <section className="campaign-calendar" aria-label="تقویم جشنواره‌ها"><div className="section-heading"><h3>تقویم بنرها و جشنواره‌ها</h3><button className="secondary" onClick={() => setEpoch(value => value + 1)}>بازخوانی تقویم</button></div>
    <p className="muted">تقویم میلادی با ساعت تهران؛ زمان‌بندی فقط تنظیمات را نشان می‌دهد، نه تأیید انتشار عمومی. برای ویرایش عنوان را انتخاب کنید؛ کشیدن تاریخ غیرفعال است.</p>
    {error ? <Notice error>{error}</Notice> : !items ? <Busy /> : <>
      {overlaps.length > 0 && <details><summary>هشدار هم‌پوشانی در جایگاه یکسان ({overlaps.length.toLocaleString('fa-IR')}{overlaps.length === 50 ? ' یا بیشتر' : ''})</summary><ul>{overlaps.map(([left, right]) => <li key={`${left.id}:${right.id}`}>{left.title} / {right.title}</li>)}</ul></details>}
      <FullCalendar plugins={[dayGridPlugin, listPlugin, luxonPlugin]} locale={faLocale} direction="rtl" timeZone="Asia/Tehran"
        buttonIcons={false} buttonText={{ prev: 'ماه قبل', next: 'ماه بعد', today: 'امروز', dayGridMonth: 'ماه', listMonth: 'فهرست' }} eventInteractive
        initialView="listMonth" headerToolbar={{ start: 'prev,next today', center: 'title', end: 'listMonth,dayGridMonth' }}
        height="auto" editable={false} selectable={false} events={events} eventTimeFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
        eventContent={arg => <span>{arg.event.title}</span>} eventClick={({ event }) => { const item = items.find(item => item.id === event.id); if (item) onChoose(item); }}
        noEventsContent="در این ماه زمان‌بندی ثبت نشده است." />
      <details><summary>فهرست متنی همه تنظیمات و موارد بدون تاریخ ({items.length.toLocaleString('fa-IR')})</summary><ul>{items.map(item => <li key={item.id}><button className="secondary" onClick={() => onChoose(item)}>{item.title}</button>{!item.starts_at && !item.ends_at && ' · بدون تاریخ محدود'}</li>)}</ul></details>
    </>}
  </section>;
}
