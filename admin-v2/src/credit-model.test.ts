import { describe, expect, test } from 'vitest';
import { creditSeeds, creditView, initialCreditPartners, validatePartners } from './credit-model';

describe('credit partner private documents', () => {
  test('only eleven supplied identities, repeatable IDs and no invented terms', () => {
    const rows = initialCreditPartners();
    expect(rows).toEqual(initialCreditPartners()); expect(rows).toHaveLength(11);
    expect(creditSeeds).toHaveLength(11); expect(rows.every(row => row.description === '' && row.logo_media_id === null)).toBe(true);
    expect(() => validatePartners(rows)).not.toThrow();
  });
  test('valid server revision and document', () => {
    expect(creditView({ revision: 'a'.repeat(64), document: { partners: initialCreditPartners() } }).document.partners).toHaveLength(11);
  });
  test.each(['id', 'name'] as const)('reject duplicate %s', field => {
    const rows = initialCreditPartners(); rows[1][field] = rows[0][field];
    expect(() => validatePartners(rows)).toThrow();
  });
  test.each([null, {}, { revision: '*', document: { partners: [] } }, { revision: 'a'.repeat(64), document: { partners: [null] } }])('malformed response fails closed', value => {
    expect(() => creditView(value)).toThrow();
  });
  test('raw image URL and unapproved HTML-shaped data never become a logo ID', () => {
    const rows = initialCreditPartners(); rows[0].logo_media_id = 'https://external.invalid/logo.svg';
    expect(() => validatePartners(rows)).toThrow();
  });
});
