import { permissionLabels } from './access-labels';

export interface AccessProfile { id: 'supply' | 'marketing'; label: string; description: string; permissions: string[] }

/** Presets are fetched from Backend, never inferred from a supplied title or username. */
export function checkedAccessProfiles(value: unknown): AccessProfile[] {
  if (!Array.isArray(value) || value.length !== 2) throw new Error('الگوهای دسترسی دریافت نشد؛ دسترسی‌های فعلی تغییر نکرده‌اند.');
  const profiles = value as AccessProfile[];
  for (const item of profiles) {
    if (!item || !['supply', 'marketing'].includes(item.id) || typeof item.label !== 'string' || !item.label.trim() ||
        typeof item.description !== 'string' || !Array.isArray(item.permissions) || !item.permissions.length ||
        new Set(item.permissions).size !== item.permissions.length || item.permissions.some(key => !Object.hasOwn(permissionLabels, key))) {
      throw new Error('الگوی دسترسی معتبر نیست؛ حساب را با الگوی نامعتبر ذخیره نکنید.');
    }
    if (item.id === 'supply' && item.permissions.includes('catalog.publish')) throw new Error('تأمین کالا نباید مجوز انتشار داشته باشد.');
    if (item.id === 'marketing' && (!item.permissions.includes('catalog.publish') ||
        item.permissions.some(key => key.startsWith('imports.') || key === 'products.manage'))) throw new Error('الگوی بازاریابی با جداسازی تأیید و به‌روزرسانی سازگار نیست.');
  }
  if (new Set(profiles.map(item => item.id)).size !== 2) throw new Error('الگوی دسترسی تکراری است.');
  return profiles;
}

export function matchingAccessProfile(grants: string[], profiles: AccessProfile[]): string {
  const keys = [...new Set(grants)].sort();
  return profiles.find(item => [...item.permissions].sort().join('|') === keys.join('|'))?.id ?? 'custom';
}
