import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildCatalog, compileLegacyUi, refineCatalogMarkup } from '../build.mjs';
import { deriveSnapshotView, activeCampaigns } from '../view-model.mjs';
import { exportLegacyTaxonomy } from '../export-legacy-taxonomy.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const ui = readFileSync(new URL('../../app.js', import.meta.url), 'utf8');
const hooks = readFileSync(new URL('../browser-hooks.txt', import.meta.url), 'utf8');

test('discovery markup moves one real search input before categories and preserves product/media hooks', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  for (const source of [html, html.replace(/\r\n/g, '\n')]) {
    const refined = refineCatalogMarkup(source);
    assert.equal([...refined.matchAll(/id="searchInput"/g)].length, 1);
    assert.ok(refined.indexOf('id="searchInput"') < refined.indexOf('id="categories"'));
    assert.match(refined, /product-open/);
    assert.match(refined, /src="assets\/xpoint-on-dark.svg"/);
    for (const id of ['productTemplate', 'productModal', 'modalMediaTabs', 'modalRelatedProducts', 'recentlyViewedGrid', 'driveBanner', 'festivalStrip']) assert.ok(refined.includes(`id="${id}"`));
  }
  assert.throws(() => refineCatalogMarkup(html.replace('class="search-box"', 'class="renamed-search"')));
});

test('compatibility build preserves original files and excludes every legacy external runtime path', () => {
  const result = buildCatalog(root, { localDev: true });
  for (const [name, sha] of Object.entries(result.originals)) assert.equal(createHash('sha256').update(readFileSync(new URL(`../../${name}`, import.meta.url))).digest('hex'), sha);
  const built = readFileSync(new URL('../dist/app.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(built, /google|jsonp|products\.sample|fallbackDataUrl|XPointCategoryTree/i);
  assert.match(built, /createSnapshotClient/); assert.match(built, /renderRecentlyViewed/); assert.match(built, /renderRelatedProducts/);
  assert.match(built, /compareSnapshotPrices/); assert.match(built, /formatSnapshotPrice/);
  assert.match(built, /mountProductVideo/); assert.match(built, /clearProductVideo\(\); modal.hidden = true/);
  assert.match(readFileSync(new URL('../dist/video-player.mjs', import.meta.url), 'utf8'), /در حال بارگذاری ویدئو/);
});

test('unexpected legacy interface changes fail the build instead of silently patching the wrong code', () => {
  assert.throws(() => compileLegacyUi(ui.replace('function normalizeStock(', 'function renamedStock('), hooks));
  assert.throws(() => compileLegacyUi(ui + '\nfunction normalizeStock() {}', hooks));
});

test('distinct category IDs with repeated labels never collide or infer categories by product name', () => {
  const categories = [
    { id: 'root-1', parent_id: null, name: 'گروه یک', level: 1, sort_order: 0, path: ['گروه یک'], thumbnail: null },
    { id: 'root-2', parent_id: null, name: 'گروه دو', level: 1, sort_order: 0, path: ['گروه دو'], thumbnail: null },
    { id: 'child-1', parent_id: 'root-1', name: 'سایر', level: 2, sort_order: 0, path: ['گروه یک', 'سایر'], thumbnail: null },
    { id: 'child-2', parent_id: 'root-2', name: 'سایر', level: 2, sort_order: 0, path: ['گروه دو', 'سایر'], thumbnail: null },
  ];
  const product = { id: 'p1', sku: '0001', name: 'نام بدون دسته', brand_name: null, category_id: 'child-1', price_rial: null, description: null, specifications: {}, tags: [], images: [], availability_status: 'موجود' };
  const view = deriveSnapshotView({ dataUrl: 'https://example.test/api/v1/catalog/versions/version/data.json', data: { categories, products: [product], campaigns: [] } });
  assert.equal(view.products[0].code, '0001'); assert.equal(view.nodes.get('child-1').matches(view.products[0]), true);
  assert.equal(view.nodes.get('child-2').matches(view.products[0]), false);
  assert.equal(view.products[0].stock, 'موجود'); assert.equal(view.products[0].price, 0);
});

test('campaign windows use snapshot dates and expire without another data fetch', () => {
  const published = { data: { campaigns: [{ id: 'a', starts_at: '2026-11-03T00:00:00Z', ends_at: '2026-11-04T00:00:00Z' }] } };
  assert.equal(activeCampaigns(published, Date.parse('2026-11-03T12:00:00Z')).length, 1);
  assert.equal(activeCampaigns(published, Date.parse('2026-11-04T00:00:00Z')).length, 0);
});

test('offline taxonomy export keeps the site classification and explicit subcategory without network', () => {
  const csv = Buffer.from('نام محصول,برند,کد محصول,قیمت نقد,وضعیت موجودی,گروه اصلی,دسته‌بندی,زیرمجموعه\nیخچال چهار درب,برند,0001,10,موجود,لوازم خانگی,یخچال,چهار درب\n');
  const source = readFileSync(new URL('../../category-tree.js', import.meta.url), 'utf8');
  const exported = exportLegacyTaxonomy(csv, ui, source);
  assert.deepEqual(exported.assignments[0].candidates, [['لوازم خانگی', 'یخچال', 'چهار درب']]);
  assert.equal(exported.assignments[0].sku, '0001');
  assert.equal(exported.source_sha256, createHash('sha256').update(csv).digest('hex'));
});
