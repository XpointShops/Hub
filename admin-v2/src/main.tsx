import { Component, StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError } from '@xpoint/catalog-client';
import type { SessionData } from '@xpoint/catalog-client';
import type { FormEvent, ReactNode } from 'react';
import { client, message } from './api';
import { ImportCenter } from './ImportCenter';
import { History, HistoryDetail } from './History';
import { Audit, Users } from './Users';
import { NewProduct, ProductDetail, Products } from './Products';
import { Brands, Categories } from './TaxonomyManagers';
import { MediaLibrary } from './Media';
import { TagLibrary } from './Tags';
import { Publication, PublicationStatus } from './Publication';
import { confirmDiscard, useGuardedRoute } from './form-safety';
import { Campaigns } from './Campaigns';
import { Analytics } from './Analytics';
import { Operations } from './Operations';
import { can, canReadProducts } from './catalog-model';
import { Busy, Notice } from './ui';
import { NavLink } from './Navigation';
import logo from './xpoint-on-dark.svg';
import './styles.css';
import './workspace.css';
import { ThemeControl } from './ThemeControl';
const Branches = lazy(() => import('./Branches').then(module => ({ default: module.Branches })));
const ContactRequests = lazy(() => import('./ContactRequests').then(module => ({ default: module.ContactRequests })));
const Customers = lazy(() => import('./ContactRequests').then(module => ({ default: module.Customers })));

function validSession(data: SessionData): SessionData {
  if (typeof data.is_owner !== 'boolean' || !Array.isArray(data.permissions) ||
      data.permissions.some(value => typeof value !== 'string')) {
    client.clearLocalSession();
    throw new Error('نسخه پنل و سرور هماهنگ نیست؛ ابتدا Backend همین نسخه را آماده کنید.');
  }
  return data;
}
function App() {
  const [session, setSession] = useState<SessionData | null>(null);
  const [booting, setBooting] = useState(true);
  const [authMessage, setAuthMessage] = useState('');
  const [menuExpanded, setMenuExpanded] = useState(false);
  const [compact, setCompact] = useState(false);
  const route = useGuardedRoute('imports');
  useEffect(() => {
    const controller = new AbortController();
    client.me({ signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setSession(validSession(data));
    }).catch(error => {
      if (!controller.signal.aborted && !(error instanceof ApiError && error.status === 401)) setAuthMessage(message(error));
    }).finally(() => { if (!controller.signal.aborted) setBooting(false); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const expire = () => { client.clearLocalSession(); setSession(null); setAuthMessage('ورود شما پایان یافته است؛ دوباره وارد شوید.'); };
    window.addEventListener('xpoint:expired', expire);
    return () => { window.removeEventListener('xpoint:expired', expire); };
  }, []);
  async function logout() {
    if (!confirmDiscard()) return;
    try { await client.logout(); setAuthMessage(''); }
    catch { setAuthMessage('خروج از سرور تأیید نشد؛ ارتباط را بررسی و برای اطمینان صفحه را بازخوانی کنید.'); }
    finally { setSession(null); }
  }
  useEffect(() => {
    // Keep the current section visible in the horizontal mobile menu, without
    // scrolling the document or moving keyboard focus away from the user's task.
    if (booting || !session) return;
    let activeEffect = true;
    const reveal = () => {
      if (!activeEffect || !window.matchMedia('(max-width: 1023px)').matches) return;
      const active = document.querySelector<HTMLElement>('.sidebar nav a.active');
      const nav = active?.parentElement;
      if (!active || !nav) return;
      const item = active.getBoundingClientRect(), bounds = nav.getBoundingClientRect();
      if (item.left < bounds.left || item.right > bounds.right) {
        nav.scrollBy({ left: item.left - bounds.left - (bounds.width - item.width) / 2, behavior: 'instant' });
      }
    };
    reveal();
    void document.fonts.ready.then(reveal);
    window.addEventListener('resize', reveal);
    return () => { activeEffect = false; window.removeEventListener('resize', reveal); };
  }, [booting, route, session, menuExpanded]);
  if (booting) return <main className="boot"><Busy /></main>;
  if (!session) return <Login notice={authMessage} onLogin={data => { setSession(validSession(data)); setAuthMessage(''); }} />;
  const canImport = session.is_owner || session.permissions.some(value => value.startsWith('imports.'));
  const canAudit = session.is_owner || session.permissions.includes('audit.view');
  const canReport = can(session, 'reports.view');
  const canInquiries = can(session, 'inquiries.manage');
  const readProducts = canReadProducts(session);
  const canBrands = can(session, 'brands.manage'), canCategories = can(session, 'categories.manage'), canCampaigns = can(session, 'campaigns.manage');
  const readMedia = readProducts || canCategories || canCampaigns || can(session, 'media.manage');
  const readBranches = can(session, 'branches.manage') || can(session, 'catalog.publish');
  const currentRoute = route === 'imports' && !canImport ? (readProducts ? 'products' : canCategories ? 'categories' : canBrands ? 'brands' : canCampaigns ? 'campaigns' : readBranches ? 'branches' : readMedia ? 'media' : canReport ? 'analytics' : canInquiries ? 'inquiries' : canAudit ? 'audit' : 'none') : route;
  const sectionNames: Record<string, string> = { customers: 'مشتریان', inquiries: 'درخواست‌های تماس', branches: 'شعب و محل خرید', products: 'کالاها', brands: 'برندها', categories: 'دسته‌بندی‌ها', media: 'رسانه‌ها', campaigns: 'جشنواره‌ها', analytics: 'گزارش کاتالوگ', tags: 'برچسب‌ها', publication: 'انتشار کاتالوگ', imports: 'ورود اطلاعات', history: 'تاریخچه', users: 'مدیران', system: 'وضعیت سیستم', audit: 'گزارش فعالیت' };
  return <div className={`app-shell ${compact ? 'sidebar-compact' : ''}`}><a className="skip-link" href="#main" onClick={event => {
    event.preventDefault(); document.getElementById('main')?.focus();
  }}>رفتن به محتوای اصلی</a>
    <aside className={`sidebar ${menuExpanded ? 'menu-expanded' : ''}`}><div className="brand"><div><img src={logo} alt="X.Point" /><span>کاتالوگ هوشمند</span></div><button type="button" className="desktop-menu-toggle" aria-controls="management-nav" aria-expanded={!compact} aria-label={compact ? 'بازکردن منو' : 'جمع‌کردن منو'} title={compact ? 'بازکردن منو' : 'جمع‌کردن منو'} onClick={() => setCompact(value => !value)}><span aria-hidden="true">{compact ? '‹' : '›'}</span></button><button type="button" className="mobile-menu-toggle" aria-controls="management-nav" aria-expanded={menuExpanded} onClick={() => setMenuExpanded(value => !value)}>{menuExpanded ? 'بستن فهرست' : 'همه بخش‌ها'}<span aria-hidden="true">{menuExpanded ? '−' : '+'}</span></button></div>
      <nav id="management-nav" aria-label="منوی مدیریت" onClick={event => { if ((event.target as HTMLElement).closest('a')) setMenuExpanded(false); }}>
        {(readProducts || canCategories || canBrands || readMedia) && <NavLink path={readProducts ? 'products' : canCategories ? 'categories' : canBrands ? 'brands' : 'media'} active={currentRoute.startsWith('products') || ['categories', 'brands', 'tags', 'media'].includes(currentRoute)}>مدیریت کالاها</NavLink>}
        {(canImport || canAudit) && <NavLink path={canImport ? 'imports' : 'history'} active={currentRoute === 'imports' || currentRoute.startsWith('history')}>مرکز به‌روزرسانی</NavLink>}
        {canCampaigns && <NavLink path="campaigns" active={currentRoute === 'campaigns'}>جشنواره‌ها و بنرها</NavLink>}
        {readBranches && <NavLink path="branches" active={currentRoute === 'branches'}>شعب و محل خرید</NavLink>}
        {can(session, 'catalog.publish') && <NavLink path="publication" active={currentRoute === 'publication'}>تأیید و انتشار</NavLink>}
        {(canReport || canAudit || canInquiries) && <NavLink path={canReport ? 'analytics' : canInquiries ? 'inquiries' : 'audit'} active={['analytics', 'inquiries', 'customers'].includes(currentRoute) || currentRoute.startsWith('audit')}>گزارش‌ها و پیگیری</NavLink>}
        {session.is_owner && <NavLink path="users" active={['users', 'system'].includes(currentRoute)}>مدیریت و دسترسی‌ها</NavLink>}
      </nav><div className="sidebar-note"><span className="sidebar-note-mark" aria-hidden="true">X</span><div><strong>کنترل در اختیار شماست</strong><p>ذخیره اطلاعات، جدا از انتشار در کاتالوگ است.</p></div></div>
    </aside><div className="workspace"><header className="topbar"><div className="workspace-context"><span>پنل مدیریت <span aria-hidden="true">/</span> <strong>{sectionNames[currentRoute.split('/')[0]] || 'کاتالوگ'}</strong></span><span className="env-label">نسخه آزمایشی</span></div>
      <div className="account-menu"><ThemeControl /><a className="catalog-shortcut" href="/" target="_blank" rel="noopener noreferrer">مشاهده کاتالوگ <span aria-hidden="true">↗</span></a><span className="account-avatar" aria-hidden="true">{session.display_name.slice(0, 1)}</span><span>{session.display_name}<small>{session.is_owner ? 'مدیرکل' : 'حساب مدیریت'}</small></span><button className="secondary" onClick={logout}>خروج</button></div></header>
      {currentRoute !== 'branches' && <PublicationStatus allowed={can(session, 'catalog.publish')} />}
      <main id="main" tabIndex={-1}>
        {(currentRoute.startsWith('products') || ['categories', 'brands', 'tags', 'media'].includes(currentRoute)) && <nav className="workspace-tabs" aria-label="کالا و ابزارهای مرتبط">
          {readProducts && <a href="#/products" aria-current={currentRoute.startsWith('products') ? 'page' : undefined}>فهرست کالاها</a>}
          {(canCategories || canBrands || readProducts) && <a href={`#/${canCategories ? 'categories' : canBrands ? 'brands' : 'tags'}`} aria-current={['categories', 'brands', 'tags'].includes(currentRoute) ? 'page' : undefined}>ساختار کاتالوگ</a>}
          {readMedia && <a href="#/media" aria-current={currentRoute === 'media' ? 'page' : undefined}>کتابخانه عکس و ویدئو</a>}
        </nav>}
        {['categories', 'brands', 'tags'].includes(currentRoute) && <nav className="workspace-tabs" aria-label="ساختار کاتالوگ">
          {canCategories && <a href="#/categories" aria-current={currentRoute === 'categories' ? 'page' : undefined}>دسته‌ها و زیرمجموعه‌ها</a>}
          {canBrands && <a href="#/brands" aria-current={currentRoute === 'brands' ? 'page' : undefined}>برندها</a>}
          {readProducts && <a href="#/tags" aria-current={currentRoute === 'tags' ? 'page' : undefined}>برچسب‌های کالاها</a>}
        </nav>}
        {(currentRoute === 'imports' || currentRoute.startsWith('history')) && <nav className="workspace-tabs" aria-label="ورود اطلاعات و سابقه">
          {canImport && <a href="#/imports" aria-current={currentRoute === 'imports' ? 'page' : undefined}>ورود و به‌روزرسانی فایل</a>}
          {(canImport || canAudit) && <a href="#/history" aria-current={currentRoute.startsWith('history') ? 'page' : undefined}>تاریخچه فایل‌ها</a>}
        </nav>}
        {(['analytics', 'inquiries', 'customers'].includes(currentRoute) || currentRoute.startsWith('audit')) && <nav className="workspace-tabs" aria-label="گزارش‌ها">
          {canReport && <a href="#/analytics" aria-current={currentRoute === 'analytics' ? 'page' : undefined}>آمار سایت</a>}
          {canInquiries && <a href="#/inquiries" aria-current={currentRoute === 'inquiries' ? 'page' : undefined}>درخواست‌های تماس</a>}
          {canInquiries && <a href="#/customers" aria-current={currentRoute === 'customers' ? 'page' : undefined}>مشتریان</a>}
          {canAudit && <a href="#/audit" aria-current={currentRoute.startsWith('audit') ? 'page' : undefined}>گزارش فعالیت مدیران</a>}
        </nav>}
        {session.is_owner && ['users', 'system'].includes(currentRoute) && <nav className="workspace-tabs" aria-label="مدیریت پنل">
          <a href="#/users" aria-current={currentRoute === 'users' ? 'page' : undefined}>مدیران و دسترسی‌ها</a><a href="#/system" aria-current={currentRoute === 'system' ? 'page' : undefined}>وضعیت سیستم و پشتیبان</a>
        </nav>}
        {currentRoute === 'users' ? session.is_owner ? <Users /> : <Notice error>این بخش فقط در اختیار مدیرکل است.</Notice>
          : currentRoute === 'system' ? session.is_owner ? <Operations /> : <Notice error>این بخش فقط در اختیار مدیرکل است.</Notice>
          : currentRoute === 'branches' ? readBranches ? <Suspense fallback={<Busy />}><Branches session={session} /></Suspense> : <Notice error>دسترسی مدیریت شعب فعال نیست.</Notice>
          : currentRoute === 'brands' ? canBrands ? <Brands /> : <Notice error>دسترسی مدیریت برندها فعال نیست.</Notice>
          : currentRoute === 'categories' ? canCategories ? <Categories /> : <Notice error>دسترسی مدیریت دسته‌ها فعال نیست.</Notice>
          : currentRoute === 'media' ? readMedia ? <MediaLibrary session={session} /> : <Notice error>دسترسی مشاهده تصاویر فعال نیست.</Notice>
          : currentRoute === 'campaigns' ? canCampaigns ? <Campaigns session={session} /> : <Notice error>دسترسی مدیریت جشنواره‌ها فعال نیست.</Notice>
          : currentRoute === 'analytics' ? canReport ? <Analytics /> : <Notice error>دسترسی آمار سایت فعال نیست.</Notice>
          : currentRoute === 'inquiries' ? canInquiries ? <Suspense fallback={<Busy />}><ContactRequests /></Suspense> : <Notice error>دسترسی پیگیری درخواست‌های تماس فعال نیست.</Notice>
          : currentRoute === 'customers' ? canInquiries ? <Suspense fallback={<Busy />}><Customers /></Suspense> : <Notice error>دسترسی شماره‌های مشتریان فعال نیست.</Notice>
          : currentRoute === 'tags' ? readProducts ? <TagLibrary session={session} /> : <Notice error>دسترسی مشاهده برچسب‌ها فعال نیست.</Notice>
          : currentRoute === 'publication' ? can(session, 'catalog.publish') ? <Publication /> : <Notice error>دسترسی انتشار کاتالوگ فعال نیست.</Notice>
          : currentRoute === 'products/new' ? can(session, 'products.manage') ? <NewProduct /> : <Notice error>دسترسی ساخت کالا فعال نیست.</Notice>
          : currentRoute.startsWith('products/') ? readProducts ? <ProductDetail key={currentRoute} id={currentRoute.slice(9)} session={session} /> : <Notice error>دسترسی مشاهده کالا فعال نیست.</Notice>
          : currentRoute === 'products' ? readProducts ? <Products session={session} /> : <Notice error>دسترسی مشاهده کالا فعال نیست.</Notice>
          : currentRoute === 'audit' || currentRoute.startsWith('audit/') ? canAudit ? <Audit key={currentRoute} actorId={currentRoute.startsWith('audit/') ? currentRoute.slice(6) : ''} /> : <Notice error>دسترسی گزارش برای این حساب فعال نیست.</Notice>
          : currentRoute.startsWith('history/') ? canImport || canAudit ? <HistoryDetail key={currentRoute} id={currentRoute.slice(8)} session={session} /> : <Notice error>دسترسی تاریخچه فعال نیست.</Notice>
          : currentRoute === 'history' ? canImport || canAudit ? <History /> : <Notice error>دسترسی تاریخچه فعال نیست.</Notice>
          : canImport ? <ImportCenter key={session.user_id} session={session} /> : <Notice>برای این حساب هنوز دسترسی عملیاتی تعریف نشده است؛ با مدیرکل هماهنگ کنید.</Notice>}
      </main><footer>مدیریت کاتالوگ X.Point · تغییرات عمومی فقط با انتشار تأییدشده</footer></div>
  </div>;
}
function Login({ notice, onLogin }: { notice: string; onLogin: (data: SessionData) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { onLogin(await client.login(username, password)); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); setPassword(''); }
  }
  return <main className="login-layout"><section className="login-intro"><img src={logo} alt="X.Point" />
    <span className="eyebrow">کاتالوگ هوشمند</span><h1>اطلاعات درست.<br />در اختیار تمام شعب.</h1>
    <p>مدیریت محصولات، قیمت روز و موجودی؛ با پیش‌نمایش تغییرات و امکان برگشت.</p>
    <div className="login-capabilities"><span>کالا و رسانه</span><span>قیمت و موجودی</span><span>گزارش و انتشار</span></div><div className="login-footnote">X.POINT / CATALOG MANAGER <span>پنل مستقل مدیریت</span></div></section>
    <section className="login-panel"><ThemeControl /><span className="eyebrow">خوش آمدید</span><h2>ورود به پنل مدیریت</h2>
      <p className="muted">از نام کاربری و رمز حساب خودتان استفاده کنید.</p>
      <form onSubmit={submit}><fieldset disabled={busy}><label>نام کاربری<input autoComplete="username" dir="ltr" required minLength={3} maxLength={120}
        value={username} onChange={event => setUsername(event.target.value)} /></label>
        <label>رمز عبور<input type={showPassword ? 'text' : 'password'} autoComplete="current-password" dir="ltr" required maxLength={128} value={password} onChange={event => setPassword(event.target.value)} /></label>
        <label className="check password-visibility"><input type="checkbox" checked={showPassword} onChange={event => setShowPassword(event.target.checked)} />نمایش رمز عبور</label>
        <button className="primary login-submit" type="submit">{busy ? 'در حال بررسی ورود…' : 'ورود به پنل'}<span aria-hidden="true">←</span></button></fieldset></form>
      {(error || notice) && <Notice error>{error || notice}</Notice>}
      <p className="login-help">حساب ندارید یا دسترسی شما کافی نیست؟ با مدیرکل هماهنگ کنید.</p></section></main>;
}
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <main className="boot"><Notice error>نمایش پنل با مشکل روبه‌رو شد. صفحه را بازخوانی کنید؛ درخواست نوشتن خودکار تکرار نمی‌شود.</Notice>
    <button className="secondary" onClick={() => window.location.reload()}>بازخوانی صفحه</button></main> : this.props.children; }
}

createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);
