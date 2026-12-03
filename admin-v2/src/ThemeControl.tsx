import { useEffect, useState } from 'react';
type Preference = 'system' | 'light' | 'dark';
declare global {
  interface Window { XPointTheme?: { readonly preference: Preference; readonly resolved: 'light' | 'dark'; setPreference: (value: Preference) => boolean } }
}
export function ThemeControl() {
  const [preference, setPreference] = useState<Preference>(window.XPointTheme?.preference ?? 'system');
  useEffect(() => { const update = () => setPreference(window.XPointTheme?.preference ?? 'system'); window.addEventListener('xpoint:theme', update); return () => window.removeEventListener('xpoint:theme', update); }, []);
  return <details className="theme-menu"><summary aria-label="تنظیمات نمایش" title="تنظیمات نمایش"><span aria-hidden="true">⋯</span></summary><div className="theme-menu-popover"><label className="theme-control"><span>حالت نمایش</span><select aria-label="پوستهٔ نمایش" data-theme-picker value={preference} onChange={event => { const next = event.target.value as Preference; window.XPointTheme?.setPreference(next); setPreference(next); }}><option value="system">مطابق دستگاه</option><option value="light">روشن</option><option value="dark">تیره</option></select></label></div></details>;
}
