import { describe, expect, it } from 'vitest';
import { canReadProducts, categoryChain, changedFields, formatMoney, integerText, largePriceChange, moneyRial, parentOptions, quantity } from './catalog-model';
import type { Category } from './catalog-model';
import type { SessionData } from '@xpoint/catalog-client';

const make = (id: string, name: string, level: number, parent_id: string | null): Category => ({
  id, name, level, parent_id, slug: id, sort_order: 0, is_enabled: true, effective_enabled: true,
  path: [], updated_at: '2026-11-03T00:00:00Z', revision: 'a'.repeat(64),
});
const categories = [make('home', 'لوازم خانگی', 1, null), make('fridge', 'یخچال', 2, 'home'),
  make('four-door', 'چهار درب', 3, 'fridge'), make('digital', 'کالای دیجیتال', 1, null)];

describe('exact price and independent inventory inputs', () => {
  it('normalizes Persian/Arabic digits without number rounding', () => {
    expect(integerText('۹٬۰۰۰٬۰۰۰٬۰۰۰٬۰۰۰٬۰۰۰٬۰۰۰')).toBe('9000000000000000000');
    expect(integerText('٠٠١٢')).toBe('12'); // This function is for numbers, never SKU.
    expect(moneyRial('۱٬۱۰۰', 'toman')).toBe('11000');
    expect(formatMoney('9000000000000000000')).toContain('۹');
  });
  it.each(['-1', '1.5', '1e6', 'Infinity', '', '۹x'])('rejects invalid integer %s', value => {
    expect(() => integerText(value)).toThrow();
  });
  it('requires an explicit currency and checks the rial bound after conversion', () => {
    expect(() => moneyRial('1000', '')).toThrow();
    expect(() => moneyRial('900000000000000001', 'toman')).toThrow();
    expect(moneyRial('9000000000000000000', 'rial')).toBe('9000000000000000000');
  });
  it('distinguishes unknown quantity from zero and applies the PostgreSQL integer bound', () => {
    expect(quantity('')).toBeNull(); expect(quantity('۰')).toBe(0);
    expect(quantity('۲۱۴۷۴۸۳۶۴۷')).toBe(2147483647);
    expect(() => quantity('۲۱۴۷۴۸۳۶۴۸')).toThrow();
  });
  it('uses exact arithmetic for the greater-than-50-percent warning', () => {
    expect(largePriceChange('1000', '1500')).toBe(false);
    expect(largePriceChange('1000', '1501')).toBe(true);
    expect(largePriceChange('9000000000000000000', '4500000000000000000')).toBe(false);
    expect(largePriceChange('0', '1000')).toBe(true);
    expect(largePriceChange(null, '1000')).toBe(false);
  });
});
describe('taxonomy and minimal patch commands', () => {
  it('builds all three levels and preserves a valid root-only selection', () => {
    expect(categoryChain(categories, 'four-door').map(item => item.name)).toEqual(['لوازم خانگی', 'یخچال', 'چهار درب']);
    expect(categoryChain(categories, 'home')).toHaveLength(1);
    expect(categoryChain(categories, '')).toEqual([]);
  });
  it('does not silently clear a missing, cyclic or partial category', () => {
    expect(() => categoryChain(categories, 'missing')).toThrow();
    expect(() => categoryChain(categories.slice(1), 'four-door')).toThrow();
    expect(() => categoryChain([make('loop', 'چرخه', 1, 'loop')], 'loop')).toThrow();
  });
  it('offers only parents that cannot cause cycles or exceed depth three', () => {
    expect(parentOptions(categories, 'fridge').map(item => item.id)).toEqual(['home', 'digital']);
    expect(parentOptions(categories, 'home').map(item => item.id)).toEqual([]); // Subtree height two.
    expect(parentOptions(categories, '').some(item => item.id === 'four-door')).toBe(false);
  });
  it('sends only edits and preserves explicit null versus omission', () => {
    expect(changedFields({ name: 'old', brand_id: 'disabled-brand', category_id: null },
      { name: 'new', brand_id: 'disabled-brand', category_id: null })).toEqual({ name: 'new' });
    expect(changedFields({ brand_id: 'old' }, { brand_id: null })).toEqual({ brand_id: null });
  });
  it('does not infer catalog read permission from unrelated report grants', () => {
    const session = { is_owner: false, permissions: ['audit.view'] } as SessionData;
    expect(canReadProducts(session)).toBe(false);
    expect(canReadProducts({ ...session, permissions: ['imports.inventory'] })).toBe(true);
  });
});
