import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const drafts = new Map<symbol, { dirty: boolean; busy: boolean }>();
const discardMessage = 'تغییرات ذخیره‌نشده دارید. بدون ذخیره از این بخش خارج می‌شوید؟';
export function confirmDiscard(): boolean {
  if ([...drafts.values()].some(value => value.busy)) {
    window.alert('عملیات در حال انجام است؛ تا مشخص‌شدن نتیجه در همین بخش بمانید.');
    return false;
  }
  return ![...drafts.values()].some(value => value.dirty) || window.confirm(discardMessage);
}
export function useUnsavedChanges(dirty: boolean, busy = false) {
  const identity = useRef(Symbol('draft'));
  useLayoutEffect(() => {
    const key = identity.current;
    drafts.set(key, { dirty, busy });
    return () => { drafts.delete(key); };
  }, [dirty, busy]);
  return () => ![...drafts.entries()].some(([key, value]) => key !== identity.current && value.dirty) || window.confirm('در فرم دیگری تغییر ذخیره‌نشده دارید؛ با ذخیره این بخش، آن تغییر کنار گذاشته شود؟');
}
/** Only call after the server has confirmed creation; no draft is persisted. */
export function navigateAfterSave(route: string) {
  for (const value of drafts.values()) value.dirty = false;
  window.location.hash = route;
}
/** Preserve existing hash routes, including direct URL/back navigation. No draft storage. */
export function useGuardedRoute(fallback: string) {
  const initial = window.location.hash.slice(2) || fallback;
  const [route, setRoute] = useState(initial);
  const current = useRef(initial);
  useEffect(() => {
    let approvedHash: string | null = null;
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element)?.closest?.('a');
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const next = new URL(anchor.href, location.href);
      if (next.href === location.href || (next.origin === location.origin && next.pathname === location.pathname && !next.hash.startsWith('#/'))) return;
      if (!confirmDiscard()) { event.preventDefault(); event.stopImmediatePropagation(); return; }
      if (next.origin === location.origin && next.pathname === location.pathname && next.hash.startsWith('#/')) approvedHash = next.hash;
    };
    const hash = () => {
      const next = location.hash.slice(2) || fallback;
      if (next === current.current) return;
      const approved = approvedHash === location.hash;
      approvedHash = null;
      if (!approved && !confirmDiscard()) {
        history.replaceState(null, '', `${location.pathname}${location.search}#/${current.current}`);
        return;
      }
      current.current = next; setRoute(next);
    };
    const unload = (event: BeforeUnloadEvent) => {
      if (![...drafts.values()].some(value => value.dirty || value.busy)) return;
      event.preventDefault(); event.returnValue = '';
    };
    document.addEventListener('click', click, true);
    window.addEventListener('hashchange', hash);
    window.addEventListener('beforeunload', unload);
    return () => { document.removeEventListener('click', click, true); window.removeEventListener('hashchange', hash); window.removeEventListener('beforeunload', unload); };
  }, [fallback]);
  return route;
}
