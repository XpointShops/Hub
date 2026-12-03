import { useContentRead } from './content-hooks';
import { operationsStatus } from './operations-model';
import { Busy, Notice, date, number } from './ui';

const environments = { development: 'توسعه محلی', test: 'آزمون خودکار', staging: 'آزمایشی خصوصی', production: 'محیط اصلی مستقل' };
const states = { not_configured: 'تنظیم نشده', available: 'در دسترس', unavailable: 'در دسترس نیست' };
const recovery = { not_configured: 'اتصال گزارش پشتیبان تنظیم نشده است.', not_reported: 'هنوز رسید موفقی از ابزار پشتیبان ثبت نشده است.',
  reported: 'آخرین رسیدهای موفق ابزار نمایش داده می‌شوند؛ این صفحه فایل بکاپ را دوباره بررسی نمی‌کند.', invalid: 'گزارش پشتیبان خواندنی یا معتبر نیست؛ وضعیت موفق فرض نمی‌شود.' };

export function Operations() {
  const remote = useContentRead('/admin/system/status', operationsStatus);
  const row = remote.data;
  return <><header className="page-heading"><span className="eyebrow">فقط مدیرکل · گزارش فقط‌خواندنی</span><h1>وضعیت سیستم و پشتیبان</h1>
    <p>تنظیمات عملیاتی و آخرین گزارش ابزار پشتیبان؛ هیچ بکاپ، بازیابی یا فرمان سروری از این صفحه اجرا نمی‌شود.</p></header>
    <button className="secondary" disabled={remote.loading} onClick={remote.reload}>بازخوانی وضعیت سیستم</button>
    {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}
    {row && !remote.loading && <><section className="panel"><h2>تنظیمات فعلی</h2><dl className="system-grid">
      <div><dt>محیط اجرا</dt><dd>{environments[row.environment]}</dd></div>
      <div><dt>دیتابیس</dt><dd>{states[row.database]}</dd></div>
      <div><dt>نسخه ساختار دیتابیس</dt><dd><bdi>{row.schema_revision ?? 'نامشخص'}</bdi></dd></div>
      <div><dt>انبار رسانه</dt><dd>{states[row.media.state]}</dd></div>
      <div><dt>انبار انتشار</dt><dd>{states[row.publication.state]}</dd></div>
      <div><dt>مدت اعتبار ورود</dt><dd>{number(row.session_ttl_seconds / 60)} دقیقه</dd></div>
      <div><dt>ورود فقط با ارتباط امن</dt><dd>{row.secure_cookies ? 'فعال' : 'غیرفعال؛ مناسب انتشار عمومی نیست'}</dd></div>
      <div><dt>زمان و واحد پول</dt><dd>زمان تهران · ذخیره ریال · نمایش تومان</dd></div>
    </dl></section>
    <section className="panel"><h2>نسخه فعال کاتالوگ</h2>
      {row.publication.activation_pending && <Notice error>ثبت یک انتشار ناتمام است؛ پیش از انتشار تازه، تطبیق وضعیت لازم است.</Notice>}
      {row.publication.active_version ? <><p className="system-version" dir="ltr">{row.publication.active_version}</p><p>تعداد کالا در نسخه ثبت‌شده: {number(row.publication.product_count ?? 0)}</p></>
        : <p className="notice system-notice" role="status">نسخه فعالی گزارش نشده است. این وضعیت به معنی خالی یا حذف‌شدن محصولات خصوصی نیست.</p>}
      <p className="muted">این بخش نشانگر ثبت‌شده انتشار را می‌خواند؛ آزمون کامل صحت رسانه‌ها باید جداگانه اجرا شود.</p>
    </section>
    <section className="panel"><h2>پشتیبان‌گیری و بازیابی</h2>{row.recovery.state === 'invalid' ? <Notice error>{recovery.invalid}</Notice>
      : <p className="notice system-notice" role="status">{recovery[row.recovery.state]}</p>}
      <dl className="system-grid"><div><dt>آخرین پشتیبان گزارش‌شده</dt><dd>{row.recovery.backup ? date(row.recovery.backup.completed_at) : 'گزارشی ثبت نشده'}</dd></div>
        <div><dt>آخرین تمرین بازیابی موفق</dt><dd>{row.recovery.restore ? date(row.recovery.restore.completed_at) : 'گزارشی ثبت نشده'}</dd></div></dl>
      <p className="muted">نبود یا قدیمی‌بودن رسید را با مسئول سرور بررسی کنید. رسید، زمان‌بندی خودکار یا وجود نسخه خارج از سرور را تضمین نمی‌کند.</p>
    </section></>}
  </>;
}
