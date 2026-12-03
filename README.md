# X.Point Hub

کاتالوگ و پنل مدیریت Hub؛ مستقل از پروژهٔ CV.

- مقصد مخزن: `XpointShops/Hub`
- آدرس پیشنهادی پیش‌فرض Pages: `https://xpointshops.github.io/Hub/`؛ هنوز فعال نشده است.
- Frontend: کاتالوگ سازگار با Snapshot و پنل React/TypeScript.
- Backend اجرایی این تحویل: PHP 8.3، PDO MySQL و یازده migration قفل‌شده.
- پنل مدیریت کنار API روی HTTPS همان هاست می‌ماند؛ احراز هویت به کوکی بین GitHub و هاست وابسته نیست.
- ویدئوی تازه به درخواست مالک در تعلیق است؛ خواندن ویدئوی منتشرشده حذف نشده است.

## ساخت و تست محلی

```text
node --test catalog-v2/tests/*.test.mjs shared/catalog-client/tests/*.test.mjs
npm ci --prefix admin-v2
npm test --prefix admin-v2
npm run build --prefix admin-v2
node catalog-v2/build.mjs --api-base=https://YOUR-APPROVED-HUB-API/api/v1 --public-base=/Hub/
```

آدرس API یک ورودی عمومی build است، نه رمز. build با دامنهٔ نمونه نباید منتشر شود. workflow فعلی فقط تست می‌کند و هیچ دسترسی استقرار، رمز واقعی یا job انتشار عمومی ندارد.

`backend/` مرجع Python برای تطبیق قراردادها و تست مهاجرت است، نه سرویس اجرایی هاست PHP. `app.js/index.html/styles.css` ورودی‌های سازگاریِ build از نسخهٔ قبلی‌اند؛ روی Pages فقط خروجی پاک‌سازی‌شدهٔ `catalog-v2/dist` مجاز است. هیچ وابستگی اجرایی Google Sheets/Apps Script/Drive در خروجی نسخهٔ ۲ پذیرفته نمی‌شود.

وضعیت واقعی و محدودیت‌ها: [گزارش پیاده‌سازی](docs/IMPLEMENTATION_STATUS.md). چیدمان و مرزهای Hub/CV: [طرح انتشار مستقل](docs/HUB_DEPLOYMENT_PLAN.md).
