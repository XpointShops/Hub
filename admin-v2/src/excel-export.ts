import ExcelJS from 'exceljs';
import { fields, fieldLabels } from './import-options';
import type { ImportMode } from './types';
import type { ProductSummary } from './catalog-model';

// Strings are XLSX string cells, never formula/hyperlink objects (including =,+,-,@).
export function workbook(headers: string[], rows: (string | number | null)[][], note: string) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('اطلاعات', { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
  sheet.addRow(headers);
  sheet.getRow(1).font = { bold: true };
  headers.forEach((_, index) => { sheet.getColumn(index + 1).width = index ? 30 : 24; sheet.getColumn(index + 1).numFmt = '@'; });
  rows.forEach(row => sheet.addRow(row));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, rows.length + 1), column: headers.length } };
  book.addWorksheet('راهنما', { views: [{ rightToLeft: true }] }).addRow([note]);
  return book;
}
export function importWorkbook(mode: ImportMode) {
  return workbook(fields[mode].map(key => fieldLabels[key]), [],
    'فقط برگه اطلاعات وارد شود. کد کالا و قیمت را متن نگه دارید. ردیف نمونه وجود ندارد. تاریخ و واحد قیمت، محدوده موجودی و تأیید تغییرات باید در پنل انتخاب شوند.');
}
export function productsWorkbook(items: ProductSummary[], scope: string) {
  return workbook(['کد کالا', 'نام محصول', 'برند', 'مسیر دسته‌بندی', 'قیمت به ریال', 'تاریخ قیمت', 'تعداد ستاد', 'وضعیت موجودی'],
    items.map(item => [item.sku, item.name, item.brand_name, item.category_path.join(' / '), item.current_price_rial,
      item.price_business_date, item.hq_quantity, item.availability_status]), `خروجی فقط ${scope}؛ تعداد ${items.length}. مقدار خالی نامشخص است؛ صفر با خالی متفاوت است. این خروجی عملیات ورود یا انتشار نیست.`);
}
export async function saveWorkbook(book: ExcelJS.Workbook, filename: string) {
  const buffer = await book.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([new Uint8Array(buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a'); link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
