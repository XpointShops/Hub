/** Product-specific guidance, not checkout. Callback PII is never stored in browser storage/analytics. */
import { mountPriceCalculator } from './price-calculator.mjs';
import { isApprovedPublicEndpoint } from './public-endpoint.mjs';
export function normalizeContactPhone(value) {
  const text = String(value).replace(/[۰-۹٠-٩]/g, char => String(char.charCodeAt(0) - (char >= '۰' ? 1776 : 1632)))
    .replace(/[\s\-()]/g, '').replace(/^\+98/, '0');
  return /^09[0-9]{9}$/.test(text) ? text : null;
}
export function contactDestination(value) {
  if (!value || !/^0[0-9]{8,11}$/.test(value.phone) || !/^[0-9]{1,6}$/.test(value.extension) || typeof value.callback_available !== 'boolean') throw new Error('شماره امور مشتریان دریافت نشد.');
  return `tel:${value.phone};ext=${value.extension}`;
}

export function mountPurchaseJourney(root, { product, snapshotVersion, apiBaseUrl, approvedApiOrigin = null, onAction, win = window, fetchImpl = globalThis.fetch }) {
  function record(name) { try { onAction?.(name); } catch { /* Reporting never blocks guidance or callback registration. */ } }
  const doc = root.ownerDocument;
  const node = (tag, className, text) => { const item = doc.createElement(tag); if (className) item.className = className; if (text) item.textContent = text; return item; };
  const button = (label, className = '') => { const item = node('button', className, label); item.type = 'button'; return item; };
  const api = new URL(apiBaseUrl.replace(/\/+$/, '') + '/', win.location.origin);
  let disposed = false, pending = false, uncertain = false, config, requestId = win.crypto.randomUUID();
  const requests = new Set();
  root.replaceChildren();
  const start = button('ادامه مسیر', 'journey-continue'); start.setAttribute('aria-expanded', 'false'); start.setAttribute('aria-controls', 'productJourneyFlow');
  const flow = node('div', 'journey-flow'); flow.id = 'productJourneyFlow'; flow.hidden = true;
  const heading = node('h3', '', 'چطور راهنمایی‌تان کنیم؟'); heading.tabIndex = -1;
  const summary = node('p', 'journey-summary', product.name);
  const choices = node('div', 'journey-choices'); choices.setAttribute('role', 'group'); choices.setAttribute('aria-label', 'انتخاب مسیر خرید');
  const physical = button('', 'journey-choice'), phone = button('', 'journey-choice');
  for (const [control, title, subtitle, mark] of [[physical, 'خرید حضوری', 'نشانی و مسیر فروشگاه‌ها', '↗'], [phone, 'تماس تلفنی', 'راهنمایی امور مشتریان', '☎']]) {
    const icon = node('span', 'journey-choice-icon', mark); icon.setAttribute('aria-hidden', 'true');
    control.append(icon, node('strong', '', title), node('small', '', subtitle)); control.setAttribute('aria-pressed', 'false');
  }
  const physicalPanel = node('section', 'journey-detail'); physicalPanel.hidden = true; physicalPanel.setAttribute('aria-label', 'راهنمای مراجعه حضوری');
  const branch = node('a', 'branch-locator-link'); branch.href = '/branches/'; branch.setAttribute('aria-label', 'آدرس و مسیر فروشگاه‌ها');
  const pin = doc.createElementNS('http://www.w3.org/2000/svg', 'svg'); pin.classList.add('locator-pin'); pin.setAttribute('viewBox', '0 0 24 24'); pin.setAttribute('fill', 'none'); pin.setAttribute('stroke', 'currentColor'); pin.setAttribute('stroke-width', '1.7'); pin.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'); pin.append(path);
  const branchCopy = node('span', 'locator-copy'); branchCopy.append(node('strong', '', 'آدرس و مسیر فروشگاه‌ها'), node('small', '', 'نشانی، تماس و مسیریابی'));
  branch.append(pin, branchCopy, node('span', 'locator-arrow', '←'));
  physicalPanel.append(node('p', '', 'برای دیدن نشانی و شماره تماس، فروشگاه موردنظرتان را از بخش شعب انتخاب کنید.'), branch, node('p', 'journey-hint', 'موجودی هر شعبه را پیش از مراجعه تلفنی بررسی کنید.'));
  const phonePanel = node('section', 'journey-detail'); phonePanel.hidden = true; phonePanel.setAttribute('aria-label', 'راهنمای تماس تلفنی');
  const direct = node('div', 'journey-direct');
  const contactError = node('p', 'journey-message'); contactError.setAttribute('role', 'status');
  const retryConfig = button('دریافت دوباره اطلاعات تماس', 'journey-secondary'); retryConfig.hidden = true;
  const form = node('form', 'journey-callback'); form.hidden = true; form.noValidate = true;
  const formTitle = node('h4', '', 'مایلید با شما تماس بگیریم؟');
  const formCopy = node('p', 'journey-hint', 'نام و شماره همراهتان را برای راهنمایی و پیگیری ثبت کنید. این درخواست، رزرو کالا یا ثبت سفارش نیست.');
  const nameLabel = node('label', '', 'نام و نام خانوادگی'), fullName = node('input', 'journey-name');
  fullName.type = 'text'; fullName.autocomplete = 'name'; fullName.maxLength = 120; fullName.required = true; nameLabel.append(fullName);
  const phoneLabel = node('label', '', 'شماره همراه');
  const input = node('input', 'journey-phone'); input.type = 'tel'; input.inputMode = 'tel'; input.autocomplete = 'tel'; input.dir = 'ltr'; input.maxLength = 40; input.required = true; input.placeholder = '09xxxxxxxxx';
  phoneLabel.append(input);
  const consentLabel = node('label', 'journey-consent'), consent = node('input'); consent.type = 'checkbox'; consent.required = true;
  consentLabel.append(consent, node('span', '', 'با ذخیره نام و شماره در دفتر مشتریان X.Point برای پاسخ به این درخواست و پیگیری‌های بعدی موافقم. این رضایت شامل پیامک تبلیغاتی نیست؛ می‌توانم حذف اطلاعاتم را درخواست کنم.'));
  const save = button('ثبت درخواست تماس', 'journey-continue'); save.type = 'submit';
  const result = node('p', 'journey-message'); result.setAttribute('role', 'status');
  result.id = 'journeyContactResult'; input.setAttribute('aria-describedby', result.id);
  fullName.setAttribute('aria-describedby', result.id);
  form.append(formTitle, formCopy, nameLabel, phoneLabel, consentLabel, save, result);
  phonePanel.append(direct, contactError, retryConfig, form);
  const back = button('بازگشت به جزئیات محصول', 'journey-back');
  const calculator = node('div', 'journey-calculator');
  const disposeCalculator = mountPriceCalculator(calculator, { product });
  choices.append(physical, phone); flow.append(heading, summary, choices, calculator, physicalPanel, phonePanel, back); root.append(start, flow);
  function reveal(item) { item.focus({ preventScroll: true }); item.scrollIntoView({ block: 'nearest', behavior: 'auto' }); }
  start.addEventListener('click', () => { record('journey_start'); flow.hidden = false; start.hidden = true; start.setAttribute('aria-expanded', 'true'); reveal(heading); });
  back.addEventListener('click', () => { flow.hidden = true; start.hidden = false; start.setAttribute('aria-expanded', 'false'); reveal(start); });
  physical.addEventListener('click', () => { record('purchase_physical'); physicalPanel.hidden = false; phonePanel.hidden = true; physical.setAttribute('aria-pressed', 'true'); phone.setAttribute('aria-pressed', 'false'); });
  phone.addEventListener('click', () => { record('purchase_phone'); physicalPanel.hidden = true; phonePanel.hidden = false; phone.setAttribute('aria-pressed', 'true'); physical.setAttribute('aria-pressed', 'false'); if (!config) void loadOptions(); });
  branch.addEventListener('click', () => record('branch_locator_click'));
  retryConfig.addEventListener('click', loadOptions);
  async function request(path, body) {
    if (!isApprovedPublicEndpoint(api, win.location.origin, approvedApiOrigin)) throw new Error('مبدأ ثبت درخواست معتبر نیست.');
    const controller = new AbortController(); requests.add(controller); const timer = win.setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetchImpl(new URL(path, api), { method: body ? 'POST' : 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal, headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (!response.ok) { const error = new Error('ثبت درخواست انجام نشد.'); error.status = response.status; throw error; }
      if (response.headers.get('content-type')?.split(';')[0] !== 'application/json') throw new Error('تأیید سرور دریافت نشد.');
      const raw = await response.text(); if (raw.length > 8192) throw new Error('پاسخ سرور معتبر نیست.'); return JSON.parse(raw);
    } finally { win.clearTimeout(timer); requests.delete(controller); }
  }
  async function loadOptions() {
    if (retryConfig.disabled) return;
    retryConfig.disabled = true; retryConfig.hidden = true; contactError.textContent = 'در حال دریافت اطلاعات تماس…';
    try {
      const value = await request('contact-options'); const href = contactDestination(value); if (disposed) return;
      config = value; direct.replaceChildren(node('span', 'journey-kicker', 'امور مشتریان X.Point'));
      const call = node('a', 'journey-call'); call.href = href;
      call.addEventListener('click', () => record('customer_service_click'));
      const number = node('bdi', '', value.phone.replace(/[0-9]/g, char => '۰۱۲۳۴۵۶۷۸۹'[Number(char)]));
      call.append(node('span', '', 'تماس با امور مشتریان'), number); direct.append(call, node('p', 'journey-hint', `پس از اتصال، داخلی ${value.extension.replace(/[0-9]/g, char => '۰۱۲۳۴۵۶۷۸۹'[Number(char)])} را بگیرید.`));
      contactError.textContent = ''; form.hidden = !value.callback_available;
    } catch { if (!disposed) { contactError.textContent = 'اطلاعات تماس دریافت نشد؛ می‌توانید دوباره تلاش کنید یا شماره شعب را ببینید.'; retryConfig.hidden = false; } }
    finally { retryConfig.disabled = false; }
  }
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (pending || disposed) return;
    const normalized = normalizeContactPhone(input.value);
    if (!normalized) { input.setAttribute('aria-invalid', 'true'); result.textContent = 'شماره همراه ۱۱ رقمی با شروع ۰۹ وارد کنید.'; input.focus(); return; }
    input.removeAttribute('aria-invalid');
    const customerName = fullName.value.trim().replace(/\s+/g, ' ');
    if (customerName.length < 2 || customerName.length > 120 || /[\u0000-\u001f]/.test(customerName)) { fullName.setAttribute('aria-invalid', 'true'); result.textContent = 'نام و نام خانوادگی معتبر وارد کنید.'; fullName.focus(); return; }
    fullName.removeAttribute('aria-invalid');
    if (!consent.checked) { result.textContent = 'برای ثبت درخواست، اجازه تماس را تأیید کنید.'; consent.focus(); return; }
    pending = true; save.disabled = true; fullName.disabled = input.disabled = consent.disabled = true; result.textContent = uncertain ? 'در حال بررسی دوباره نتیجه ثبت…' : 'در حال ثبت درخواست…';
    try {
      const receipt = await request('contact-requests', { request_id: requestId, product_id: product.id, snapshot_version: snapshotVersion, phone: normalized, full_name: customerName, save_customer: true, consent: true });
      if (!receipt || receipt.received !== true || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(receipt.reference)) throw new Error('رسید معتبر نیست.');
      if (disposed) return;
      input.value = fullName.value = ''; consent.checked = false; fullName.disabled = input.disabled = consent.disabled = true; save.hidden = true;
      result.textContent = `درخواست تماس درباره «${product.name}» ثبت شد. کد پیگیری: ${receipt.reference.slice(-8)}. امور مشتریان آن را پیگیری می‌کند.`;
      result.classList.add('journey-success'); uncertain = false;
    } catch (error) {
      if (disposed) return;
      const knownFailure = [400, 403, 404, 409, 413, 422, 429].includes(error.status);
      uncertain = !knownFailure; fullName.disabled = input.disabled = consent.disabled = uncertain; save.disabled = false;
      save.textContent = uncertain ? 'بررسی دوباره ثبت درخواست' : 'ثبت درخواست تماس';
      result.textContent = error.status === 429 ? 'تعداد درخواست‌ها به حد مجاز رسیده است؛ بعداً تلاش کنید یا با امور مشتریان تماس بگیرید.' : error.status === 409 ? 'نسخه محصول یا درخواست تغییر کرده است؛ پنجره را ببندید و کاتالوگ را بازخوانی کنید.' : uncertain ? 'تأیید ثبت دریافت نشد. با همین دکمه نتیجه را دوباره بررسی کنید؛ درخواست به‌صورت خودکار تکرار نمی‌شود.' : 'درخواست ثبت نشد؛ اطلاعات را بررسی کنید و دوباره تلاش کنید.';
    } finally { pending = false; }
  });
  const dialog = root.closest('[role="dialog"]');
  function trapFocus(event) {
    if (event.key !== 'Tab' || !dialog) return;
    const controls = [...dialog.querySelectorAll('a[href],button,input,select,textarea,[tabindex="0"]')].filter(item => !item.disabled && item.getClientRects().length && !item.closest('[hidden]'));
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
  dialog?.addEventListener('keydown', trapFocus);
  return () => { disposed = true; disposeCalculator(); requests.forEach(controller => controller.abort()); dialog?.removeEventListener('keydown', trapFocus); root.replaceChildren(); };
}
