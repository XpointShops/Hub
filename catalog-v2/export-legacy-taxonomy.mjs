/** Offline compatibility export of the site's exact existing classification rules. No HTTP. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script, createContext } from 'node:vm';

const sha = value => createHash('sha256').update(value).digest('hex');
function section(source, start, end) {
  if (source.split(start).length !== 2 || source.split(end).length !== 2) throw new Error('Legacy classifier interface changed');
  const from = source.indexOf(start), to = source.indexOf(end, from);
  if (to <= from) throw new Error('Invalid classifier boundaries');
  return source.slice(from, to);
}

export function exportLegacyTaxonomy(csvBytes, uiSource, treeSource) {
  if (!Buffer.isBuffer(csvBytes) || csvBytes.length > 10 * 1024 * 1024) throw new Error('Bounded CSV bytes required');
  const csv = new TextDecoder('utf-8', { fatal: true }).decode(csvBytes);
  const helpers = [
    section(uiSource, 'const CATEGORY_GROUPS = [', 'const SUBCATEGORY_ICONS = {'),
    section(uiSource, 'const normalize = ', 'function normalizeStock('),
    section(uiSource, 'function normalizeStock(', 'function analyticsValue('),
    section(uiSource, 'function normalizeMediaUrl(', 'function applyMediaEnhancements('),
    section(uiSource, 'function canonicalCategory(', 'function placeholder('),
    section(uiSource, 'function categorySetFor(', 'function productsForCategory('),
  ].join('\n');
  const context = createContext({ window: {}, csv }, { codeGeneration: { strings: false, wasm: false } });
  // Only repository-owned code executes. CSV is a context string, never interpolated as code.
  const program = `${helpers}\n${treeSource}\n
    const products = parseCsv(csv).map(normalizeProduct);
    const nodes = window.XPointCategoryTree.build(CATEGORY_GROUPS, products, baseProductsForCategory);
    function path(node) { const labels = [], seen = new Set(); while (node && node.id !== 'همه') {
      if (seen.has(node.id) || labels.length >= 3) throw new Error('Invalid legacy category depth');
      seen.add(node.id); labels.unshift(node.label); node = nodes.get(node.parent);
    } return labels; }
    const paths = [...nodes.values()].filter(node => node.id !== 'همه').map(path);
    const assignments = products.map((product, index) => {
      const candidates = [...nodes.values()].filter(node => node.id !== 'همه' && node.matches(product)).map(path);
      const depth = Math.max(0, ...candidates.map(value => value.length));
      return { source_row: index + 2, sku: product.code, candidates: candidates.filter(value => value.length === depth) };
    });
    globalThis.result = JSON.stringify({ paths, assignments });`;
  new Script(program, { filename: 'repository-legacy-taxonomy' }).runInContext(context, { timeout: 5000 });
  const result = JSON.parse(context.result);
  return { format_version: 1, source_sha256: sha(csvBytes), ui_sha256: sha(uiSource), rules_sha256: sha(treeSource), ...result };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2);
  if (args.length !== 2) throw new Error('Usage: node catalog-v2/export-legacy-taxonomy.mjs SOURCE.csv NEW_PRIVATE_OUTPUT.json');
  const result = exportLegacyTaxonomy(readFileSync(resolve(args[0])), readFileSync(resolve(root, 'app.js'), 'utf8'), readFileSync(resolve(root, 'category-tree.js'), 'utf8'));
  writeFileSync(resolve(args[1]), JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ rows: result.assignments.length, category_paths: result.paths.length, ambiguous: result.assignments.filter(item => item.candidates.length !== 1).length, source_sha256: result.source_sha256 }));
}
