import { describe, expect, it } from 'vitest';
import { campaign, tehranInput, tehranUTC } from './campaign-model';
const row = { id: '00000000-0000-0000-0000-000000000032', title: 'جشنواره', description: null, cta_text: null, cta_url: null, placement: 'festival', starts_at: null, ends_at: null, is_enabled: false, media_id: null, revision: 'a'.repeat(64), state: 'disabled', created_at: '2026-11-03T10:00:00Z', updated_at: '2026-11-03T10:00:00Z' };
describe('campaign transport and Tehran scheduling', () => {
  it('requires a full safe server response before enabling an editor', () => {
    expect(campaign(row).title).toBe('جشنواره');
    for (const changed of [{ revision: 'old' }, { is_enabled: 'yes' }, { placement: 'iframe' }, { media_id: 'https://not-allowed.test' }]) expect(() => campaign({ ...row, ...changed })).toThrow();
  });
  it('round trips Tehran wall time independently from machine local time', () => {
    expect(tehranInput('2026-11-03T10:00:00Z')).toBe('2026-11-03T13:30');
    expect(tehranUTC('2026-11-03T13:30')).toBe('2026-11-03T10:00:00.000Z');
    expect(tehranUTC('')).toBeNull();
    expect(() => tehranUTC('2026-02-30T10:00')).toThrow();
  });
  it('accepts optional legacy selections but rejects malformed or repeated campaign product IDs', () => {
    expect(campaign(row).product_ids).toBeUndefined();
    expect(campaign({ ...row, product_ids: [row.id] }).product_ids).toEqual([row.id]);
    for (const product_ids of [null, ['bad-id'], [row.id, row.id], Array(2001).fill(row.id)]) expect(() => campaign({ ...row, product_ids })).toThrow();
  });
});
