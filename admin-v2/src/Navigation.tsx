import type { ReactNode } from 'react';

const drawings: Record<string, ReactNode> = {
  branches: <><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
  products: <><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="M3 8v9l9 5 9-5V8M12 13v9M7.5 5.5l9 5" /></>,
  brands: <><rect x="4" y="4" width="16" height="16" rx="5" /><path d="M9 8h4a3 3 0 0 1 0 6H9V8Zm0 6h5a2 2 0 0 1 0 4H9v-4Z" /></>,
  categories: <><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><path d="M17.5 14v7M14 17.5h7" /></>,
  media: <><rect x="3" y="3" width="18" height="18" rx="4" /><circle cx="8" cy="8" r="1.5" /><path d="m3 17 5-5 4 4 4-6 5 6" /></>,
  campaigns: <><path d="m3 11 14-6v14L3 13v-2ZM7 15l1 6h4l-2-5M21 8v8" /></>,
  analytics: <><path d="M4 3v17h17M8 15v-4M13 15V6M18 15v-7" /></>,
  tags: <><path d="M3 4h8l10 10-7 7L3 10V4Z" /><circle cx="7.5" cy="8" r="1" /></>,
  publication: <><path d="M12 16V3m-5 5 5-5 5 5M4 14v6a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-6" /></>,
  imports: <><path d="M14 3H5v18h14V8l-5-5Z" /><path d="M14 3v5h5M8 13l3 3 5-5" /></>,
  history: <><path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2" /></>,
  users: <><circle cx="9" cy="8" r="4" /><path d="M2 21v-3a6 6 0 0 1 12 0v3M17 4a4 4 0 0 1 0 8M18 15a5 5 0 0 1 4 5" /></>,
  system: <><rect x="3" y="3" width="18" height="7" rx="2" /><rect x="3" y="14" width="18" height="7" rx="2" /><path d="M7 6.5h.01M7 17.5h.01M12 6.5h5M12 17.5h5" /></>,
  audit: <><path d="M9 4H5v17h14V4h-4M9 3h6v4H9V3ZM8 12h8M8 16h5" /></>,
};

export function NavIcon({ name }: { name: string }) {
  return <svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{drawings[name] || drawings.products}</svg>;
}

export function NavLink({ path, active, children }: { path: string; active: boolean; children: ReactNode }) {
  return <a href={`#/${path}`} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined} aria-label={typeof children === 'string' ? children : undefined} title={typeof children === 'string' ? children : undefined}>
    <NavIcon name={path} /><span>{children}</span><span className="nav-current" aria-hidden="true">‹</span>
  </a>;
}
