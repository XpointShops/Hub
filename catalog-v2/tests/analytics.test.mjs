import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createUsageCollector } from '../analytics.mjs';

const version = 'v1-' + 'a'.repeat(64);
function browser({ privacy = false, failure = false } = {}) {
  const requests = [], storage = new Map(), handlers = new Map();
  return { requests, storage, handlers, win: {
    navigator: { globalPrivacyControl: privacy },
    document: { referrer: 'https://www.example.test/secret?token=private' },
    location: new URL('https://catalog.example.test/?utm_source=internal&branch=BR-01&name=private'),
    crypto: { randomUUID },
    sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    matchMedia: () => ({ matches: false }),
    setTimeout, clearTimeout,
    addEventListener: (event, fn) => handlers.set(event, fn),
    async fetch(url, options) { requests.push({ url, ...options }); if (failure) throw new Error('offline'); },
  }};
}
test('only same-origin first-party events tied to the verified Snapshot are sent', async () => {
  const { win, requests } = browser();
  const usage = createUsageCollector(win, '/api/v1');
  usage.track('page_view', { phone: 'sensitive' });
  await usage.flush();
  assert.equal(requests.length, 0);
  usage.attach({ pointer: { version }, data: { products: [{ sku: '123', name: 'یخچال کوچک' }] } });
  usage.track('search', { query: 'یخچال' });
  usage.track('search', { query: 'person@example.test' });
  usage.track('product_view', { product_id: randomUUID(), name: 'sensitive' });
  await usage.flush();
  assert.equal(requests.length, 1);
  const { url, credentials, keepalive, body } = requests[0];
  assert.equal(url, 'https://catalog.example.test/api/v1/analytics/events');
  assert.equal(credentials, 'omit'); assert.equal(keepalive, true);
  assert.doesNotMatch(body, /secret|private|sensitive|person@/);
  const batch = JSON.parse(body);
  assert.equal(batch.snapshot_version, version);
  assert.equal(batch.context.source_host, 'www.example.test');
  assert.equal(batch.context.branch_code, 'BR-01');
  assert.equal(batch.events[1].query, 'یخچال');
  assert.equal(batch.events[2].query, undefined);
});
test('privacy signal or external endpoint disables telemetry; failure is swallowed', async () => {
  for (const [privacy, path] of [[true, '/api/v1'], [false, 'https://external.test/api']]) {
    const { win, requests, storage } = browser({ privacy });
    const usage = createUsageCollector(win, path);
    usage.attach({ pointer: { version } }); usage.track('page_view'); await usage.flush();
    assert.equal(requests.length, 0); assert.equal(storage.size, 0);
  }
  const { win, requests } = browser({ failure: true });
  const usage = createUsageCollector(win, '/api/v1');
  usage.attach({ pointer: { version } }); usage.track('page_view'); await usage.flush(); await usage.flush();
  assert.equal(requests.length, 1);
});
test('product actions and manual theme choices are bounded and cannot smuggle contact details', async () => {
  const { win, requests } = browser();
  const usage = createUsageCollector(win, '/api/v1'), product_id = randomUUID();
  usage.attach({ pointer: { version }, data: { products: [] } });
  for (const name of ['journey_start', 'purchase_physical', 'purchase_phone', 'branch_locator_click', 'customer_service_click']) usage.track(name, { product_id, section: 'purchase_journey', phone: '09999999999', note: 'private customer note' });
  usage.track('journey_start'); usage.track('theme_change', { theme_preference: 'email@example.invalid' }); usage.track('callback_received', { product_id });
  usage.track('theme_change', { theme_preference: 'dark', phone: '09999999999' });
  await usage.flush();
  const body = JSON.parse(requests[0].body); assert.equal(body.events.length, 6);
  assert.equal(body.events.at(-1).theme_preference, 'dark'); assert.equal(body.events[0].product_id, product_id);
  assert.doesNotMatch(requests[0].body, /09999999999|private customer|email@/);
});
test('explicit split-host API preserves anonymous reporting without third-party credentials', async () => {
  const { win, requests } = browser();
  const usage = createUsageCollector(win, 'https://api.example.test/api/v1', { approvedApiOrigin: 'https://api.example.test' });
  usage.attach({ pointer: { version } }); usage.track('page_view'); await usage.flush();
  assert.equal(requests.length, 1); assert.equal(requests[0].credentials, 'omit');
  assert.equal(requests[0].url, 'https://api.example.test/api/v1/analytics/events');
});
