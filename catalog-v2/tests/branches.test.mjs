import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildCatalog } from '../build.mjs';
import { branchFiles } from '../../branches-v2/build.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
test('locator is same-origin and shares catalog/admin navigation without old login or stale seed', () => {
  buildCatalog(root);
  const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
  assert.match(html, /href="\/branches\/"/);
  const page = readFileSync(new URL('../dist/branches/index.html', import.meta.url), 'utf8');
  assert.match(page, /href="\/admin\/#\/branches"/);
  assert.match(page, /بازگشت به کاتالوگ/);
  const js = readFileSync(new URL('../dist/branches/app.js', import.meta.url), 'utf8');
  assert.match(js, /fetch\(["']\/api\/v1\/branches["']/);
  assert.doesNotMatch(js, /workers\.dev|Bearer|api\/login|branches\.json/);
  assert.match(js, /neshan\.org\/maps\/routing/);
  for (const forbidden of ['admin.html', 'admin.js', 'admin-data.js', 'branches.json', 'assets/storefronts/manifest.json']) {
    assert.equal(branchFiles(root).includes(forbidden), false);
    assert.equal(existsSync(new URL('../dist/branches/' + forbidden, import.meta.url)), false);
  }
});
test('every migrated photo and the geographic/license assets are present', () => {
  const seed = JSON.parse(readFileSync(new URL('../../branches-v2/seed.json', import.meta.url)));
  assert.equal(seed.branches.length, 95);
  assert.equal(new Set(seed.branches.map(b => b.id)).size, 95);
  for (const branch of seed.branches) if (branch.photo) assert.ok(branchFiles(root).includes(branch.photo.src));
  assert.ok(branchFiles(root).includes('assets/MAP-LICENSE.txt'));
  const map = JSON.parse(readFileSync(new URL('../../branches-v2/source/assets/provinces.json', import.meta.url)));
  assert.equal(map.features.length, 31);
});
