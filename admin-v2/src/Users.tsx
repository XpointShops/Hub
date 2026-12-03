import { useEffect, useMemo, useRef, useState } from 'react';
import { message, request } from './api';
import { Busy, Notice, Pagination, Value, date, useRemote } from './ui';
import { permissionLabels } from './access-labels';
import { checkedAccessProfiles, matchingAccessProfile } from './access-profiles';
import type { AccessProfile } from './access-profiles';
import { auditChanges } from './audit-changes';
import type { FormEvent } from 'react';

export interface UserRecord {
  id: string; username: string; display_name: string; is_active: boolean;
  is_owner: boolean; permissions: string[]; last_login_at: string | null;
  updated_at: string; revision: string;
}
interface UserPage { items: UserRecord[]; total: number; offset: number; limit: number }

export function Users() {
  const [offset, setOffset] = useState(0);
  const remote = useRemote<UserPage>(`/admin/users?offset=${offset}&limit=25`);
  const [selected, setSelected] = useState<UserRecord | null>(null);
  const profileRemote = useRemote<unknown>('/admin/access-profiles');
  const profileState = useMemo(() => {
    if (!profileRemote.data) return { profiles: [] as AccessProfile[], error: '' };
    try { return { profiles: checkedAccessProfiles(profileRemote.data), error: '' }; }
    catch (error) { return { profiles: [] as AccessProfile[], error: message(error) }; }
  }, [profileRemote.data]);
  const profiles = profileState.profiles;
  return <><header className="page-heading"><span className="eyebrow">ویژه مدیرکل</span><h1>مدیران و دسترسی‌ها</h1>
    <p>تأمین کالا اطلاعات را به‌روزرسانی می‌کند؛ مدیر بازاریابی بررسی و منتشر می‌کند. تعریف حساب و تعیین دسترسی فقط با مدیرکل است.</p></header>
    {(profileRemote.error || profileState.error) && <Notice error>{profileRemote.error || profileState.error} دسترسی‌های فعلی و تنظیم دستی حساب‌ها در دسترس‌اند.</Notice>}
    <div className="editor-layout"><section className="panel"><div className="section-heading"><h2>حساب‌ها</h2><div className="actions"><button className="secondary" onClick={remote.reload}>بازخوانی حساب‌ها</button><button className="secondary" onClick={() => setSelected(null)}>حساب جدید</button></div></div>
      {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}
      <div className="account-list">{remote.data?.items.map(user => <div key={user.id} className="account-row"><button className={`account ${selected?.id === user.id ? 'selected' : ''}`}
        key={user.id} onClick={() => setSelected(user)}><span><strong>{user.display_name}</strong><bdi className="code">{user.username}</bdi></span>
        <span>{user.is_owner ? 'مدیرکل' : profiles.find(item => item.id === matchingAccessProfile(user.permissions, profiles))?.label ?? 'دسترسی سفارشی'}{!user.is_active && ' · غیرفعال'}<small>آخرین ورود: {date(user.last_login_at)}</small></span></button><a href={`#/audit/${user.id}`} aria-label={`گزارش فعالیت ${user.display_name}`}>گزارش فعالیت این مدیر</a></div>)}</div>
      {remote.data && <Pagination offset={offset} limit={25} total={remote.data.total} onChange={setOffset} />}
    </section><UserEditor user={selected} profiles={profiles} onSaved={user => { setSelected(user); remote.reload(); }} /></div>
  </>;
}
function UserEditor({ user, profiles, onSaved }: { user: UserRecord | null; profiles: AccessProfile[]; onSaved: (user: UserRecord) => void }) {
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [grants, setGrants] = useState<string[]>([]);
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const savedAccount = useRef<string | null>(null);
  const [resetConfirmed, setResetConfirmed] = useState(false);
  useEffect(() => {
    setUsername(user?.username ?? ''); setName(user?.display_name ?? '');
    setGrants(user?.permissions ?? ['imports.prices', 'imports.inventory']);
    setActive(user?.is_active ?? true); setPassword(''); setRepeat('');
    setError(''); if (savedAccount.current !== user?.id) setSuccess(''); setResetConfirmed(false);
  }, [user?.id, user?.revision]);
  function validPassword() {
    if (password.length < 12 || password.length > 128 || password !== repeat) throw new Error('رمز ۱۲ تا ۱۲۸ نویسه و تکرار یکسان آن لازم است.');
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setSuccess('');
    try {
      if (!user) validPassword();
      const result = await request<UserRecord>(user ? `/admin/users/${user.id}` : '/admin/users', {
        method: user ? 'PATCH' : 'POST', json: user ? {
          expected_revision: user.revision, display_name: name,
          ...(!user.is_owner ? { is_active: active, permissions: grants } : {}),
        } : { username, display_name: name, password, permissions: grants },
      });
      savedAccount.current = result.id; onSaved(result); setSuccess('حساب ذخیره شد. تغییر دسترسی، ورودهای قبلی این حساب را باطل می‌کند.');
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); setPassword(''); setRepeat(''); }
  }
  async function resetPassword() {
    if (!user || !resetConfirmed) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      validPassword();
      const result = await request<UserRecord>(`/admin/users/${user.id}/password`, { method: 'POST', json: {
        expected_revision: user.revision, password, confirmed: true,
      } });
      savedAccount.current = result.id; onSaved(result); setSuccess('رمز تغییر کرد و تمام ورودهای قبلی این حساب باطل شدند.');
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); setPassword(''); setRepeat(''); setResetConfirmed(false); }
  }
  return <section className="panel"><h2>{user ? `ویرایش ${user.display_name}` : 'تعریف مدیر جدید'}</h2>
    <form onSubmit={save}><fieldset disabled={busy}>
      {!user?.is_owner && <>
        <fieldset className="access-profile-picker"><legend>مسئولیت این حساب</legend>
          <p className="muted">انتخاب الگو فقط پیشنهاد دسترسی‌هاست؛ تا ذخیره نکنید حساب تغییر نمی‌کند.</p>
          <div className="access-profile-options">{profiles.map(profile => <label key={profile.id} className="access-profile-option">
            <input type="radio" name="access-profile" checked={matchingAccessProfile(grants, profiles) === profile.id} onChange={() => setGrants([...profile.permissions])} />
            <span><strong>{profile.label}</strong><small>{profile.description}</small></span>
          </label>)}<label className="access-profile-option"><input type="radio" name="access-profile" checked={matchingAccessProfile(grants, profiles) === 'custom'} onChange={() => setGrants(['imports.prices', 'imports.inventory'])} />
            <span><strong>دسترسی سفارشی</strong><small>شروع با قیمت و موجودی؛ مدیرکل جزئیات را پایین همین فرم تعیین می‌کند.</small></span></label></div>
        </fieldset>
      </>}
      <label>نام نمایشی<input required value={name} maxLength={200} onChange={event => setName(event.target.value)} /></label>
      <label>نام کاربری<input dir="ltr" autoComplete="off" required readOnly={Boolean(user)} minLength={3} maxLength={120}
        pattern={'[a-zA-Z0-9][a-zA-Z0-9_.\\-]*'} value={username} onChange={event => setUsername(event.target.value)} /></label>
      {!user && <PasswordFields password={password} repeat={repeat} setPassword={setPassword} setRepeat={setRepeat} />}
      {user?.is_owner ? <Notice>مدیرکل همه دسترسی‌ها را دارد و از این بخش غیرفعال نمی‌شود.</Notice> : <>
        <h3>اجازه انجام چه کارهایی را داشته باشد؟</h3><div className="grants">{Object.entries(permissionLabels).map(([key, label]) => <label className="check" key={key}>
          <input type="checkbox" checked={grants.includes(key)} onChange={event => setGrants(event.target.checked ? [...grants, key] : grants.filter(value => value !== key))} />{label}</label>)}</div>
        {user && <label className="check"><input type="checkbox" checked={active} onChange={event => setActive(event.target.checked)} />حساب فعال باشد</label>}</>}
      <button className="primary" type="submit">{user ? 'ذخیره دسترسی و مشخصات' : 'ساخت حساب مدیر'}</button></fieldset></form>
    {user && <details className="password-reset"><summary>تغییر رمز این حساب</summary><fieldset disabled={busy}>
      <PasswordFields password={password} repeat={repeat} setPassword={setPassword} setRepeat={setRepeat} />
      <label className="check"><input type="checkbox" checked={resetConfirmed} onChange={event => setResetConfirmed(event.target.checked)} />تغییر رمز و خروج از تمام دستگاه‌ها را تأیید می‌کنم.</label>
      <button className="danger" disabled={!resetConfirmed} onClick={resetPassword}>تغییر رمز و باطل‌کردن ورودهای قبلی</button></fieldset></details>}
    {busy && <Busy />}{error && <Notice error>{error}</Notice>}{success && <Notice>{success}</Notice>}
  </section>;
}
function PasswordFields({ password, repeat, setPassword, setRepeat }: {
  password: string; repeat: string; setPassword: (value: string) => void; setRepeat: (value: string) => void;
}) {
  return <><label>رمز جدید<input type="password" dir="ltr" autoComplete="new-password" value={password} minLength={12} maxLength={128}
    onChange={event => setPassword(event.target.value)} /></label><label>تکرار رمز جدید<input type="password" dir="ltr" autoComplete="new-password" value={repeat} maxLength={128}
    onChange={event => setRepeat(event.target.value)} /></label></>;
}

interface AuditEntry {
  id: string; actor_name: string | null; action: string; entity_type: string;
  entity_id: string | null; created_at: string; before_data: unknown; after_data: unknown;
}
const actions: Record<string, string> = {
  'customers.exported': 'دریافت Excel نام و شماره مشتریان',
  'customer.erased': 'پاک‌کردن اطلاعات مشتری و تماس‌های مرتبط',
  'contact.updated': 'ثبت نتیجه پیگیری تماس مشتری',
  'contact.erased': 'پاک‌کردن اطلاعات درخواست تماس',
  'branches.saved': 'ذخیرهٔ پیش‌نویس شعب',
  'branches.published': 'تأیید و انتشار فهرست شعب',
  'snapshot.prepared': 'آماده‌سازی نسخه برای بررسی بازاریابی',
  'snapshot.activation_requested': 'تأیید نسخه و درخواست انتشار',
  'snapshot.published': 'انتشار نسخه تأییدشده',
  'snapshot.rollback_requested': 'درخواست بازگشت نسخه عمومی',
  'snapshot.rolled_back': 'بازگشت به نسخه عمومی قبلی',
  'snapshot.reconciled': 'تطبیق وضعیت انتشار',
  'auth.login': 'ورود به پنل', 'auth.logout': 'خروج از پنل', 'imports.preview': 'ساخت پیش‌نمایش فایل',
  'imports.applied': 'اعمال فایل', 'imports.rolled_back': 'برگشت فایل',
  'imports.product_applied': 'تغییر کالا از فایل', 'imports.product_rolled_back': 'برگشت تغییر کالا',
  'users.created': 'ساخت حساب مدیر', 'users.updated': 'تغییر حساب یا دسترسی',
  'users.password_reset': 'تغییر رمز مدیر', 'users.bootstrap_admin': 'تعریف اولیه حساب',
  'products.created': 'ساخت پیش‌نویس کالا', 'products.updated': 'ویرایش مشخصات کالا',
  'products.archived': 'آرشیو کالا', 'products.restored': 'بازیابی به پیش‌نویس مخفی',
  'prices.updated': 'ثبت دستی قیمت روز', 'inventory.updated': 'تغییر موجودی مستقل ستاد',
  'brands.created': 'ساخت برند', 'brands.updated': 'ویرایش برند',
  'categories.created': 'ساخت دسته', 'categories.updated': 'ویرایش یا جابه‌جایی دسته',
};
export function Audit({ actorId = '' }: { actorId?: string }) {
  const [offset, setOffset] = useState(0);
  const remote = useRemote<{ items: AuditEntry[]; total: number }>(`/admin/audit?offset=${offset}&limit=25${actorId ? `&actor_id=${encodeURIComponent(actorId)}` : ''}`);
  return <><header className="page-heading"><span className="eyebrow">ردپای تغییرات</span><h1>گزارش فعالیت مدیران</h1><p>چه کسی، چه زمانی، چه تغییری ایجاد کرده است.</p></header>
    <section className="panel"><div className="section-heading"><h2>{actorId ? 'فعالیت‌های مدیر انتخاب‌شده' : 'آخرین فعالیت‌ها'}</h2><div className="actions">{actorId && <a href="#/audit">همه مدیران</a>}<button className="secondary" onClick={remote.reload}>بازخوانی</button></div></div>
      {remote.loading && <Busy />}{remote.error && <Notice error>{remote.error}</Notice>}
      {remote.data && !remote.data.items.length && <Notice>هنوز فعالیتی ثبت نشده است.</Notice>}
      {remote.data && <><div className="table-scroll"><table><thead><tr><th>زمان</th><th>مسئول</th><th>عملیات</th><th>جزئیات</th></tr></thead>
        <tbody>{remote.data.items.map(item => <tr key={item.id}><td>{date(item.created_at)}</td><td>{item.actor_name ?? 'حساب پیشین'}</td><td>{actions[item.action] ?? item.action}</td>
          <td><details><summary>قبل و بعد تغییر</summary><dl className="audit-changes">{auditChanges(item.before_data, item.after_data).map(change =>
            <div key={change.label}><dt>{change.label}</dt><dd><span>قبل: <Value value={change.before} /></span><span>بعد: <Value value={change.after} /></span></dd></div>)}</dl>
            {!auditChanges(item.before_data, item.after_data).length && <p className="muted">زمان، مسئول و نوع این فعالیت ثبت شده است؛ تغییر فیلد جداگانه‌ای ندارد.</p>}
            {item.entity_type === 'import_batch' && item.entity_id && <a href={`#/history/${item.entity_id}`}>مشاهده فایل و تمام تغییرات</a>}
          </details></td></tr>)}</tbody></table></div>
        <Pagination offset={offset} limit={25} total={remote.data.total} onChange={setOffset} /></>}
    </section></>;
}
