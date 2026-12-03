import seeds from '../../shared/credit-partners/partners.json';

export interface CreditPartner { id: string; name: string; description: string; is_enabled: boolean; logo_media_id: string | null }
export interface CreditView { revision: string; document: { partners: CreditPartner[] } }
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function creditView(value: unknown): CreditView {
  if (!value || typeof value !== 'object') throw new Error('پاسخ همکاران کامل نیست.');
  const row = value as CreditView;
  if (typeof row.revision !== 'string' || !/^[a-f0-9]{64}$/.test(row.revision) || !Array.isArray(row.document?.partners)) throw new Error('پاسخ همکاران معتبر نیست.');
  validatePartners(row.document.partners); return row;
}
export function validatePartners(rows: CreditPartner[]) {
  if (rows.length > 48) throw new Error('حداکثر ۴۸ همکار ثبت کنید.');
  for (const row of rows) if (!row || !uuid.test(row.id) || typeof row.name !== 'string' || !row.name.trim() || row.name.length > 160 || typeof row.description !== 'string' || row.description.length > 4000 || typeof row.is_enabled !== 'boolean' || row.logo_media_id !== null && !uuid.test(row.logo_media_id)) throw new Error('نام، توضیحات یا تصویر همکار معتبر نیست.');
  if (new Set(rows.map(item => item.id)).size !== rows.length || new Set(rows.map(item => item.name.trim().toLocaleLowerCase())).size !== rows.length) throw new Error('نام و شناسهٔ همکار نباید تکراری باشند.');
}
export function initialCreditPartners(): CreditPartner[] {
  return seeds.map((item, index) => ({ id: `c0000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, name: item.name, description: '', is_enabled: true, logo_media_id: null }));
}
export { seeds as creditSeeds };
