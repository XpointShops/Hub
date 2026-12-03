import { fields, requiredFields } from './import-options';
import type { OptionForm } from './import-options';
import type { ImportMode, InventoryPolicy, Mapping } from './types';

export interface TemplateConfiguration {
  mode: ImportMode; mapping: Mapping; currency: 'rial' | 'toman' | null;
  inventory_policy: InventoryPolicy | null; sheet_name: string | null;
}
export interface ImportTemplate {
  id: string; name: string; configuration: TemplateConfiguration;
  is_shared: boolean; is_archived: boolean; can_edit: boolean; revision: string;
  created_by_id: string; updated_by_id: string; created_at: string; updated_at: string;
}
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('پاسخ قالب معتبر نیست.');
  return value as Record<string, unknown>;
};

/** Static settings only. Date, scope, branch and approvals never enter a saved template. */
export function reusableConfiguration(form: Pick<OptionForm, 'mode' | 'mapping' | 'currency' | 'policy' | 'sheetName'>): TemplateConfiguration {
  const allowed = fields[form.mode];
  if (!allowed) throw new Error('نوع قالب معتبر نیست.');
  const mapping = Object.fromEntries(Object.entries(form.mapping).filter(([field, header]) => allowed.includes(field) && header));
  if (requiredFields(form.mode).some(field => !mapping[field])) throw new Error('ستون‌های الزامی قالب را انتخاب کنید.');
  if (new Set(Object.values(mapping)).size !== Object.values(mapping).length) throw new Error('یک ستون را برای چند فیلد انتخاب نکنید.');
  const priced = ['prices', 'combined'].includes(form.mode), inventory = ['inventory', 'combined'].includes(form.mode);
  if (priced && !['rial', 'toman'].includes(form.currency)) throw new Error('واحد قیمت قالب را صریح انتخاب کنید.');
  if (form.mode === 'inventory' && !form.policy) throw new Error('روش تغییر موجودی قالب را انتخاب کنید.');
  if (inventory && form.policy && !['match_only', 'mark_available', 'complete_snapshot'].includes(form.policy)) throw new Error('روش موجودی معتبر نیست.');
  if (inventory && form.policy && form.policy !== 'mark_available' && !mapping.quantity && !mapping.availability) throw new Error('ستون تعداد یا وضعیت را انتخاب کنید.');
  return { mode: form.mode, mapping, currency: priced ? form.currency as 'rial' | 'toman' : null,
    inventory_policy: inventory && form.policy ? form.policy : null, sheet_name: form.sheetName || null };
}

export function importTemplate(value: unknown): ImportTemplate {
  const data = record(value), config = record(data.configuration), mapping = record(config.mapping);
  if (typeof data.id !== 'string' || !idPattern.test(data.id) || typeof data.name !== 'string' || !data.name.trim() || data.name.length > 120 ||
      typeof data.revision !== 'string' || !/^[a-f0-9]{64}$/.test(data.revision) ||
      ['is_shared', 'is_archived', 'can_edit'].some(key => typeof data[key] !== 'boolean') ||
      ['created_by_id', 'updated_by_id'].some(key => typeof data[key] !== 'string' || !idPattern.test(data[key] as string)) ||
      ['created_at', 'updated_at'].some(key => typeof data[key] !== 'string' || !Number.isFinite(Date.parse(data[key] as string))) ||
      Object.keys(config).some(key => !['mode', 'mapping', 'currency', 'inventory_policy', 'sheet_name'].includes(key)) ||
      Object.values(mapping).some(header => typeof header !== 'string' || !header.trim() || header.length > 160) ||
      !(config.sheet_name === null || typeof config.sheet_name === 'string' && config.sheet_name.length <= 160)) throw new Error('اطلاعات کامل قالب دریافت نشد؛ بازخوانی کنید.');
  const parsed = reusableConfiguration({ mode: config.mode as ImportMode, mapping: mapping as Mapping,
    currency: (config.currency ?? '') as string, policy: (config.inventory_policy ?? '') as InventoryPolicy | '', sheetName: config.sheet_name as string | null });
  if (JSON.stringify(parsed) !== JSON.stringify({ mode: config.mode, mapping: config.mapping, currency: config.currency, inventory_policy: config.inventory_policy, sheet_name: config.sheet_name })) {
    throw new Error('تنظیمات قالب با نسخه پنل هماهنگ نیست؛ هیچ فیلدی خودکار کنار گذاشته نمی‌شود.');
  }
  return { ...data, configuration: parsed } as unknown as ImportTemplate;
}

export function templateMatches(config: TemplateConfiguration, headers: string[], sheetName: string | null): boolean {
  return (!config.sheet_name || config.sheet_name === sheetName) && Object.values(config.mapping).every(header => headers.includes(header));
}
