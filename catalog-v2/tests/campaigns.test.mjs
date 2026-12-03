import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignReferral, campaignDestination, campaignTimeline, deriveSnapshotView } from '../view-model.mjs';
const start = Date.parse('2026-11-30T00:00:00Z'), end = start + 86400000;
function source() {
  return { dataUrl: 'https://example.test/api/v1/catalog/versions/version/data.json', data: {
    categories: [{ id: 'root', parent_id: null, name: 'خانه', level: 1, path: ['خانه'] }, { id: 'child', parent_id: 'root', name: 'یخچال', level: 2, path: ['خانه', 'یخچال'] }],
    products: [{ id: 'selected', sku: '1', name: 'منتخب', category_id: 'child', specifications: {}, tags: ['دلخواه'], images: [] }, { id: 'other', sku: '2', name: 'سایر', category_id: 'root', specifications: {}, tags: [], images: [] }],
    campaigns: [{ id: 'festival', title: 'جشنواره تابستان', product_ids: ['selected'], starts_at: null, ends_at: null }],
  } };
}
test('referral keeps other products and derives a reversible festival tag, without mutating normal tags', () => {
  const published = source(); const view = deriveSnapshotView(published);
  assert.equal(view.products.length, 2); assert.deepEqual(view.products[0].tags, ['جشنواره تابستان', 'دلخواه']);
  assert.deepEqual(view.products[1].tags, []); assert.deepEqual(published.data.products[0].tags, ['دلخواه']);
  published.data.campaigns[0].ends_at = '2020-01-01T00:00:00Z';
  assert.deepEqual(deriveSnapshotView(published).products[0].tags, ['دلخواه']);
  assert.equal(campaignReferral(published, 'https://example.test/?festival=festival'), null);
});
test('destination is the deepest shared category; mixed or uncategorized selections return the whole catalog', () => {
  const published = source(), campaign = published.data.campaigns[0];
  assert.equal(campaignDestination(published, campaign), 'child');
  campaign.product_ids.push('other'); assert.equal(campaignDestination(published, campaign), 'root');
  published.data.products[1].category_id = null; assert.equal(campaignDestination(published, campaign), 'همه');
  assert.equal(campaignReferral(published, 'https://example.test/?festival=unknown'), null);
});
test('timeline clamps progress, counts to the true end and never invents a percentage without both dates', () => {
  const campaign = { starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString() };
  assert.equal(campaignTimeline(campaign, start + 43200000).progress, 50);
  assert.equal(campaignTimeline(campaign, start - 100).progress, 0);
  assert.equal(campaignTimeline(campaign, end + 100).progress, 100);
  assert.equal(campaignTimeline(campaign, end + 100).remainingMs, 0);
  assert.equal(campaignTimeline({ ends_at: campaign.ends_at }, start).progress, null);
  assert.equal(campaignTimeline({ starts_at: campaign.starts_at }, start).remainingMs, null);
  assert.equal(campaignTimeline({}), null);
});
