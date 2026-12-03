# نصب خصوصی PHP/cPanel — ویدئوی جدید فعلاً به درخواست مالک در تعلیق

این بسته برای نصب و بررسی خصوصی است؛ مجوز انتشار عمومی یا تغییر DNS نیست. نسخهٔ Python، GitHub Pages و Google Sheets را تغییر نمی‌دهد. رمز، دیتابیس واقعی، حساب واقعی یا config آمادهٔ اتصال داخل ZIP نیست.

## چیدمان روی هاست

در File Manager، ZIP در **Home** حساب باز می‌شود، نه داخل `public_html`. پوشه‌ها باید هم‌سطح باشند:

```text
/home/ACCOUNT/
  public_html/             کاتالوگ، پنل React، ورودی API
  xpoint-private/
    app/                   PHP و migrationها؛ هرگز داخل public_html نیست
    storage/               عکس‌ها و source فایل‌های ورود
    publications/          Snapshotها
    temporary/
    backups/
    application.json       تنظیمات runtime؛ اپراتور فقط روی خود هاست می‌سازد
    operations.json        تنظیمات جداگانهٔ عملیات؛ هرگز به مرورگر فرستاده نمی‌شود
```

پوشهٔ خصوصی و زیرپوشه‌های داده `0700`، فایل‌های تنظیمات/داده/بکاپ `0600` باشند. unzip ممکن است modeها را رعایت نکند؛ بررسی واقعی لازم است. `public_html/.htaccess` عمداً **همهٔ دسترسی HTTP را بسته** نگه می‌دارد. صرف Extract هیچ سایت یا API ناقصی را منتشر نمی‌کند. این قفل بدون هماهنگی مالک برداشته نشود؛ نمایش خصوصی هم به HTTPS معتبر و کنترل دسترسی مستقل نیاز دارد.

## ترتیب امن نصب

1. ابتدا فایل‌های فعلیِ مقصد بررسی و در صورت وجود بکاپ شوند؛ هیچ ZIPی کورکورانه روی سایت موجود Extract نشود. بسته در پوشهٔ تازه و خصوصی قابل بررسی است.
2. `php xpoint-private/app/bin/operations.php --action=host` فقط نسخه/افزونه‌ها/سقف‌ها را گزارش می‌کند؛ رمز، phpinfo، مسیر کاربر و environment را چاپ نمی‌کند. این گزارش تأیید کامل هاست نیست.
3. نوع/نسخهٔ واقعی دیتابیس، GD/WebP، ZIP/XMLReader، intl/bcmath، CLI/Cron و مجوزهای POSIX بررسی شوند. اجرای تازهٔ schema فقط روی DB اختصاصی خالی مجاز است. حساب محدود runtime و حساب عملیات از هم جدا باشند؛ ایجاد حساب/مجوز واقعی با هماهنگی انجام می‌شود.
4. اپراتور فقط روی هاست `application.json` و `operations.json` را مطابق قرارداد `PrivateConfig.php` می‌سازد؛ هیچ credential در چت/سورس/ZIP قرار نمی‌گیرد. origin دقیقاً `https://HOST[:PORT]` است، بدون مسیر و بدون wildcard. نام دامنه و TLS صحیح پیش از ورود ضروری‌اند؛ دامنهٔ `github.io` متعلق به GitHub را نمی‌توان روی این هاست تصاحب یا برای آن گواهی گرفت.
5. اجرای `--action=migrate` به `--confirm=APPLY-PRIVATE-SCHEMA` نیاز دارد. runner فقط SQLهای با checksum صحیح را اجرا می‌کند؛ اجرای دوباره DDL ندارد. دیتابیس دارای حساب یا نتیجهٔ مبهم DDL خودکار ارتقا/ترمیم نمی‌شود. ابتدا بکاپ و بازیابی مستقل لازم است.
6. آخرین داده و فایل‌های موردتأیید، فقط پس از تطبیق وارد شوند. آخرین DB/آپلود VPS خراب هنوز محلی فرض نشده است. حساب‌های scrypt قدیمی خودکار reset نمی‌شوند؛ رمز/حساب واقعی هماهنگی جدا می‌خواهد.
7. ابتدا backup و restore روی **DB و انبار تازهٔ آفلاین** اجرا و همهٔ ۳۰ جدول، hash فایل‌ها و اشاره‌گر منتشرشده تطبیق داده شوند. ابزار هیچ Foreign Key را خاموش، SQL داخل ZIP را اجرا یا دیتابیس دارای داده را overwrite نمی‌کند.
8. تست واقعی HTTPS، ورود/خروج، مجوز تأمین/بازاریابی، Excel، آپلود عکس، پیش‌نمایش/انتشار، مشتری/آمار و رابط موبایل انجام شود. فقط بعد از تأیید مالک، دسترسی عمومی/DNS قابل اقدام است.

## فرمان‌های عملیات (نمونه، نه تنظیم آمادهٔ اجرا)

با مسیر واقعی Home و PHP 8.3 CLI میزبان جایگزین می‌شوند. config عملیات فقط خارج از document root و با مجوز امن:

```text
php xpoint-private/app/bin/operations.php --action=status --public-root=/home/ACCOUNT/public_html --config=/home/ACCOUNT/xpoint-private/operations.json
php xpoint-private/app/bin/operations.php --action=migrate --public-root=/home/ACCOUNT/public_html --config=/home/ACCOUNT/xpoint-private/operations.json --confirm=APPLY-PRIVATE-SCHEMA
php xpoint-private/app/bin/operations.php --action=backup --public-root=/home/ACCOUNT/public_html --config=/home/ACCOUNT/xpoint-private/operations.json --confirm=CREATE-PRIVATE-BACKUP
```

نام `backup-HEX.zip` و SHA خروجی برای بررسی/بازیابی استفاده می‌شود. بازیابی فقط با **config مقصد تازهٔ جدا** و `--confirm=RESTORE-FRESH-OFFLINE`؛ config زنده برای restore استفاده نشود. ZIP خصوصی شامل نام/شماره/هش حساب‌هاست؛ خارج از public_html می‌ماند و دانلود عمومی ندارد. بکاپ روی همان هاست جای کپی خارج از هاست را نمی‌گیرد؛ مقصد امن خارجی با هماهنگی مشخص می‌شود. پاک‌سازی خودکار بکاپ یا حذف داده انجام نمی‌شود.

## قرارداد config، بدون credential نمونه

`application.json`: کلیدهای `format_version:1`، `application` و `backup_root`. در `application`، مسیرهای مطلق `public_root/storage_root/publication_root/temporary_root`، `secret_key` خصوصی، آرایهٔ `origins` و `database` محدود (host/port/database/username/password) قرار دارند. شمارهٔ اعلامی `0214170300` و داخلی `2` حفظ شده‌اند.

`operations.json`: `format_version:1`، مسیر مطلق `application_config` و `database` حساب عملیات. host/name/port با runtime یکی ولی username متفاوت است. هیچ‌یک به مخزن یا ZIP اضافه نمی‌شود.

## دامنهٔ تحویل فعلی

آپلود/پردازش ویدئوی تازه به درخواست مالک در این تحویل فعال نمی‌شود. reader ویدئوی قبلاً منتشرشده حذف نشده است. در صورت وجود ویدئوی متصلِ منتقل‌نشده، Publisher صریحاً متوقف می‌شود تا فایل سالم حفظ شود؛ ویدئو بی‌صدا از محصول حذف نمی‌شود. این مورد و دادهٔ واقعی قبل از انتشار نهایی تطبیق داده می‌شوند.
