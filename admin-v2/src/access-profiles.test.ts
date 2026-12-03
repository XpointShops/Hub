import { describe, expect, it } from 'vitest';
import { checkedAccessProfiles, matchingAccessProfile } from './access-profiles';

const profiles = [
  { id: 'supply' as const, label: 'تأمین کالا', description: 'به‌روزرسانی بدون انتشار', permissions: ['imports.add', 'imports.prices', 'imports.inventory', 'imports.categories', 'products.manage', 'media.manage'] },
  { id: 'marketing' as const, label: 'مدیر بازاریابی', description: 'تأیید و انتشار', permissions: ['catalog.publish', 'reports.view', 'audit.view', 'campaigns.manage', 'media.manage'] },
];

describe('owner-selected supply and marketing capability profiles', () => {
  it('recognizes exact capability sets, not arbitrary titles or partial matches', () => {
    expect(checkedAccessProfiles(profiles)).toEqual(profiles);
    expect(matchingAccessProfile([...profiles[0].permissions].reverse(), profiles)).toBe('supply');
    expect(matchingAccessProfile(profiles[1].permissions, profiles)).toBe('marketing');
    expect(matchingAccessProfile(['imports.prices', 'imports.inventory'], profiles)).toBe('custom');
    expect(matchingAccessProfile([...profiles[0].permissions, 'catalog.publish'], profiles)).toBe('custom');
  });
  it('rejects a supply template that can publish', () => {
    expect(() => checkedAccessProfiles([{ ...profiles[0], permissions: [...profiles[0].permissions, 'catalog.publish'] }, profiles[1]])).toThrow('تأمین کالا');
  });
  it('rejects marketing templates with price/product write access or no publication grant', () => {
    for (const permissions of [['reports.view'], ['catalog.publish', 'imports.prices'], ['catalog.publish', 'products.manage']]) {
      expect(() => checkedAccessProfiles([profiles[0], { ...profiles[1], permissions }])).toThrow();
    }
  });
  it('does not invent or elevate grants from malformed, duplicate or unknown templates', () => {
    for (const bad of [null, {}, [], [profiles[0]], [profiles[0], profiles[0]],
      [profiles[0], { ...profiles[1], permissions: ['*'] }],
      [profiles[0], { ...profiles[1], permissions: ['catalog.publish', 'catalog.publish'] }]]) {
      expect(() => checkedAccessProfiles(bad)).toThrow();
    }
  });
});
