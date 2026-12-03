# X.Point — سازگاری با PHP/cPanel (در حال توسعه؛ قابل انتشار نیست)

این پوشه Backend اجرایی PHP 8.3/PDO MySQL برای Hub است. کاتالوگ و پنل React حفظ شده‌اند؛ `backend/` مرجع تطبیق قراردادهاست، نه سرویس اجرایی هاست. ورودی HTTP زیر `hosting/public_html/api` و عملیات CLI زیر `bin` آماده‌اند؛ بستهٔ نصب خصوصی عمداً deny-all است و روی هاست نصب نشده است. `.htaccess` دسترسی به سورس خصوصی را می‌بندد.

وضعیت جاری: 281 تست native، 61 تطبیق بین‌زبانی، 256 سناریوی MariaDB واقعی، 12 migration، 18 backup/restore و 36 HTTPS محلی پاس‌اند. MySQL واقعی هاست و انتشار عمومی هنوز تأیید نشده‌اند. گزارش جاری در `../docs/IMPLEMENTATION_STATUS.md` است؛ شرح مراحل پایین، تاریخچهٔ توسعه است. ویدئوی تازه به درخواست مالک در تعلیق مانده، نه حذف شده است.

## پیاده‌سازی و تست فعلی

**وضعیت جاری 2026-12-03:** علاوه بر پایه‌های زیر، عکس/گالری، Excel و قالب‌ها، مدیرکل/مجوزها، جشنواره/بنر/لندتک، شعب، Publisher V4 اتمیک، دفتر مشتریان/XLSX، پیگیری تماس، آمار و اتصال داخلی APIها تکمیل و محلی آزموده‌اند. 262 تست native، 61 تطبیق بین‌زبانی و 237 سناریوی دامنه روی MariaDB واقعی محلی پاس‌اند؛ 12 تست مهاجرت و 10 منع دسترسی اضافی نیز پاس‌اند. هیچ‌کدام نصب یا تأیید هاست نیست. شرح کامل و محدودیت هر ماژول در `../docs/IMPLEMENTATION_STATUS.md` است؛ آمار و شرح مراحل قدیمی پایین، شواهد تاریخی‌اند.

`MigrationRunner` یازده SQL قفل‌شده را روی DB تازه نصب می‌کند؛ اجرای دوباره DDL ندارد، checksum/قفل/DDL مبهم را کنترل می‌کند و DB موجودِ بدون ledger را خودکار نمی‌پذیرد. `RuntimePrivileges` مجوزهای 29 جدول را از ledger/DDL جدا و DELETE را به شش جدول مشخص محدود می‌کند. `Application/HttpInput` dispatch، HTTPS/Host/CORS/body و descriptor آپلود واقعی SAPI را دارند؛ front controller و Apache هنوز نصب/تست نشده‌اند.

- `PrivateFiles` و `SnapshotReader`: خواندن bounded و فقط‌خواندنی، انبار جدا از مسیر عمومی، منع پیوند/مسیر نامعتبر، کنترل manifest/activation/pointer، checksum و عدم افشای نسخهٔ آماده.
- `PublicCatalog` و `Response`: همان API عمومی current/data/image/video، ETag/304، Cache-Control و Range/HEAD ویدئو. نسخهٔ قبلاً منتشرشده پس از rollback قابل خواندن است. دادهٔ Snapshot بدون تغییر byte یا دسته‌بندی، شامل V4 و لندتک، به کلاینت فعلی می‌رسد.
- `AuthProtocol`، `AuthService` و `AuthApi`: پایهٔ احراز هویت با Argon2id، session opaque، نقش‌های مالک/اپراتور موجود، بازخوانی مجوز در هر درخواست، Origin دقیق، CSRF، rate limit پایدار، logout و audit تراکنشی. JSON و ویژگی‌های Secure/HttpOnly/SameSite=Strict/path کوکی با کلاینت React هماهنگ‌اند. هیچ مدیر یا رمز واقعی seed نشده است.
- `Database`: PDO و native prepared statements، UTF-8، خطای امن و مرز تراکنش. Migration اولیه فقط چهار جدول احراز هویت `xp_*` را تعریف می‌کند؛ Migration یا SQL روی هاست اجرا نشده است.
- `HostProfile` و `bin/check-host.php`: گزارش CLI بدون phpinfo، رمز، environment یا مسیر فایل. خودش هرگز آمادگی انتشار یا تست‌شدن MySQL را تأیید نمی‌کند.
- `CatalogService`/`CatalogApi`، `CategoryTree` و `CatalogInput`: مدیریت محصول/برند/دسته، CAS تکی/گروهی، درخت سه‌سطحی، قیمت تاریخ‌دار و تأیید جهش قیمت، موجودی مستقل ستاد، تاریخچه و آرشیو/بازیابی امن. ایجاد/بازیابی همیشه پنهان است؛ هیچ نوشته‌ای Snapshot منتشر نمی‌کند. هر write با قفل singleton تراکنشی، بازخوانی مجوز/session، audit و افزایش نسل منبع انجام می‌شود.
- `TagService`/`TagApi`: برچسب‌های سفارشی، تغییر نام و add/remove/replace تکی/گروهی با سقف 32، CAS انتخاب و مجوز موجود `products.manage`. حذف فقط binding است. نقش runtime برای این قابلیت فقط روی `xp_product_tags` به DELETE نیاز دارد؛ DELETE عمومی روی محصولات/تگ‌ها/قیمت‌ها لازم نیست.
- Migrationهای `0002_catalog.sql` و `0003_tags.sql`: جدول‌های کاتالوگ/تگ با FK واقعی InnoDB و unique قیمت فعال، SKU متنی، BIGINT و CHECK. روی هاست اجرا نشده‌اند؛ DDL فعلاً فقط در گیت DB کاملاً تازه اعمال می‌شود، نه با installer قابل ازسرگیری/ترمیم DB موجود.
- `contracts/api-inventory.json`: فهرست مکانیکی 112 عملیات؛ اکنون 19 عملیات منتقل نشده و بقیه برچسب دقیق adapter/partial دارند. فیلترهای `missing_images/latest_import` واقعی‌اند. ویدئو/آپلود ادامه‌پذیر/گزارش بکاپ بازند؛ این شمارش درصد پیشرفت یا تضمین parity نیست. تغییر منبع API کنترل stale inventory را متوقف می‌کند.

## تست واقعی اجراشده در 2026-12-02

روی PHP رسمی قابل‌حمل 8.3.37 x64 با checksum مرجع، بدون نصب سیستم یا تغییر PATH:

- 25 تست بومی PHP؛ بخش persistence ورود روی **SQLite in-memory**، نه MySQL.
- 22 تست تطبیق بین‌زبانی: Snapshot با خود `SnapshotStore` پایتون تولید و توسط PHP واقعی خوانده شد؛ کلاینت JS عمومیِ دست‌نخورده پاسخ PHP را مصرف کرد. SKU، دسته/زیرمجموعه، BIGINT قیمت، لندتک، جلوگیری از پیش‌نویس، خرابی داده، rollback و range بررسی شدند.
- 8 تست تطبیق Unicode با توابع واقعی دسته/برند نسخه Python (جمع بین‌زبانی 30).
- 51 سناریوی کالا و 16 سناریوی تگ، هم روی SQLite موقت و هم روی **MariaDB واقعی portable 11.4.14** با دادهٔ ساختگی پاس شدند. دو پردازش concurrent دقیقاً یک commit و یک 409 دادند؛ audit/generation تطبیق شد. با نقش حداقلی، شش دسترسی اضافی واقعاً رد و تراکنش معمول کاتالوگ/حذف صرفاً binding تگ تأیید شد. این تأیید MySQL server مستقل یا DB واقعی cPanel نیست.
- هیچ حساب واقعی، فایل موجود کاربر، دیتابیس هاست، DNS، سرویس عمومی، GitHub Pages یا Google Sheets تغییر نکرد.

اجرای تکرارپذیر محلی از ریشهٔ پروژه:

```powershell
.\.venv\Scripts\python.exe scripts/run-php-foundation.py --php .artifacts/php-runtime-8.3.37/runtime/php.exe --extension-dir .artifacts/php-runtime-8.3.37/runtime/ext
```

این گیت SQLite را فقط برای تست محلی استفاده می‌کند؛ فعال‌کردن SQLite روی هاست لازم نیست. `intl` و `bcmath` برای هویت متن و محاسبات دقیق لازم‌اند. تطبیق Linux، مجوزهای POSIX، Apache/PHP-FPM، HTTPS و دیتابیس واقعی هاست هنوز لازم‌اند.

گیت تکرارپذیر MariaDB رسمیِ portable و checksum‌شده، بدون نصب سرویس یا دسترسی به هاست:

```powershell
.\.venv\Scripts\python.exe scripts/run-php-mariadb.py --php .artifacts/php-runtime-8.3.37/runtime/php.exe --extension-dir .artifacts/php-runtime-8.3.37/runtime/ext --mariadb .artifacts/mariadb-11.4.14/runtime/mariadb-11.4.14-winx64
```

این ابزار فقط دیتابیس تازهٔ `local_xptest_XXXXXXXX` روی پردازش متعلق به خودش و loopback می‌سازد، تنظیمات ساختگی را در `.artifacts` خصوصی نگه می‌دارد، لاگ بدون credential می‌نویسد و پردازش خودش را در پایان متوقف می‌کند. نباید برای دیتابیس هاست یا دادهٔ واقعی استفاده شود. شواهد نهایی: `gate-20261202T121841113677Z` و `mariadb-20261202T121850853449Z` در `.artifacts/php-port/`.

## گیت اختیاری MySQL واقعی — هنوز اجرا نشده

`bin/test-mysql.php` فقط CLI و فقط با تأیید صریح، config خصوصی و یک دیتابیس **تازه و خالی** با الگوی نام `ACCOUNT_xptest_XXXXXXXX` کار می‌کند. پیش از DDL، هویت دیتابیس، خالی‌بودن آن، PDO، Argon2id و InnoDB بررسی می‌شوند. چهار جدول و رکوردهای کاملاً ساختگی می‌سازد؛ هیچ حساب انسانی یا دسترسی عمومی ایجاد نمی‌شود و چیزی حذف نمی‌شود. در خطا SQL/رمز/DSN چاپ نمی‌شود. config باید خارج از public_html و سورس، با مجوز امن باشد.

اجرای آن روی هاست، ساخت دیتابیس/کاربر دیتابیس آزمایشی و تعیین مجوزها هنوز انجام نشده‌اند. این فایل نباید بدون هماهنگی واقعی میزبان یا روی DB اصلی اجرا شود. تست آزمایشی هیچ داده یا مدرکی از آخرین DB سرور خراب را جایگزین نمی‌کند.

## باقی‌مانده‌های ضروری و موانع انتشار

1. ویدئو/آپلود ادامه‌پذیر/پردازش و worker متناسب با امکانات واقعی هاست؛ ویدئو حذف نشده و Publisher فعلاً در برخورد با لینک ویدئو صریحاً متوقف می‌شود. GD/ZIP، FFmpeg و سقف‌های واقعی میزبان باید بررسی شوند.
2. backup/restore عملیاتی، ارتقای هاست با شرط بکاپ، front controller و بسته‌بندی پس از تکمیل، تست Apache/PHP-FPM/HTTPS/مرورگر/موبایل/بار و مجوزهای POSIX. Windows اثبات دوام fsync پوشه در Linux نیست؛ پردازش GD هم داخل worker است، نه decoder جداگانهٔ قابل توقف.
3. آخرین DB/آپلودهای VPS قبلی، تطبیق و مهاجرت داده/حساب، دامنه و TLS معتبر. هش scrypt قدیمی خودکار تبدیل یا بی‌اجازه reset نمی‌شود.
4. Import موجودی اختیاری شعبه هنوز 503 می‌دهد و به موجودی مستقل ستاد تبدیل نمی‌شود؛ قابلیت‌های قبلی نباید برای انتشار حذف شوند.

**سازگاری رمزهای قدیمی:** هش سفارشی scrypt پایتون به Argon2id PHP تبدیل خودکار نشده و نباید بی‌اجازه reset یا به‌عنوان رمز معتبر قبول شود. انتقال یا تعویض حساب‌های موجود به هماهنگی جدا و آزمون سازگاری نیاز دارد. صرف فعال‌کردن افزونهٔ PostgreSQL در cPanel، Backend Python را قابل اجرا نمی‌کند. Backend پایتون و فایل‌های اصلی سایت قبلی دست‌نخورده می‌مانند.

هیچ فایل ناقص این پوشه نباید با عنوان «نسخهٔ نهایی سایت» عمومی شود.
