import { describe, expect, it } from 'vitest';
import { buildOptions, suggestMapping, tehranToday } from './import-options';
import type { OptionForm } from './import-options';

const base = (changes: Partial<OptionForm> = {}): OptionForm => ({
  mode: 'prices', mapping: { sku: 'کد', price: 'قیمت' }, currency: 'rial', priceDate: '2026-11-02',
  policy: '', scope: '', scopeConfirmed: false, sheetName: null, ...changes,
});
describe('explicit and safe Excel options', () => {
  it('price-only mode never infers inventory availability', () => {
    expect(buildOptions(base())).toEqual({ mode: 'prices', mapping: { sku: 'کد', price: 'قیمت' },
      currency: 'rial', price_date: '2026-11-02' });
  });
  it('never guesses a missing currency', () => {
    expect(() => buildOptions(base({ currency: '' }))).toThrow('واحد');
  });
  it('rejects duplicate column assignment', () => {
    expect(() => buildOptions(base({ mapping: { sku: 'کد', price: 'کد' } }))).toThrow('یک فیلد');
  });
  it('combined mode can explicitly leave inventory unchanged', () => {
    expect(buildOptions(base({ mode: 'combined' }))).not.toHaveProperty('inventory_policy');
  });
  it('requires an inventory policy and a stock column for match-only', () => {
    expect(() => buildOptions(base({ mode: 'inventory', mapping: { sku: 'کد' } }))).toThrow('روش');
    expect(() => buildOptions(base({ mode: 'inventory', policy: 'match_only', mapping: { sku: 'کد' } }))).toThrow('ستون تعداد');
  });
  it('complete snapshots need an explicit scope and confirmation', () => {
    const options = base({ mode: 'inventory', policy: 'complete_snapshot', mapping: { sku: 'کد', quantity: 'تعداد' } });
    expect(() => buildOptions(options)).toThrow('محدوده');
    expect(() => buildOptions({ ...options, scope: '001\n002' })).toThrow('محدوده');
    expect(buildOptions({ ...options, scope: '001\n002\n001', scopeConfirmed: true }))
      .toMatchObject({ snapshot_scope_skus: ['001', '002'], snapshot_confirmed: true });
  });
  it('filters unrelated mapping fields and preserves the selected sheet', () => {
    const options = buildOptions(base({ mapping: { sku: 'کد', price: 'قیمت', availability: 'وضعیت' }, sheetName: 'قیمت روز' }));
    expect(options.mapping).not.toHaveProperty('availability');
    expect(options.sheet_name).toBe('قیمت روز');
  });
  it('suggests only unique, existing header choices', () => {
    expect(suggestMapping('add', ['کد', 'نام محصول', 'برند'])).toEqual({ sku: 'کد', name: 'نام محصول', brand: 'برند' });
  });
  it('uses Gregorian business dates at the Tehran timezone boundary', () => {
    expect(tehranToday(new Date('2026-11-01T21:00:00Z'))).toBe('2026-11-02');
  });
});
