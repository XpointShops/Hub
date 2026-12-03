import { describe, expect, it } from 'vitest';
import { operationsStatus } from './operations-model';

const base = () => ({ environment: 'staging', database: 'available', schema_revision: '0007',
  media: { state: 'available', active_version: null, product_count: null, activation_pending: null },
  publication: { state: 'available', active_version: null, product_count: null, activation_pending: false },
  recovery: { state: 'not_configured', backup: null, restore: null }, session_ttl_seconds: 28800,
  secure_cookies: true, timezone: 'Asia/Tehran', storage_currency: 'rial', public_currency: 'toman' });

describe('owner system status contract', () => {
  it('preserves unconfigured recovery rather than inventing success', () => {
    const result = operationsStatus(base());
    expect(result.recovery.state).toBe('not_configured'); expect(result.recovery.backup).toBeNull();
  });
  it('rejects a success without a receipt and incomplete storage', () => {
    const value = base(); value.recovery.state = 'reported';
    expect(() => operationsStatus(value)).toThrow();
    expect(() => operationsStatus({ ...base(), publication: { state: 'available' } })).toThrow();
  });
  it('accepts only the matching receipt operation and a real digest', () => {
    const receipt = { format: 'xpoint-recovery-receipt/1', operation: 'backup', completed_at: '2026-11-04T05:00:00Z', manifest_sha256: 'a'.repeat(64) };
    const value = { ...base(), recovery: { state: 'reported', backup: receipt, restore: null } };
    expect(operationsStatus(value).recovery.backup?.operation).toBe('backup');
    expect(() => operationsStatus({ ...value, recovery: { ...value.recovery, restore: receipt } })).toThrow();
    expect(() => operationsStatus({ ...value, recovery: { ...value.recovery, backup: { ...receipt, manifest_sha256: 'invalid' } } })).toThrow();
  });
});
