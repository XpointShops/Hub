import { expect, test } from 'vitest';
import { branchPhones, branchPin } from './branch-fields';
test('pin parsing uses the explicit destination, not the camera', () => {
  expect(branchPin('https://www.google.com/maps/place/test/@36,52,12z/data=!3d35.7!4d51.4')).toEqual([35.7, 51.4]);
  expect(branchPin('https://www.google.com/maps/@35.7,51.4,12z')).toBeNull();
  expect(branchPin('https://neshan.org/maps/routing/car/destination/35.7,51.4')).toEqual([35.7, 51.4]);
  expect(branchPin('۳۵.۷, ۵۱.۴')).toEqual([35.7, 51.4]);
  expect(branchPin('0,0')).toBeNull();
  expect(branchPin('https://nshn.ir/opaque')).toBeNull();
});
test('phone parsing normalizes country prefix and preserves leading zero', () => {
  expect(branchPhones('+98 21 12345678؛۰۲۱۱۲۳۴۵۶۷۸')).toEqual(['02112345678']);
  expect(branchPhones('0098 21 12345678/02198765432')).toEqual(['02112345678', '02198765432']);
});
