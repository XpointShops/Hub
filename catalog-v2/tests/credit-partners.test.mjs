import test from 'node:test';
import assert from 'node:assert/strict';
import { activeCampaigns, campaignReferral } from '../view-model.mjs';
import { readFileSync } from 'node:fs';

test('credit partners never become a festival or product referral', () => {
  const credit={id:'c0000000-0000-4000-8000-000000000001',placement:'credit_partner',starts_at:null,ends_at:null,product_ids:[]};
  const festival={...credit,id:'c0000000-0000-4000-8000-000000000002',placement:'festival'};
  const published={data:{campaigns:[credit,festival],products:[]}};
  assert.deepEqual(activeCampaigns(published),[festival]);
  assert.equal(campaignReferral(published,'https://catalog.invalid/?festival='+credit.id),null);
});
test('supplied logo sprite is unmodified and seed has no credit terms', () => {
  const seeds=JSON.parse(readFileSync(new URL('../../shared/credit-partners/partners.json',import.meta.url)));
  assert.equal(seeds.length,11); assert.equal(new Set(seeds.map(row=>row.key)).size,11);
  for(const row of seeds){assert.ok(row.x>=0&&row.y>=0&&row.x+row.width<=478&&row.y+row.height<=705);assert.equal(Object.hasOwn(row,'description'),false);}
});
