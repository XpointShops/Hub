import { useEffect, useState } from 'react';
import { request, message } from './api';
import type { ReactNode } from 'react';

export const number = (value: number) => new Intl.NumberFormat('fa-IR').format(value);
export const date = (value: string | null) => value ? new Intl.DateTimeFormat('fa-IR', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran',
}).format(new Date(value)) : '—';
export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <div className={`notice ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}>{children}</div>;
}
export function Busy() { return <p className="muted busy-indicator" role="status"><span aria-hidden="true" />در حال دریافت اطلاعات…</p>; }
export function useRemote<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(''); setData(null);
    request<T>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setData(value);
    }).catch(error => {
      if (!controller.signal.aborted) setError(message(error));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, epoch]);
  return { data, error, loading, reload: () => { setLoading(true); setData(null); setEpoch(value => value + 1); } };
}
export function Pagination({ offset, limit, total, onChange }: {
  offset: number; limit: number; total: number; onChange: (offset: number) => void;
}) {
  return <div className="pagination">
    <span>{number(total ? offset + 1 : 0)} تا {number(Math.min(offset + limit, total))} از {number(total)}</span>
    <div><button type="button" className="secondary" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>قبلی</button>
      <button type="button" className="secondary" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>بعدی</button></div>
  </div>;
}
export function Value({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === '') return <>—</>;
  if (typeof value === 'boolean') return <>{value ? 'بله' : 'خیر'}</>;
  if (typeof value === 'number') return <>{Number.isSafeInteger(value) ? number(value) : 'عدد بزرگ؛ گزارش فایل را بررسی کنید'}</>;
  if (Array.isArray(value)) return <>{value.map(String).join(' ← ')}</>;
  return <>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</>;
}
