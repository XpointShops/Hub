import { lazy, Suspense, useEffect, useState } from 'react';
import { download, message, request } from './api';
import { Busy, Notice } from './ui';
import './analytics.css';
import { ToolBoundary } from './ToolBoundary';
const AnalyticsChart = lazy(() => import('./AnalyticsChart'));

const periods = { today: 'امروز', '7d': '۷ روز', '30d': '۳۰ روز', all: 'همه' } as const;
type Period = keyof typeof periods;
type Metric = { id: string | null; label: string; count: number; seconds: number };
type PurchaseProduct = { id: string | null; label: string; sku: string; journey_start: number; purchase_physical: number; purchase_phone: number; branch_locator_click: number; customer_service_click: number; callback_requests: number };
type PurchaseReport = { actions: Metric[]; callback_requests: number; open_callbacks: number; callback_statuses: Metric[]; products: PurchaseProduct[] };
type Report = {
  period: Period; page_views: number; product_views: number; searches: number; events: number;
  engagement_percent: number; products: Metric[]; categories: Metric[]; searches_top: Metric[];
  sources: Metric[]; devices: Metric[]; campaigns: Metric[]; utm_campaigns: Metric[];
  branches: Metric[]; section_times: Metric[]; daily: Metric[];
  purchase?: PurchaseReport | null; theme_preferences?: Metric[];
};
const number = new Intl.NumberFormat('fa-IR');
const words: Record<string, string> = {
  direct: 'مستقیم', unknown: 'نامشخص', mobile: 'موبایل', tablet: 'تبلت', desktop: 'دسکتاپ',
  hero: 'معرفی', categories: 'دسته‌ها', products: 'محصولات', recent: 'اخیراً دیده‌شده', guide: 'راهنمای خرید',
  system: 'مطابق دستگاه', light: 'روشن', dark: 'تیره', purchase_journey: 'مسیر حضوری و تلفنی',
};
function PurchaseUsage({ report }: { report: PurchaseReport }) {
  return <section className="usage-purchase" aria-labelledby="purchaseUsageTitle"><header><h2 id="purchaseUsageTitle">از بررسی محصول تا درخواست راهنمایی</h2><p className="muted">این‌ها تعداد کلیک‌اند، نه خرید یا تماس برقرارشده. درخواست‌های ثبت‌شده مستقیماً از صندوق واقعی خوانده می‌شوند و با تکرار دریافت رسید زیاد نمی‌شوند.</p></header>
    <dl className="usage-kpis usage-purchase-kpis">{report.actions.map(item => <div key={item.id || item.label}><dt>{item.label}</dt><dd>{number.format(item.count)}</dd></div>)}<div className="usage-confirmed"><dt>درخواست تماس ثبت‌شده</dt><dd>{number.format(report.callback_requests)}<small>{number.format(report.open_callbacks)} درخواست هنوز باز است</small></dd></div></dl>
    <Rows title="وضعیت پیگیری درخواست‌های این بازه" items={report.callback_statuses} unit="درخواست" />
    <section className="usage-panel"><h3>مسیر انتخاب به تفکیک محصول</h3><p className="muted">حداکثر ۵۰ محصول با بیشترین مجموع تعامل و درخواست؛ همه عددها مربوط به بازهٔ انتخاب‌شده‌اند.</p>{report.products.length ? <div className="usage-table-scroll" role="region" aria-label="جدول مسیر انتخاب محصولات" tabIndex={0}><table><caption className="sr-only">تعامل و درخواست واقعی هر محصول؛ بدون شماره مشتری</caption><thead><tr><th scope="col">محصول</th><th scope="col">ادامه مسیر</th><th scope="col">حضوری</th><th scope="col">تلفنی</th><th scope="col">بازکردن شعب</th><th scope="col">کلیک تماس</th><th scope="col">درخواست ثبت‌شده</th></tr></thead><tbody>{report.products.map((item, index) => <tr key={item.id ?? `deleted-${index}`}><th scope="row">{item.label}<small><bdi>{item.sku}</bdi></small></th>{(['journey_start', 'purchase_physical', 'purchase_phone', 'branch_locator_click', 'customer_service_click', 'callback_requests'] as const).map(key => <td key={key}>{number.format(item[key])}</td>)}</tr>)}</tbody></table></div> : <p>هنوز برای این بازه مسیر محصول یا درخواست تماسی ثبت نشده است.</p>}</section>
  </section>;
}
function Rows({ title, items, unit = 'تعداد', duration = false }: { title: string; items: Metric[]; unit?: string; duration?: boolean }) {
  return <section className="usage-panel"><h2>{title}</h2>{items.length ?
    <ul>{items.map(item => <li key={item.id || item.label}><bdi>{words[item.label] || item.label}</bdi>
      <span>{number.format(duration ? item.seconds : item.count)} {unit}</span></li>)}</ul>
    : <p>برای این بازه هنوز داده‌ای ثبت نشده است.</p>}</section>;
}
export function Analytics() {
  const [period, setPeriod] = useState<Period>('30d');
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setReport(null); setError(''); setExportError('');
    request<Report>(`/admin/analytics?period=${period}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setReport(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => controller.abort();
  }, [period, reload]);
  async function exportReport() {
    setExporting(true); setExportError('');
    try { await download(`/admin/analytics/report.csv?period=${period}`, 'xpoint-usage.csv'); }
    catch (reason) { setExportError(message(reason)); }
    finally { setExporting(false); }
  }
  return <div className="usage-report">
    <h1>گزارش کاتالوگ هوشمند</h1>
    <p>ببینید کدام دسته‌ها و محصولات بیشتر بررسی شده‌اند و بازدیدها از چه مسیری آمده‌اند.</p>
    <div className="usage-actions">
      <div role="group" aria-label="بازه گزارش">{(Object.keys(periods) as Period[]).map(key =>
        <button key={key} type="button" className={period === key ? '' : 'secondary'} aria-pressed={period === key}
          onClick={() => setPeriod(key)}>{periods[key]}</button>)}</div>
      <button type="button" className="secondary" onClick={() => setReload(value => value + 1)}>به‌روزرسانی</button>
      <button type="button" className="secondary" disabled={!report || exporting} onClick={exportReport}>دریافت CSV</button>
    </div>
    {exportError && <Notice error>{exportError}</Notice>}
    {error ? <Notice error>{error}</Notice> : !report ? <Busy /> : <>
      <dl className="usage-kpis">
        <div><dt>بازدید سایت</dt><dd>{number.format(report.page_views)}</dd></div>
        <div><dt>مشاهده محصول</dt><dd>{number.format(report.product_views)}</dd></div>
        <div><dt>جست‌وجو</dt><dd>{number.format(report.searches)}</dd></div>
        <div><dt>نرخ تعامل تقریبی</dt><dd>{number.format(report.engagement_percent)}٪</dd></div>
      </dl>
      {report.purchase ? <PurchaseUsage report={report.purchase} /> : <Notice>آمار مسیرهای جدید پس از نصب نسخهٔ جدید Backend در این بخش نمایش داده می‌شود.</Notice>}
      <p className="muted">روزها بر اساس زمان تهران هستند؛ نمودار و فهرست متنی از همان گزارش سرور خوانده می‌شوند.</p>
      <div className="usage-grid"><ToolBoundary fallback={<p role="alert">نمودار بارگذاری نشد؛ همه اعداد در فهرست متنی پایین صفحه در دسترس‌اند.</p>}><Suspense fallback={<Busy />}>
        <AnalyticsChart title="روند بازدید روزانه" daily items={report.daily} />
        <AnalyticsChart title="مقایسه تعامل دسته‌ها" items={report.categories} />
      </Suspense></ToolBoundary></div>
      <div className="usage-grid">
        <Rows title="دسته‌های پرطرفدار" items={report.categories} unit="تعامل" />
        <Rows title="محصولات پربازدید" items={report.products} unit="مشاهده" />
        <Rows title="مسیرهای ورود" items={report.sources} unit="بازدید" />
        <Rows title="دستگاه‌ها" items={report.devices} unit="بازدید" />
        <Rows title="جست‌وجوهای مرتبط با کالا" items={report.searches_top} unit="جست‌وجو" />
        <Rows title="کلیک روی جشنواره‌ها و بنرها" items={report.campaigns} unit="کلیک" />
        <Rows title="ورودی از لینک کمپین" items={report.utm_campaigns} unit="بازدید" />
        <Rows title="ورودی از لینک ثبت‌شده شعبه" items={report.branches} unit="بازدید" />
        <Rows title="زمان تقریبی نمایش بخش‌ها" items={report.section_times} unit="ثانیه" duration />
        <Rows title="انتخاب دستی پوسته از منوی سه‌نقطه" items={report.theme_preferences ?? []} unit="انتخاب" />
        <Rows title="بازدید روزانه (حداکثر ۹۰ روز)" items={report.daily} unit="بازدید" />
      </div>
    </>}
  </div>;
}
