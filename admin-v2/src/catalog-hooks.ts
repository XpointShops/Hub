import { useEffect, useRef, useState } from 'react';
import { message, request } from './api';
import type { Page } from './catalog-model';
import { useUnsavedChanges } from './form-safety';

/** A reference list is complete or an explicit error; never silently offer a truncated taxonomy. */
export function useReferences<T extends { id: string }>(resource: 'brands' | 'categories' | 'tags') {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState('');
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setItems(null); setError('');
    async function load() {
      const all: T[] = [], ids = new Set<string>();
      let expectedTotal: number | null = null;
      for (let offset = 0; ; offset += 100) {
        const page = await request<Page<T>>(`/admin/${resource}?offset=${offset}&limit=100`, { signal: controller.signal });
        if (!Number.isInteger(page.total) || page.total < 0 || page.total > 5000 || !Array.isArray(page.items)) throw new Error('اندازه فهرست مرجع معتبر نیست؛ بررسی فنی لازم است.');
        if (expectedTotal !== null && expectedTotal !== page.total) throw new Error('فهرست هنگام دریافت تغییر کرد؛ دوباره بازخوانی کنید.');
        expectedTotal = page.total;
        if (page.items.length > 100 || all.length + page.items.length > page.total) throw new Error('تعداد ردیف‌های فهرست با پاسخ سرور هماهنگ نیست.');
        for (const item of page.items) {
          if (ids.has(item.id)) throw new Error('فهرست هنگام دریافت تغییر کرد؛ دوباره بازخوانی کنید.');
          ids.add(item.id); all.push(item);
        }
        if (all.length >= page.total) break;
        if (!page.items.length || offset >= 4900) throw new Error('دریافت فهرست کامل نشد؛ بازخوانی کنید.');
      }
      if (!controller.signal.aborted) setItems(all);
    }
    load().catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, [resource, epoch]);
  return { items, error, reload: () => { setItems(null); setError(''); setEpoch(value => value + 1); } };
}

/** Never auto-retry a mutation. An uncertain failure requires a fresh authoritative read. */
export function useCatalogWrite() {
  const locked = useRef(false);
  const needsRead = useRef(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  async function run<T>(operation: () => Promise<T>): Promise<T | null> {
    if (locked.current || needsRead.current) return null;
    locked.current = true; setBusy(true); setError('');
    try { return await operation(); }
    catch (error) { needsRead.current = true; setUncertain(true); setError(`${message(error)} پیش از تلاش بعدی، نتیجه را از سرور بازخوانی کنید.`); return null; }
    finally { locked.current = false; setBusy(false); }
  }
  useUnsavedChanges(false, busy);
  return { busy, uncertain, error, run, disabled: busy || uncertain };
}
