import { describe, expect, it } from 'vitest';
import { inventoryFormSchema, priceFormSchema } from './product-form-schema';

const valid = { amount: '۱٬۱۰۰', currency: 'toman', day: '2026-11-15', confirmed: true, largeConfirmed: true };
const price = priceFormSchema('10000', '2026-11-15');
const stock = { changeQuantity: false, count: '7', status: 'موجود', confirmed: true };

describe('price form boundaries', () => {
  it('preserves Persian input without converting money to unsafe Number', () => {
    expect(price.parse(valid)).toEqual(valid);
    expect(price.safeParse({ ...valid, amount: '9000000000000000000', currency: 'rial' }).success).toBe(true);
    expect(price.safeParse({ ...valid, amount: '900000000000000001' }).success).toBe(false);
  });
  it.each(['', '-1', '1.5', '1e6', 'Infinity', '۱۲x', '9'.repeat(81)])('rejects invalid amount %s', amount => {
    expect(price.safeParse({ ...valid, amount }).success).toBe(false);
  });
  it.each(['', 'usd'])('requires an explicit supported currency %s', currency => {
    expect(price.safeParse({ ...valid, currency }).success).toBe(false);
  });
  it.each(['', '2026-11-16', '2026-02-30', '2026-13-01', '0000-01-01', '15/11/2026'])('rejects invalid/future business date %s', day => {
    expect(price.safeParse({ ...valid, day }).success).toBe(false);
  });
  it('requires consent and a separate greater-than-50-percent consent', () => {
    expect(price.safeParse({ ...valid, confirmed: false }).success).toBe(false);
    expect(price.safeParse({ ...valid, amount: '1500', largeConfirmed: false }).success).toBe(true);
    expect(price.safeParse({ ...valid, amount: '1501', largeConfirmed: false }).success).toBe(false);
  });
  it('allows explicit zero and does not change currency or other fields', () => {
    expect(price.safeParse({ ...valid, amount: '۰' }).success).toBe(true);
  });
});

describe('inventory form boundaries', () => {
  it('leaves unselected quantity alone, even when its inactive input is invalid', () => {
    expect(inventoryFormSchema.parse({ ...stock, count: '-1' })).toEqual({ ...stock, count: '-1' });
  });
  it.each(['', '۰', '۲۱۴۷۴۸۳۶۴۷'])('accepts unknown, zero and upper bound %s', count => {
    expect(inventoryFormSchema.safeParse({ ...stock, changeQuantity: true, count, status: '' }).success).toBe(true);
  });
  it.each(['-1', '1.5', '1e4', '2147483648', '9'.repeat(31)])('rejects invalid selected quantity %s', count => {
    expect(inventoryFormSchema.safeParse({ ...stock, changeQuantity: true, count }).success).toBe(false);
  });
  it('requires a real change, a known status and consent', () => {
    expect(inventoryFormSchema.safeParse({ ...stock, status: '' }).success).toBe(false);
    expect(inventoryFormSchema.safeParse({ ...stock, status: 'فروخته شد' }).success).toBe(false);
    expect(inventoryFormSchema.safeParse({ ...stock, confirmed: false }).success).toBe(false);
  });
});
