/** Public snapshot protocol. No DOM, storage, management cookies or Google dependency. */
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const VERSION = /^v1-[a-f0-9]{64}$/;
const MAX_DATA = 32 * 1024 * 1024;
const MAX_MONEY = 9223372036854775807n;

export class SnapshotError extends Error {
  constructor(message, code = 'INVALID_SNAPSHOT') { super(message); this.name = 'SnapshotError'; this.code = code; }
}
function check(condition, message = 'داده نسخه کاتالوگ معتبر نیست.') { if (!condition) throw new SnapshotError(message); }
function object(value, keys) {
  check(value !== null && typeof value === 'object' && !Array.isArray(value));
  check(Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
  return value;
}
function text(value, max, nullable = false) { check(nullable && value === null || typeof value === 'string' && value.length <= max); }
function id(value, nullable = false) { check(nullable && value === null || typeof value === 'string' && UUID.test(value)); }
function integer(value, max) { check(Number.isSafeInteger(value) && value >= 0 && value <= max); }
function uniqueRows(rows, max, validate) {
  check(Array.isArray(rows) && rows.length <= max);
  const ids = new Set();
  for (const row of rows) { validate(row); check(!ids.has(row.id)); ids.add(row.id); }
}
function timestamp(value) { check(typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value))); }
function image(value) {
  object(value, ['id', 'width', 'height', 'main', 'thumbnail', 'role', 'alt_text']); id(value.id);
  integer(value.width, 2400); integer(value.height, 2400); check(value.width > 0 && value.height > 0);
  check(value.main === `media/${value.id}/main.webp` && value.thumbnail === `media/${value.id}/thumb.webp`);
  check(['primary', 'gallery'].includes(value.role)); text(value.alt_text, 500, true);
}
function video(value) {
  object(value, ['id', 'width', 'height', 'duration_ms', 'has_audio', 'main', 'poster', 'alt_text']); id(value.id);
  integer(value.width, 1280); integer(value.height, 1280); check(value.width > 0 && value.height > 0 && value.width % 2 === 0 && value.height % 2 === 0 && Math.min(value.width, value.height) <= 720);
  integer(value.duration_ms, 300000); check(value.duration_ms > 0 && typeof value.has_audio === 'boolean');
  check(value.main === `media/${value.id}/main.mp4` && value.poster === `media/${value.id}/poster.webp`); text(value.alt_text, 500, true);
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
}

export function validateSnapshot(data, productCount) {
  check(data !== null && typeof data === 'object' && !Array.isArray(data));
  check([1, 2, 3, 4].includes(data.schema_version));
  object(data, ['schema_version', 'products', 'brands', 'categories', 'campaigns', ...(data.schema_version === 4 ? ['credit_partners'] : [])]);
  uniqueRows(data.brands, 10000, row => { object(row, ['id', 'name']); id(row.id); text(row.name, 160); check(row.name.trim()); });
  const brands = new Map(data.brands.map(row => [row.id, row.name]));
  uniqueRows(data.categories, 5000, row => {
    object(row, ['id', 'parent_id', 'name', 'slug', 'level', 'sort_order', 'path', 'product_count', 'thumbnail']);
    id(row.id); id(row.parent_id, true); text(row.name, 160); check(row.name.trim());
    check(typeof row.slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.slug));
    integer(row.level, 3); check(row.level > 0); integer(row.sort_order, 2147483647); integer(row.product_count, 20000);
    check(Array.isArray(row.path) && row.path.length === row.level); row.path.forEach(part => text(part, 160));
    if (row.thumbnail !== null) image(row.thumbnail);
  });
  const categories = new Map(data.categories.map(row => [row.id, row]));
  const counts = new Map();
  for (const row of data.categories) {
    const chain = [], seen = new Set(); let cursor = row;
    while (cursor) {
      check(!seen.has(cursor.id) && chain.length < 3); seen.add(cursor.id); chain.unshift(cursor);
      check(cursor.parent_id === null || categories.has(cursor.parent_id)); cursor = categories.get(cursor.parent_id);
    }
    check(chain.length === row.level && chain.every((part, index) => part.level === index + 1 && part.name === row.path[index]));
  }
  const skus = new Set();
  uniqueRows(data.products, 20000, row => {
    const keys = ['id', 'sku', 'name', 'brand_id', 'brand_name', 'category_id', 'category_path', 'availability_status', 'price_rial', 'price_business_date', 'description', 'specifications', 'tags', 'images'];
    object(row, data.schema_version >= 2 ? [...keys, 'video'] : keys);
    id(row.id); text(row.sku, 80); check(row.sku.trim() && !skus.has(row.sku)); skus.add(row.sku);
    text(row.name, 500); check(row.name.trim()); id(row.brand_id, true); text(row.brand_name, 160, true);
    check(row.brand_id === null ? row.brand_name === null : brands.get(row.brand_id) === row.brand_name);
    id(row.category_id, true); const category = categories.get(row.category_id);
    check(row.category_id === null || category);
    check(Array.isArray(row.category_path) && JSON.stringify(row.category_path) === JSON.stringify(category?.path ?? []));
    if (category) { let cursor = category; while (cursor) { counts.set(cursor.id, (counts.get(cursor.id) ?? 0) + 1); cursor = categories.get(cursor.parent_id); } }
    check(['موجود', 'ناموجود'].includes(row.availability_status));
    check(row.price_rial === null || typeof row.price_rial === 'string' && /^(0|[1-9]\d{0,18})$/.test(row.price_rial) && BigInt(row.price_rial) <= MAX_MONEY);
    check(row.price_business_date === null || typeof row.price_business_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.price_business_date));
    text(row.description, 20000, true);
    check(row.specifications !== null && typeof row.specifications === 'object' && !Array.isArray(row.specifications));
    check(Array.isArray(row.tags) && row.tags.length <= 32 && new Set(row.tags).size === row.tags.length); row.tags.forEach(tag => text(tag, 120));
    uniqueRows(row.images, 32, image); check(row.images.filter(item => item.role === 'primary').length <= 1);
    if (data.schema_version >= 2 && row.video !== null) video(row.video);
  });
  check(data.products.length === productCount);
  for (const category of data.categories) check(category.product_count === (counts.get(category.id) ?? 0));
  const publicIds = new Set(data.products.map(row => row.id));
  uniqueRows(data.campaigns, 5000, row => {
    const keys = ['id', 'title', 'description', 'cta_text', 'cta_url', 'placement', 'starts_at', 'ends_at', 'image'];
    object(row, data.schema_version >= 3 ? [...keys, 'product_ids'] : keys);
    if (data.schema_version >= 3) {
      check(Array.isArray(row.product_ids) && row.product_ids.length <= 2000 && new Set(row.product_ids).size === row.product_ids.length);
      row.product_ids.forEach(value => { id(value); check(publicIds.has(value)); });
      if (row.product_ids.length) check(row.cta_url === `/?festival=${row.id}#products`);
    }
    id(row.id); text(row.title, 255); text(row.description, 20000, true); text(row.cta_text, 160, true); text(row.placement, 80);
    if (row.cta_url !== null) {
      text(row.cta_url, 2048); check(!/[\x00-\x1f\\]/.test(row.cta_url));
      const internal = row.cta_url.startsWith('/') && !row.cta_url.startsWith('//');
      if (!internal) { const url = new URL(row.cta_url); check(url.protocol === 'https:' && !url.username && !url.password); }
    }
    if (row.starts_at !== null) timestamp(row.starts_at); if (row.ends_at !== null) timestamp(row.ends_at);
    check(!row.starts_at || !row.ends_at || Date.parse(row.ends_at) > Date.parse(row.starts_at));
    if (row.image !== null) image(row.image);
  });
  if (data.schema_version === 4) uniqueRows(data.credit_partners, 48, row => {
    object(row, ['id', 'name', 'description', 'image']); id(row.id); text(row.name, 160); check(row.name.trim()); text(row.description, 4000, true);
    if (row.image !== null) image(row.image);
  });
  return freeze(data);
}

function validatePointer(value, root) {
  object(value, ['format_version', 'version', 'data_sha256', 'product_count', 'activated_at', 'revision', 'data_url']);
  check(value.format_version === 1 && VERSION.test(value.version) && HASH.test(value.data_sha256) && HASH.test(value.revision));
  integer(value.product_count, 20000); timestamp(value.activated_at);
  check(value.data_url === `${root.pathname}catalog/versions/${value.version}/data.json`);
  return freeze(value);
}

async function readJson(response, maximum) {
  check(response.headers.get('content-type')?.split(';')[0].trim() === 'application/json');
  const length = response.headers.get('content-length');
  check(length === null || /^\d+$/.test(length) && Number(length) <= maximum, 'حجم نسخه کاتالوگ بیش از حد مجاز است.');
  const chunks = []; let total = 0;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    try {
      while (true) { const next = await reader.read(); if (next.done) break; total += next.value.byteLength;
        check(total <= maximum, 'حجم نسخه کاتالوگ بیش از حد مجاز است.'); chunks.push(next.value); }
    } catch (error) { await reader.cancel().catch(() => {}); throw error; }
    finally { reader.releaseLock(); }
  } else { const bytes = new Uint8Array(await response.arrayBuffer()); check(bytes.byteLength <= maximum); chunks.push(bytes); total = bytes.byteLength; }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { bytes, json: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
}

export function createSnapshotClient({ apiBaseUrl = '/api/v1', origin, fetchImpl = globalThis.fetch, cryptoImpl = globalThis.crypto, timeoutMs = 20000, allowInsecureLocalhost = false } = {}) {
  const root = new URL(apiBaseUrl, origin), local = ['localhost', '127.0.0.1', '[::1]'].includes(root.hostname);
  check(root.protocol === 'https:' || allowInsecureLocalhost && local && root.protocol === 'http:');
  check(!root.username && !root.password && !root.search && !root.hash);
  check(typeof fetchImpl === 'function' && cryptoImpl?.subtle && Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 120000);
  root.pathname = root.pathname.replace(/\/+$/, '') + '/';
  let current = null, etag = null, inFlight = null;
  async function refresh({ signal } = {}) {
    if (inFlight) return inFlight;
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason); signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    inFlight = (async () => {
      const options = { method: 'GET', credentials: 'omit', redirect: 'error', signal: controller.signal };
      const response = await fetchImpl(new URL('catalog/current', root).href, { ...options, cache: 'no-cache', headers: etag ? { 'If-None-Match': etag } : {} });
      if (response.status === 304) { check(current !== null); return { changed: false, value: current }; }
      if (!response.ok) throw new SnapshotError('دریافت نسخه منتشرشده کاتالوگ انجام نشد.', 'UNAVAILABLE');
      const pointer = validatePointer((await readJson(response, 4096)).json, root);
      if (current?.pointer.version === pointer.version && current.pointer.data_sha256 === pointer.data_sha256) {
        current = Object.freeze({ ...current, pointer }); etag = `"${pointer.revision}"`; return { changed: false, value: current };
      }
      const dataUrl = new URL(pointer.data_url, root);
      check(dataUrl.origin === root.origin && dataUrl.pathname.startsWith(root.pathname));
      const dataResponse = await fetchImpl(dataUrl.href, { ...options, cache: 'default' });
      if (!dataResponse.ok) throw new SnapshotError('دریافت فایل نسخه کاتالوگ انجام نشد.', 'UNAVAILABLE');
      const { bytes, json } = await readJson(dataResponse, MAX_DATA);
      const sha = [...new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
      check(sha === pointer.data_sha256, 'صحت فایل نسخه کاتالوگ تأیید نشد؛ نسخه قبلی حفظ شد.');
      const data = validateSnapshot(json, pointer.product_count);
      check(!controller.signal.aborted, 'دریافت نسخه لغو شد.');
      current = Object.freeze({ pointer, data, dataUrl: dataUrl.href }); etag = `"${pointer.revision}"`;
      return { changed: true, value: current };
    })().finally(() => { clearTimeout(timeout); signal?.removeEventListener('abort', abort); inFlight = null; });
    return inFlight;
  }
  return Object.freeze({ refresh, current: () => current });
}

export function formatSnapshotPrice(rial) {
  if (rial === null || rial === '0') return '';
  const amount = BigInt(rial), whole = amount / 10n, fraction = amount % 10n;
  return new Intl.NumberFormat('fa-IR').format(whole) + (fraction ? `٫${'۰۱۲۳۴۵۶۷۸۹'[Number(fraction)]}` : '');
}

export function compareSnapshotPrices(left, right, direction = 1) {
  const missing = value => value === null || value === '0';
  if (missing(left) || missing(right)) return missing(left) === missing(right) ? 0 : missing(left) ? 1 : -1;
  return BigInt(left) === BigInt(right) ? 0 : (BigInt(left) < BigInt(right) ? -1 : 1) * direction;
}
