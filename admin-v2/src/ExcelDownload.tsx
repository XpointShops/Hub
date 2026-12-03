import { useState } from 'react';
import { message } from './api';
import type { ImportMode } from './types';
import type { ProductSummary } from './catalog-model';

export function ExcelDownload({ mode, items, scope }: { mode?: ImportMode; items?: ProductSummary[]; scope?: string }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function download() {
    setBusy(true); setError('');
    try {
      const excel = await import('./excel-export');
      await excel.saveWorkbook(mode ? excel.importWorkbook(mode) : excel.productsWorkbook(items ?? [], scope ?? ''),
        mode ? `xpoint-template-${mode}.xlsx` : 'xpoint-products.xlsx');
    } catch (reason) { setError(message(reason)); } finally { setBusy(false); }
  }
  return <><button type="button" className="secondary" disabled={busy || (!mode && !items?.length)} onClick={download}>
    {busy ? 'آماده‌سازی Excel…' : mode ? 'دریافت قالب خالی Excel' : `Excel؛ ${scope}`}</button>{error && <p role="alert">{error}</p>}</>;
}
