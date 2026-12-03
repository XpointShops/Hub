import { isApprovedPublicEndpoint } from './public-endpoint.mjs';
const VERSION = /^v1-[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const VISIT_KEY = 'xpoint.catalog.visit.v2';
const TTL = 30 * 60 * 1000;
const SECTIONS = new Set(['hero', 'categories', 'products', 'recent', 'guide', 'product_detail', 'search', 'festival', 'banner', 'purchase_journey']);
const productActions = new Set(['product_view', 'journey_start', 'purchase_physical', 'purchase_phone', 'customer_service_click']);
const names = new Set([...productActions, 'branch_locator_click', 'theme_change', 'page_view', 'section_view', 'category_select', 'search', 'festival_click', 'section_time']);
const normalized = value => value.normalize('NFKC').toLowerCase().replace(/[۰-۹٠-٩]/g, char =>
  String((char.charCodeAt(0) - (char >= '۰' ? 1776 : 1632)))).replace(/\s+/g, ' ').trim();

export function usageContext(win) {
  const url = new URL(win.location.href);
  let host = 'direct';
  try {
    const referrer = new URL(win.document.referrer);
    if (referrer.origin !== url.origin && /^https?:$/.test(referrer.protocol)) host = referrer.hostname;
  } catch {}
  const slug = key => {
    const value = url.searchParams.get(key);
    return value && /^[\p{L}\p{N}_-]{1,80}$/u.test(value) ? value : null;
  };
  const branch = url.searchParams.get('branch');
  return {
    source_host: host.slice(0, 253),
    device: win.matchMedia('(max-width: 650px)').matches ? 'mobile' : win.matchMedia('(max-width: 1024px)').matches ? 'tablet' : 'desktop',
    utm_source: slug('utm_source'), utm_medium: slug('utm_medium'), utm_campaign: slug('utm_campaign'),
    branch_code: branch && /^[A-Za-z0-9_-]{1,40}$/.test(branch) ? branch : null,
  };
}

export function createUsageCollector(win, apiBaseUrl, { approvedApiOrigin = null } = {}) {
  const endpoint = new URL(apiBaseUrl.replace(/\/+$/, '') + '/analytics/events', win.location.origin);
  const navigator = win.navigator;
  if (!isApprovedPublicEndpoint(endpoint, win.location.origin, approvedApiOrigin) || !win.crypto?.randomUUID ||
      navigator.globalPrivacyControl || [navigator.doNotTrack, win.doNotTrack].some(value => value === '1' || value === 'yes')) {
    return { track() {}, attach() {}, flush() {} };
  }
  const context = usageContext(win);
  let visit;
  try { visit = JSON.parse(win.sessionStorage.getItem(VISIT_KEY)); } catch {}
  let version, timer, sending = false, catalogTerms = '';
  let queue = [];
  function visitId() {
    const now = Date.now();
    if (!UUID.test(visit?.id || '') || !Number.isFinite(visit.until) || visit.until < now || visit.until > now + TTL) {
      visit = { id: win.crypto.randomUUID(), until: now + TTL };
      try { win.sessionStorage.setItem(VISIT_KEY, JSON.stringify(visit)); } catch {}
    }
    return visit.id;
  }
  function schedule() {
    if (version && queue.length && !sending && timer === undefined) timer = win.setTimeout(flush, 800);
  }
  function attach(published) {
    const next = published?.pointer?.version;
    if (!VERSION.test(next || '')) return;
    if (version === next) return;
    if (version) queue = [];
    catalogTerms = (published.data?.products || []).flatMap(item => [item.sku, item.name, item.brand_name, ...(item.category_path || [])])
      .filter(value => typeof value === 'string').map(normalized).join('\n');
    version = next;
    schedule();
  }
  function track(name, { section = 'other', product_id, category_id, campaign_id, query, duration_ms, theme_preference } = {}) {
    if (!names.has(name)) return;
    if (productActions.has(name) && !UUID.test(product_id || '')) return;
    if (name === 'theme_change' && !['system', 'light', 'dark'].includes(theme_preference)) return;
    if (name === 'festival_click' && !UUID.test(campaign_id || '')) return;
    const event = { id: win.crypto.randomUUID(), name, section: SECTIONS.has(section) ? section : 'other' };
    if (UUID.test(product_id || '')) event.product_id = product_id;
    if (UUID.test(category_id || '')) event.category_id = category_id;
    if (UUID.test(campaign_id || '')) event.campaign_id = campaign_id;
    if (name === 'search' && typeof query === 'string') {
      const term = normalized(Array.from(query.trim()).slice(0, 200).join(''));
      if (term.length >= 2 && !/@|https?:|www\.|(?:[0-9][\s-]*){10,}/i.test(term) && catalogTerms.includes(term)) event.query = term;
    }
    if (name === 'section_time') {
      if (!Number.isFinite(duration_ms) || duration_ms < 1000) return;
      event.duration_ms = Math.min(60000, Math.floor(duration_ms));
    }
    if (name === 'theme_change') event.theme_preference = theme_preference;
    if (queue.length < 40) queue.push(event);
    schedule();
  }
  async function flush() {
    if (timer !== undefined) { win.clearTimeout(timer); timer = undefined; }
    if (!version || sending || !queue.length) return;
    sending = true;
    const body = JSON.stringify({ visit_id: visitId(), snapshot_version: version, context, events: queue.splice(0, 20) });
    const abort = new AbortController();
    const timeout = win.setTimeout(() => abort.abort(), 6000);
    try {
      await win.fetch(endpoint.href, { method: 'POST', credentials: 'omit', cache: 'no-store', keepalive: true,
        redirect: 'error', signal: abort.signal, headers: { 'Content-Type': 'application/json' }, body });
    } catch { /* A usage collector outage never affects catalog browsing. */ }
    finally { win.clearTimeout(timeout); sending = false; schedule(); }
  }
  win.addEventListener('pagehide', flush);
  return { track, attach, flush };
}
