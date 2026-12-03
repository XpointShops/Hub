import { pageData } from './content-model';
export interface Campaign {
  id: string; title: string; description: string | null; cta_text: string | null; cta_url: string | null;
  placement: 'festival' | 'banner'; starts_at: string | null; ends_at: string | null;
  is_enabled: boolean; media_id: string | null; created_at: string; updated_at: string; revision: string;
  state: 'disabled' | 'scheduled' | 'active' | 'ended';
  product_ids?: string[];
}
const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function campaign(value: unknown): Campaign {
  if (!value || typeof value !== 'object') throw new Error('پاسخ جشنواره کامل نیست.');
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || !id.test(row.id) || typeof row.title !== 'string' || !row.title.trim() || row.title.length > 250 ||
      !['festival', 'banner'].includes(String(row.placement)) || typeof row.is_enabled !== 'boolean' ||
      typeof row.revision !== 'string' || !/^[a-f0-9]{64}$/.test(row.revision) || !['disabled', 'scheduled', 'active', 'ended'].includes(String(row.state)) ||
      (row.media_id !== null && (typeof row.media_id !== 'string' || !id.test(row.media_id)))) throw new Error('اطلاعات جشنواره معتبر نیست؛ بازخوانی کنید.');
  for (const key of ['created_at', 'updated_at', 'starts_at', 'ends_at']) {
    if (row[key] === null && ['starts_at', 'ends_at'].includes(key)) continue;
    if (typeof row[key] !== 'string' || !Number.isFinite(Date.parse(row[key] as string))) throw new Error('زمان جشنواره معتبر نیست.');
  }
  for (const [key, max] of [['description', 20000], ['cta_text', 120], ['cta_url', 1000]] as const) {
    if (row[key] !== null && (typeof row[key] !== 'string' || (row[key] as string).length > max)) throw new Error('متن جشنواره کامل نیست.');
  }
  if (row.product_ids !== undefined && (!Array.isArray(row.product_ids) || row.product_ids.length > 2000 || new Set(row.product_ids).size !== row.product_ids.length || row.product_ids.some(value => typeof value !== 'string' || !id.test(value)))) throw new Error('انتخاب محصولات جشنواره معتبر نیست.');
  return row as unknown as Campaign;
}
export const campaignPage = (value: unknown) => pageData(value, campaign);
/** IANA-zone conversion, independent of the employee computer's local time zone. */
export function tehranInput(value: string | null): string {
  if (!value) return '';
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Tehran', calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const part = (name: string) => parts.find(row => row.type === name)?.value;
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}
export function tehranUTC(value: string): string | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error('زمان را با انتخابگر تاریخ وارد کنید.');
  const candidate = Date.parse(value + ':00Z');
  if (!Number.isFinite(candidate)) throw new Error('تاریخ معتبر نیست.');
  const displayed = Date.parse(tehranInput(new Date(candidate).toISOString()) + ':00Z');
  const result = new Date(candidate - (displayed - candidate)).toISOString();
  if (tehranInput(result) !== value) throw new Error('این زمان در منطقه تهران معتبر نیست.');
  return result;
}
