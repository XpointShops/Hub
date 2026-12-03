import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { importWorkbook, productsWorkbook, workbook } from './excel-export';
import { fields, fieldLabels } from './import-options';
import type { ImportMode } from './types';
import type { ProductSummary } from './catalog-model';
async function reload(book: ExcelJS.Workbook) {
  const result = new ExcelJS.Workbook(); await result.xlsx.load(await book.xlsx.writeBuffer()); return result;
}
describe('browser XLSX contracts', () => {
  for (const mode of Object.keys(fields) as ImportMode[]) it(`blank ${mode} template has exactly import-compatible headers, no sample product`, async () => {
    const book = await reload(importWorkbook(mode)), sheet = book.worksheets[0];
    expect(sheet.getRow(1).values).toEqual([undefined, ...fields[mode].map(key => fieldLabels[key])]);
    expect(sheet.rowCount).toBe(1); expect(sheet.views[0].rightToLeft).toBe(true); expect(sheet.getColumn(1).numFmt).toBe('@');
  });
  it('literal spreadsheet payloads remain strings after ZIP roundtrip, never formula or link', async () => {
    const values = ['00123', '=HYPERLINK("https://invalid.example","x")', '+cmd', '-10', '@SUM(A1)', '<img src=x>', '۹۰۰'];
    const book = await reload(workbook(['کد'], values.map(value => [value]), 'test'));
    values.forEach((value, index) => { const cell = book.worksheets[0].getCell(index + 2, 1); expect(cell.value).toBe(value); expect(cell.type).toBe(ExcelJS.ValueType.String); });
  });
  it('exports only supplied rows with exact monetary string, zero vs unknown and leading zeros', async () => {
    const item: ProductSummary = { id: 'test', brand_id: null, category_id: null, visibility_override: 'hidden', is_draft: true, archived_at: null, public_visible: false, updated_at: '', revision: 'a'.repeat(64), sku: '0007', name: 'نمونه', brand_name: null, category_path: [], current_price_rial: '9000000000000000000', price_business_date: null, hq_quantity: 0, availability_status: 'عدم نمایش' };
    const sheet = (await reload(productsWorkbook([item, { ...item, hq_quantity: null }], 'انتخاب‌شده'))).worksheets[0];
    expect(sheet.rowCount).toBe(3); expect(sheet.getCell('A2').value).toBe('0007');
    expect(sheet.getCell('E2').value).toBe('9000000000000000000'); expect(sheet.getCell('G2').value).toBe(0); expect(sheet.getCell('G3').value).toBeNull();
  });
  it('patched uuid remains compatible with ExcelJS conditional formatting writer', async () => {
    const book = workbook(['test'], [[1]], 'test');
    book.worksheets[0].addConditionalFormatting({ ref: 'A2', rules: [{ type: 'dataBar', priority: 1, minLength: 0, maxLength: 100, cfvo: [{ type: 'min' }, { type: 'max' }] }] });
    expect((await book.xlsx.writeBuffer()).byteLength).toBeGreaterThan(100);
  });
});
