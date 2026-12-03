import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import test from 'node:test';
import { compareSnapshotPrices, createSnapshotClient, formatSnapshotPrice, validateSnapshot } from '../snapshots.mjs';

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
export function fixture() {
  const data = { schema_version: 1, brands: [{ id: id(1), name: 'برند' }], categories: [
    { id: id(2), parent_id: null, name: 'خانه', slug: 'home', level: 1, sort_order: 0, path: ['خانه'], product_count: 1, thumbnail: null },
    { id: id(3), parent_id: id(2), name: 'یخچال', slug: 'fridge', level: 2, sort_order: 0, path: ['خانه', 'یخچال'], product_count: 1, thumbnail: null },
  ], products: [{ id: id(4), sku: '0001', name: 'کالای آزمایشی', brand_id: id(1), brand_name: 'برند', category_id: id(3), category_path: ['خانه', 'یخچال'], availability_status: 'ناموجود', price_rial: '9000000000000000011', price_business_date: '2026-11-03', description: null, specifications: {}, tags: ['ویژه'], images: [] }], campaigns: [] };
  const bytes = JSON.stringify(data), sha = createHash('sha256').update(bytes).digest('hex');
  const pointer = { format_version: 1, version: 'v1-' + 'a'.repeat(64), data_sha256: sha, product_count: 1, activated_at: '2026-11-03T00:00:00Z', revision: 'b'.repeat(64), data_url: '/api/v1/catalog/versions/v1-' + 'a'.repeat(64) + '/data.json' };
  return { data, bytes, pointer };
}
const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const client = fetchImpl => createSnapshotClient({ apiBaseUrl: '/api/v1', origin: 'https://catalog.example.test', fetchImpl, cryptoImpl: webcrypto });

test('schema 4 isolates credit partners from campaigns and preserves exact taxonomy', () => {
  const data = fixture().data; data.schema_version = 4; data.products[0].video = null;
  const taxonomy = JSON.stringify(data.categories);
  data.credit_partners = [{ id: id(15), name: 'همکار اعتبار', description: null, image: null }];
  validateSnapshot(structuredClone(data), 1);
  assert.equal(JSON.stringify(data.categories), taxonomy); assert.deepEqual(data.campaigns, []);
  for (const change of [{ logo_media_id: id(16) }, { name: '' }, { name: 'x'.repeat(161) }, { description: 'x'.repeat(4001) }, { image: 'https://outside.invalid/logo' }]) {
    const copy = structuredClone(data); Object.assign(copy.credit_partners[0], change);
    assert.throws(() => validateSnapshot(copy, 1));
  }
  const duplicate = structuredClone(data); duplicate.credit_partners.push(duplicate.credit_partners[0]);
  assert.throws(() => validateSnapshot(duplicate, 1));
  for (const version of [1, 2, 3]) {
    const old = structuredClone(data); old.schema_version = version;
    assert.throws(() => validateSnapshot(old, 1));
    delete old.credit_partners; if (version === 1) delete old.products[0].video;
    validateSnapshot(old, 1);
  }
  for (const malformed of [null, undefined, [], 4]) assert.throws(() => validateSnapshot(malformed, 0));
});

test('schema 3 campaign referrals contain only distinct public IDs and an exact internal destination', () => {
  const data = fixture().data; data.schema_version = 3; data.products[0].video = null;
  const campaign = { id: id(12), title: 'جشنواره', description: null, cta_text: null, cta_url: `/?festival=${id(12)}#products`, placement: 'festival', starts_at: null, ends_at: null, image: null, product_ids: [id(4)] };
  data.campaigns = [campaign]; validateSnapshot(structuredClone(data), 1);
  for (const change of [{ product_ids: [id(13)] }, { product_ids: [id(4), id(4)] }, { product_ids: ['invalid'] }, { cta_url: 'https://example.invalid/' }, { private_source: 'never' }]) {
    const copy = structuredClone(data); Object.assign(copy.campaigns[0], change); assert.throws(() => validateSnapshot(copy, 1));
  }
  const old = structuredClone(data); old.schema_version = 2;
  assert.throws(() => validateSnapshot(old, 1));
});

test('schema 2 supports only immutable first-party video paths while schema 1 remains valid', () => {
  const source = fixture().data;
  validateSnapshot(structuredClone(source), 1);
  source.schema_version = 2;
  source.products[0].video = { id: id(8), width: 1280, height: 720, duration_ms: 230700, has_audio: true, main: `media/${id(8)}/main.mp4`, poster: `media/${id(8)}/poster.webp`, alt_text: null };
  validateSnapshot(structuredClone(source), 1);
  for (const changed of [{ main: 'https://drive.example.invalid/video.mp4' }, { duration_ms: 300001 }, { has_audio: 'true' }, { private_key: 'never-public' }]) {
    const copy = structuredClone(source); Object.assign(copy.products[0].video, changed);
    assert.throws(() => validateSnapshot(copy, 1));
  }
  const withoutVideo = structuredClone(source); delete withoutVideo.products[0].video;
  assert.throws(() => validateSnapshot(withoutVideo, 1));
});

test('publishes only a checksum-verified complete version with no management credentials', async () => {
  const source = fixture(), calls = [];
  const api = client(async (url, options) => { calls.push({ url, options }); return json(url.endsWith('/current') ? source.pointer : source.data); });
  const result = await api.refresh();
  assert.equal(result.changed, true); assert.equal(result.value.data.products[0].sku, '0001');
  assert.ok(Object.isFrozen(result.value.data.products[0]));
  assert.ok(calls.every(call => call.options.credentials === 'omit' && call.options.redirect === 'error'));
  assert.ok(calls.every(call => new URL(call.url).origin === 'https://catalog.example.test'));
});

test('304 uses last good version and does not download the dataset again', async () => {
  const source = fixture(); let count = 0;
  const api = client(async (url, options) => { count++; if (count > 2) {
    assert.equal(options.headers['If-None-Match'], `"${source.pointer.revision}"`);
    return new Response(null, { status: 304 });
  } return json(url.endsWith('/current') ? source.pointer : source.data); });
  await api.refresh(); const second = await api.refresh();
  assert.equal(count, 3); assert.equal(second.changed, false); assert.equal(second.value, api.current());
});

test('bad checksum or temporary outage never replaces the last known good data', async () => {
  const source = fixture(); let broken = false, outage = false;
  const api = client(async url => {
    if (outage) return new Response(null, { status: 503 });
    if (url.endsWith('/current')) return json(broken ? { ...source.pointer, version: 'v1-' + 'c'.repeat(64), data_url: '/api/v1/catalog/versions/v1-' + 'c'.repeat(64) + '/data.json' } : source.pointer);
    return json(broken ? { ...source.data, products: [] } : source.data);
  });
  await api.refresh(); const good = api.current(); broken = true;
  await assert.rejects(api.refresh()); assert.equal(api.current(), good);
  outage = true; await assert.rejects(api.refresh()); assert.equal(api.current(), good);
});

test('does not trust server-supplied redirects, external paths, secrets or hidden products', async () => {
  const source = fixture(); const calls = [];
  const api = client(async url => { calls.push(url); return json({ ...source.pointer, data_url: 'https://other.example/data.json' }); });
  await assert.rejects(api.refresh()); assert.equal(calls.length, 1); assert.equal(api.current(), null);
  for (const changes of [{ hq_quantity: 10 }, { availability_status: 'عدم نمایش' }, { price_rial: '9223372036854775808' }]) {
    const data = structuredClone(source.data); Object.assign(data.products[0], changes);
    assert.throws(() => validateSnapshot(data, 1));
  }
});

test('category IDs and exact parent paths are authoritative, never inferred from names', () => {
  const { data } = fixture(); data.categories[1].parent_id = null;
  assert.throws(() => validateSnapshot(data, 1));
  const other = fixture().data; other.products[0].category_path = ['دیجیتال'];
  assert.throws(() => validateSnapshot(other, 1));
});

test('explicit rollback pointers are accepted without requiring increasing timestamps or versions', async () => {
  const source = fixture(); let old = false;
  const api = client(async url => json(url.endsWith('/current') ? old ? { ...source.pointer, version: 'v1-' + '0'.repeat(64), data_url: '/api/v1/catalog/versions/v1-' + '0'.repeat(64) + '/data.json', revision: 'c'.repeat(64), activated_at: '2026-11-02T00:00:00Z' } : source.pointer : source.data));
  await api.refresh(); old = true; const restored = await api.refresh();
  assert.equal(restored.changed, true); assert.equal(restored.value.pointer.version, 'v1-' + '0'.repeat(64));
});

test('money formatting and ordering retain BIGINT precision and missing prices remain last', () => {
  assert.equal(formatSnapshotPrice('11'), '۱٫۱');
  assert.equal(formatSnapshotPrice('0'), '');
  assert.equal(compareSnapshotPrices('9000000000000000010', '9000000000000000011'), -1);
  assert.equal(compareSnapshotPrices('9000000000000000010', '9000000000000000011', -1), 1);
  assert.equal(compareSnapshotPrices(null, '100', -1), 1);
});

test('rejects insecure non-local configuration and oversized or non-JSON replies', async () => {
  assert.throws(() => createSnapshotClient({ apiBaseUrl: 'http://example.test/api/v1' }));
  const api = client(async () => new Response('invalid', { headers: { 'Content-Type': 'text/html' } }));
  await assert.rejects(api.refresh());
  const large = client(async () => new Response('{}', { headers: { 'Content-Type': 'application/json', 'Content-Length': '5000' } }));
  await assert.rejects(large.refresh());
});
