type Receipt = { format: 'xpoint-recovery-receipt/1'; operation: 'backup' | 'restore-rehearsal'; completed_at: string; manifest_sha256: string };
type Storage = { state: 'not_configured' | 'available' | 'unavailable'; active_version: string | null; product_count: number | null; activation_pending: boolean | null };
export interface OperationsStatus {
  environment: 'development' | 'test' | 'staging' | 'production'; database: 'available' | 'unavailable'; schema_revision: string | null;
  media: Storage; publication: Storage;
  recovery: { state: 'not_configured' | 'not_reported' | 'reported' | 'invalid'; backup: Receipt | null; restore: Receipt | null };
  session_ttl_seconds: number; secure_cookies: boolean; timezone: 'Asia/Tehran'; storage_currency: 'rial'; public_currency: 'toman';
}
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('گزارش وضعیت سیستم معتبر نیست؛ دوباره بازخوانی کنید.');
  return value as Record<string, unknown>;
};
export function operationsStatus(value: unknown): OperationsStatus {
  const row = object(value), media = object(row.media), publication = object(row.publication), recovery = object(row.recovery);
  if (!['development', 'test', 'staging', 'production'].includes(String(row.environment)) || !['available', 'unavailable'].includes(String(row.database)) ||
    !(row.schema_revision === null || typeof row.schema_revision === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(row.schema_revision)) ||
    !Number.isInteger(row.session_ttl_seconds) || Number(row.session_ttl_seconds) < 900 || Number(row.session_ttl_seconds) > 86400 ||
    typeof row.secure_cookies !== 'boolean' || row.timezone !== 'Asia/Tehran' || row.storage_currency !== 'rial' || row.public_currency !== 'toman' ||
    !['not_configured', 'not_reported', 'reported', 'invalid'].includes(String(recovery.state))) throw new Error('نسخه گزارش وضعیت با پنل هماهنگ نیست.');
  for (const item of [media, publication]) {
    if (!['not_configured', 'available', 'unavailable'].includes(String(item.state)) ||
      !(item.active_version === null || typeof item.active_version === 'string' && /^v1-[a-f0-9]{64}$/.test(item.active_version)) ||
      !(item.product_count === null || Number.isSafeInteger(item.product_count) && Number(item.product_count) >= 0) ||
      !(item.activation_pending === null || typeof item.activation_pending === 'boolean')) throw new Error('گزارش انبار کامل نیست؛ موفق فرض نمی‌شود.');
  }
  for (const key of ['backup', 'restore']) {
    const item = recovery[key];
    if (item === null) continue;
    const receipt = object(item);
    if (recovery.state !== 'reported' || receipt.format !== 'xpoint-recovery-receipt/1' ||
      receipt.operation !== (key === 'backup' ? 'backup' : 'restore-rehearsal') ||
      typeof receipt.completed_at !== 'string' || !Number.isFinite(Date.parse(receipt.completed_at)) ||
      typeof receipt.manifest_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(receipt.manifest_sha256)) throw new Error('رسید پشتیبان معتبر نیست؛ موفق فرض نمی‌شود.');
  }
  if (recovery.state === 'reported' && !recovery.backup && !recovery.restore) throw new Error('رسید موفقی در گزارش موجود نیست.');
  return row as unknown as OperationsStatus;
}
