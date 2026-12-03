import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeContactPhone, contactDestination } from '../purchase-journey.mjs';
test('callback phone normalization accepts Persian/Arabic/+98 but not landlines or arbitrary strings', () => {
  for (const value of ['09999999999', '۰۹۹۹۹۹۹۹۹۹۹', '+98 999 999 9999']) assert.equal(normalizeContactPhone(value), '09999999999');
  for (const value of ['0214170300', 'not-a-phone', 'javascript:09999999999', '099999999990', '', null]) assert.equal(normalizeContactPhone(value), null);
});
test('customer-service tel destination preserves the confirmed number and extension exactly', () => {
  assert.equal(contactDestination({ phone: '0214170300', extension: '2', callback_available: true }), 'tel:0214170300;ext=2');
  for (const value of [{ phone: 'javascript:alert(1)', extension: '2', callback_available: true }, { phone: '0214170300', extension: '2;body=unsafe', callback_available: true }, { phone: '0214170300', extension: '2', callback_available: 'yes' }]) assert.throws(() => contactDestination(value));
});
