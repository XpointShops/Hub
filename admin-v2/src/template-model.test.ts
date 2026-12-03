import { describe, expect, it } from 'vitest';
import { importTemplate, reusableConfiguration, templateMatches } from './template-model';

const id = '00000000-0000-0000-0000-000000000001';
const config = { mode: 'prices' as const, mapping: { sku: 'کد', price: 'قیمت' }, currency: 'rial' as const, inventory_policy: null, sheet_name: 'محصولات' };
const saved = { id, name: 'قیمت روز', revision: 'a'.repeat(64), configuration: config, is_shared: false, is_archived: false, can_edit: true, created_by_id: id, updated_by_id: id, created_at: '2026-11-03T00:00:00Z', updated_at: '2026-11-03T00:00:00Z' };

describe('saved reusable settings, never saved approvals', () => {
  it('never carries date, branch, file or inventory consent into saved settings', () => {
    const runtime = { mode: 'prices' as const, mapping: config.mapping, currency: 'rial', policy: '' as const, sheetName: 'محصولات', priceDate: '2026-11-03', scope: '001', scopeConfirmed: true, branch_id: id, password: 'not-for-storage' };
    expect(reusableConfiguration(runtime)).toEqual(config);
  });
  it('rejects malformed server settings instead of dropping unsupported keys', () => {
    expect(importTemplate(saved).name).toBe('قیمت روز');
    for (const changes of [{ price_date: '2026-11-03' }, { snapshot_confirmed: true }, { currency: 'unknown' }, { mapping: { ...config.mapping, secret: 'Private' } }]) expect(() => importTemplate({ ...saved, configuration: { ...config, ...changes } })).toThrow();
  });
  it('requires matching sheet and exact inspected headers before using a template', () => {
    expect(templateMatches(config, ['کد', 'قیمت'], 'محصولات')).toBe(true);
    expect(templateMatches(config, ['کد', 'قیمت'], 'دیگر')).toBe(false);
    expect(templateMatches(config, ['کد'], 'محصولات')).toBe(false);
  });
  it('saves a complete-snapshot policy but never reuses its scope or approval', () => {
    const configuration = reusableConfiguration({ mode: 'inventory', mapping: { sku: 'کد', quantity: 'تعداد' }, currency: '', policy: 'complete_snapshot', sheetName: null });
    expect(configuration.inventory_policy).toBe('complete_snapshot');
    expect(Object.keys(configuration).sort()).toEqual(['currency', 'inventory_policy', 'mapping', 'mode', 'sheet_name']);
  });
  it('requires explicit price currency, nonduplicated mappings and inventory policy', () => {
    expect(() => reusableConfiguration({ mode: 'prices', mapping: config.mapping, currency: '', policy: '', sheetName: null })).toThrow();
    expect(() => reusableConfiguration({ mode: 'prices', mapping: { sku: 'Code', price: 'Code' }, currency: 'rial', policy: '', sheetName: null })).toThrow();
    expect(() => reusableConfiguration({ mode: 'inventory', mapping: { sku: 'Code' }, currency: '', policy: '', sheetName: null })).toThrow();
  });
});
