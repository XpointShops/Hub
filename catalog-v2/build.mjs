/** Deterministic side-by-side compatibility build. Never writes the production source files. */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBranches } from '../branches-v2/build.mjs';
import { deploymentConfig } from './deployment-config.mjs';
const creditSeeds = JSON.parse(readFileSync(new URL('../shared/credit-partners/partners.json', import.meta.url), 'utf8'));

const digest = value => createHash('sha256').update(value).digest('hex');
function between(source, start, end, replacement) {
  if (source.split(start).length !== 2 || source.split(end).length !== 2) throw new Error(`Legacy interface changed: ${start}`);
  const from = source.indexOf(start), to = source.indexOf(end, from);
  if (to <= from) throw new Error(`Invalid interface boundaries: ${start}`);
  return source.slice(0, from) + replacement + '\n\n' + source.slice(to);
}
function once(source, original, replacement) {
  if (source.split(original).length !== 2) throw new Error(`Legacy interface changed: ${original}`);
  return source.replace(original, replacement);
}

export function compileLegacyUi(original, hooks) {
  let source = once(original, 'const CATEGORY_GROUPS = [', 'const LEGACY_CATEGORY_VISUALS = [');
  source = once(source, 'const SUBCATEGORY_ICONS = {', "let CATEGORY_GROUPS = [LEGACY_CATEGORY_VISUALS[0]];\nconst SUBCATEGORY_ICONS = {");
  source = between(source, 'function normalizeStock(', 'function analyticsValue(', '');
  source = between(source, 'function analyticsValue(', 'function initUsageAnalytics(', `function trackAnalyticsEvent(name, details = {}) {
  const section = { 'دسته‌بندی‌ها': 'categories', 'زیرمجموعه‌ها': 'categories', 'جزئیات محصول': 'product_detail', 'جستجو': 'search' }[details.section] || details.section;
  usage.track(name, {
    section, product_id: details.product_id, campaign_id: details.campaign_id,
    category_id: details.category_id, query: details.query,
  });
}`);
  source = between(source, 'function initUsageAnalytics(', 'function normalizeMediaUrl(', `function initUsageAnalytics() {
  usage.track('page_view');
  const sections = { hero: 'hero', categories: 'categories', products: 'products', recentlyViewedSection: 'recent', guide: 'guide' };
  const visible = new Set(), started = new Map(), seen = new Set();
  function end(section) {
    if (!started.has(section)) return;
    usage.track('section_time', { section, duration_ms: performance.now() - started.get(section) });
    started.delete(section);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { for (const section of started.keys()) end(section); usage.flush(); }
    else for (const section of visible) started.set(section, performance.now());
  });
  if (!('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver(entries => entries.forEach(entry => {
    const section = sections[entry.target.id];
    if (!entry.isIntersecting || entry.intersectionRatio < .35) { visible.delete(section); end(section); return; }
    visible.add(section);
    if (document.hidden) return;
    if (!started.has(section)) started.set(section, performance.now());
    if (!seen.has(section)) { seen.add(section); usage.track('section_view', { section }); }
  }), { threshold: .35 });
  for (const id of Object.keys(sections)) { const node = document.getElementById(id); if (node) observer.observe(node); }
}`);
  source = once(source, 'product: product.name, code: product.code, group: product.group, category: product.category, section: "جزئیات محصول"', 'product_id: product.id, section: "جزئیات محصول"');
  source = once(source, 'renderTagNodes(document.querySelector("#modalProductTags"), product.tags, 4);', 'renderTagNodes(document.querySelector("#modalProductTags"), product.tags, 32);');
  source = once(source, 'function selectCategory(name) {', 'function selectCategory(name) {\n  clearCampaignReferral();');
  source = once(source, '  return items.sort((a,b) => {', `  const campaignIds = new Set(focusedCampaign()?.product_ids ?? []);
  return items.sort((a,b) => {
    if (state.sort === 'featured') { const priority = Number(campaignIds.has(b.id)) - Number(campaignIds.has(a.id)); if (priority) return priority; }`);
  source = once(source, 'function render() {', 'function render() {\n  renderCampaignReferral();');
  source = once(source, '  renderRelatedProducts(product);', `  renderRelatedProducts(product);
  clearPurchaseJourney();
  disposePurchaseJourney = mountPurchaseJourney(document.querySelector('#productPurchaseJourney'), { product, snapshotVersion: snapshotTransport.current().pointer.version, apiBaseUrl: runtimeConfig.apiBaseUrl, approvedApiOrigin: runtimeConfig.approvedApiOrigin, onAction: name => usage.track(name, { product_id: product.id, section: 'purchase_journey' }) });`);
  source = once(source, 'bannerState.index = (index + bannerState.items.length) % bannerState.items.length;', 'bannerState.index = (index + bannerState.items.length) % bannerState.items.length;\n  refreshBannerTimeline();');
  source = once(source, 'group: category.name, section: "دسته‌بندی‌ها"', 'category_id: category.name, section: "categories"');
  source = once(source, 'category: node.label, group: group.label, section: "زیرمجموعه‌ها"', 'category_id: name, section: "categories"');
  source = between(source, 'function normalizeMediaUrl(', 'function canonicalCategory(', '');
  source = between(source, 'function driveImageUrl(', 'function placeholder(', '');
  source = between(source, 'async function loadProducts(', 'function renderDriveBanners(', hooks);
  source = once(source, 'image.addEventListener("error", () => slide.remove()); slide.append(image); return slide;', `image.addEventListener("error", () => slide.remove());
    if (item.href) {
      const link = document.createElement('a'); link.href = item.href; link.rel = 'noopener noreferrer';
      link.setAttribute('aria-label', item.cta || item.name);
      link.addEventListener('click', () => trackAnalyticsEvent('festival_click', { section: 'banner', campaign_id: item.id }));
      link.append(image); slide.append(link);
    } else slide.append(image);
    return slide;`);
  source = once(source, 'categoryNodes = window.XPointCategoryTree.build(CATEGORY_GROUPS, state.catalog, baseProductsForCategory);', 'categoryNodes = snapshotTree;');
  source = once(source, 'title.textContent = category.name;', 'title.textContent = category.label || category.name;');
  source = between(source, 'function baseProductsForCategory(', 'function productsForCategory(', `function baseProductsForCategory(selection, source = state.products) {
  return selection === 'همه' ? [...source] : source.filter(product => snapshotTree.get(selection)?.matches(product));
}`);
  source = once(source, 'if (state.sort === "price-asc") return (a.price || Number.POSITIVE_INFINITY) - (b.price || Number.POSITIVE_INFINITY);', 'if (state.sort === "price-asc") return compareSnapshotPrices(a.price_rial, b.price_rial, 1);');
  source = once(source, 'if (state.sort === "price-desc") return (b.price || Number.NEGATIVE_INFINITY) - (a.price || Number.NEGATIVE_INFINITY);', 'if (state.sort === "price-desc") return compareSnapshotPrices(a.price_rial, b.price_rial, -1);');
  source = once(source, 'return Number(a.id) - Number(b.id);', 'return a.catalogOrder - b.catalogOrder;');
  source = once(source, 'const video = document.createElement("video"); video.src = url; video.controls = true; video.playsInline = true; video.preload = "metadata"; video.poster = images[0]; video.setAttribute("aria-label", title); stage.append(video);',
    'disposeProductVideo = mountProductVideo(stage, { url, poster: product.videoPoster || images[0], title });');
  source = once(source, 'tabs.replaceChildren(); stage.replaceChildren(); thumbnails.replaceChildren();',
    'clearProductVideo(); tabs.replaceChildren(); stage.replaceChildren(); thumbnails.replaceChildren();');
  source = once(source, 'const showImage = index => {',
    'const showImage = index => { clearProductVideo();');
  source = once(source, 'stage.replaceChildren(); thumbnails.hidden = true;',
    'clearProductVideo(); stage.replaceChildren(); thumbnails.hidden = true;');
  source = once(source, 'modal.hidden = true;', 'clearPurchaseJourney(); clearProductVideo(); modal.hidden = true;');
  const prices = [...source.matchAll(/faNumber\.format\((product|item)\.price\)/g)];
  if (prices.length !== 3) throw new Error('Legacy price rendering contract changed');
  source = source.replace(/faNumber\.format\((product|item)\.price\)/g, 'formatSnapshotPrice($1.price_rial)');
  const boot = 'buildCategories(); loadProducts(); loadDriveBanners(); loadFestival(); initUsageAnalytics();';
  if (source.split(boot).length !== 2) throw new Error('Legacy initialization changed');
  source = source.slice(0, source.indexOf(boot)) + `buildCategories(); loadProducts(); initUsageAnalytics();
const PRODUCTS_REFRESH_MS = 5 * 60 * 1000;
setInterval(() => { if (!document.hidden) loadProducts(); }, PRODUCTS_REFRESH_MS);
setInterval(() => { if (!document.hidden) renderSnapshotCampaigns(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadProducts(); renderSnapshotCampaigns(); } });
document.querySelector('#retrySnapshot').addEventListener('click', loadProducts);
document.querySelector('.hero-actions .branch-locator-link').addEventListener('click', () => usage.track('branch_locator_click', { section: 'hero' }));
document.addEventListener('change', event => { if (event.target.matches('[data-theme-picker]')) usage.track('theme_change', { theme_preference: event.target.value }); });
`;
  if (/google|jsonp|products\.sample|fallbackDataUrl|XPointCategoryTree/i.test(source)) throw new Error('External legacy data dependency leaked into the v2 runtime');
  return `import { createSnapshotClient, formatSnapshotPrice, compareSnapshotPrices } from './snapshots.mjs';
import { deriveSnapshotView, activeCampaigns, campaignReferral, campaignDestination, campaignTimeline } from './view-model.mjs';
import { runtimeConfig } from './runtime-config.mjs';
import { createUsageCollector } from './analytics.mjs';
import { mountProductVideo } from './video-player.mjs';
import { mountPurchaseJourney } from './purchase-journey.mjs';
import { mountCreditPartners } from './credit-partners.mjs';
const creditDirectory = mountCreditPartners(document.querySelector('#creditPartners'));
const usage = createUsageCollector(window, runtimeConfig.apiBaseUrl, { approvedApiOrigin: runtimeConfig.approvedApiOrigin });
let disposeProductVideo;
let disposePurchaseJourney;
function clearPurchaseJourney() { disposePurchaseJourney?.(); disposePurchaseJourney = undefined; }
function clearProductVideo() { disposeProductVideo?.(); disposeProductVideo = undefined; }
window.XPOINT_CONFIG = Object.freeze({ currencyLabel: 'تومان', bannerRotationMs: 5500 });
${source}`;
}

export function refineCatalogMarkup(html) {
  html = html.replace(/\r\n/g, '\n');
  html = once(html, '<html lang="fa" dir="rtl">', '<html lang="fa" dir="rtl" data-catalog-initializing>');
  html = once(html, '  <main>', '  <p id="catalogBootStatus" class="catalog-boot-status" role="status">در حال آماده‌سازی کاتالوگ…</p>\n  <noscript>برای نمایش کاتالوگ، جاوااسکریپت مرورگر را فعال کنید.</noscript>\n  <main>');
  html = once(html, '<head>', '<head>\n  <link rel="preload" href="assets/fonts/Vazirmatn-Variable.woff2" as="font" type="font/woff2" crossorigin />');
  html = once(html, '<head>', '<head>\n  <script src="theme.js"></script>\n  <link rel="stylesheet" href="theme.css" />');
  html = once(html, '</head>', '  <link rel="stylesheet" href="credit-partners.css" />\n</head>');
  html = once(html, '</head>', '  <link rel="stylesheet" href="price-calculator.css" />\n</head>');
  html = once(html, '<div class="modal-tags" id="modalProductTags" aria-label="برچسب‌های محصول">', '<div class="modal-tags" id="modalProductTags" role="group" aria-label="برچسب‌های محصول">');
  const supportButton = '<button class="support-link" type="button" data-scroll-products>مشاهده محصولات</button>';
  html = once(html, supportButton, `<div class="catalog-header-tools"><details class="theme-menu theme-menu-inverse"><summary aria-label="تنظیمات نمایش" title="تنظیمات نمایش"><span aria-hidden="true">⋯</span></summary><div class="theme-menu-popover"><label class="theme-control"><span>حالت نمایش</span><select data-theme-picker aria-label="پوستهٔ نمایش"><option value="system">مطابق دستگاه</option><option value="light">روشن</option><option value="dark">تیره</option></select></label></div></details>${supportButton}</div>`);
  html = once(html, supportButton, '<button class="credit-mobile-entry" type="button" data-credit-open aria-label="لندتک‌های ما" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18m-6 5h3"/></svg></button><button class="support-link" type="button" data-scroll-products><span class="header-products-label">مشاهده محصولات</span><svg class="header-products-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg></button>');
  html = once(html, '<a href="#products">محصولات</a>', '<a href="#products">محصولات</a><button type="button" class="credit-header-link" data-credit-open hidden>لندتک‌های ما</button>');
  html = once(html, '<div class="category-section"', '<section id="creditPartners" class="credit-partners" aria-labelledby="creditPartnersTitle" hidden><header class="credit-heading"><div><span class="credit-eyebrow">لندتک‌های ما</span><h2 id="creditPartnersTitle">همکاران خرید اعتباری</h2><p class="credit-count"></p></div><button class="credit-show-all" type="button" data-credit-open>مشاهده همه <span aria-hidden="true">←</span></button></header><div class="credit-strip"></div></section><div class="category-section"');
  html = once(html, '</body>', '<dialog id="creditPartnerDialog" class="credit-partner-dialog" aria-labelledby="creditDialogTitle"><header class="credit-dialog-head"><h2 id="creditDialogTitle">همکاران خرید اعتباری</h2><button type="button" data-credit-close aria-label="بستن راهنمای خرید اعتباری">×</button></header><div class="credit-dialog-body"></div></dialog></body>');
  // One search control, same event handlers; move the actual input, not a clone.
  const search = html.match(/<label class="search-box">[\s\S]*?<\/label>/g);
  if (search?.length !== 1) throw new Error('Expected one catalog search control');
  html = once(html, search[0], '');
  html = once(html, '<div class="hero-actions">', `<div class="hero-actions">${search[0]}`);
  const branchLink = label => `<a class="branch-locator-link" href="/branches/" aria-label="${label}"><svg class="locator-pin" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg><span class="locator-copy"><strong>${label}</strong><small>آدرس، تماس و مسیریابی</small></span><span class="locator-arrow" aria-hidden="true">←</span></a>`;
  html = once(html, '<div class="hero-actions">', `<div class="hero-actions">${branchLink('شعب و محل خرید')}`);
  html = once(html, '<h1 id="hero-title">انتخاب درست،<br /><em>ساده‌تر.</em></h1>', '<h1 id="hero-title">انتخاب درست، <em>ساده‌تر.</em></h1>');
  html = once(html, 'محصول، قیمت نقد و موجودی را شفاف ببینید؛ بین برندها مقایسه کنید و با خیال راحت انتخاب کنید.', 'کالاها را پیدا کنید، قیمت و موجودی را ببینید و جزئیات را بررسی کنید.');
  html = once(html, 'دنبال چه چیزی هستید؟', 'از کدام دسته شروع کنیم؟');
  html = once(html, 'راهنمای خرید</a>', 'راهنمای انتخاب</a>');
  html = once(html, '<section class="modal-related"', '<section id="productPurchaseJourney" class="purchase-journey" aria-label="ادامه مسیر خرید"></section><section class="modal-related"');
  html = once(html, '<a class="brand" href="#" aria-label="صفحه اصلی X.Point">\n        <img src="assets/xpoint.svg"', '<a class="brand" href="#" aria-label="صفحه اصلی X.Point">\n        <img src="assets/xpoint-on-dark.svg"');
  html = once(html, '<div class="category-rail" id="categoryRail"', '<div class="category-rail" tabindex="0" id="categoryRail"');
  html = once(html, '<div id="activeFilters"', '<section id="campaignReferral" class="campaign-referral" hidden aria-label="محصولات جشنواره"><div><strong></strong><div class="campaign-timeline" data-campaign-timeline hidden></div><p></p></div><button id="clearCampaignReferral" type="button">مشاهده همه محصولات</button></section><div id="activeFilters"');
  const festival = html.match(/<section class="festival-strip shell"[\s\S]*?<\/section>/g);
  if (festival?.length !== 1) throw new Error('Expected one festival banner');
  html = once(html, festival[0], `<section class="festival-strip shell" id="festivalStrip" aria-live="polite" hidden>
      <a id="festivalLink" class="festival-hit" href="#products"><div class="festival-copy">
        <span class="festival-kicker">جشنواره فعال</span><strong id="festivalTitle"></strong>
        <p id="festivalDescription"></p><div id="festivalTimeline" class="campaign-timeline" hidden></div>
      </div></a>
    </section>`);
  html = once(html, '<div class="drive-banner-track" id="driveBannerTrack"></div>', '<div class="drive-banner-track" id="driveBannerTrack"></div><div id="bannerTimeline" class="campaign-timeline banner-timeline" hidden></div>');
  const priceBlock = html.match(/<div class="price-block">[\s\S]*?<\/div>/g);
  if (priceBlock?.length !== 1) throw new Error('Expected one product price template');
  html = once(html, priceBlock[0], priceBlock[0] + '<span class="product-open" aria-hidden="true">بررسی کالا <span>←</span></span>');
  return html;
}

export function buildCatalog(projectRoot, { localDev = false, apiBaseUrl = '/api/v1', publicBasePath = '/' } = {}) {
  const deployment = deploymentConfig(apiBaseUrl, publicBasePath);
  const root = realpathSync(projectRoot), output = join(root, 'catalog-v2', 'dist');
  for (const path of [join(root, 'catalog-v2'), output]) if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error('Refusing linked build output');
  mkdirSync(output, { recursive: true });
  const sources = ['app.js', 'index.html', 'styles.css'];
  // Transfer packages carry only these reviewed UI inputs in a build-only directory.
  const inputRoot = sources.every(name => existsSync(join(root, name))) ? root : join(root, 'catalog-v2/legacy');
  for (const name of sources) {
    const input = join(inputRoot, name);
    if (lstatSync(input).isSymbolicLink() || !realpathSync(input).startsWith(root + sep)) throw new Error('Unexpected legacy input link');
  }
  const originals = Object.fromEntries(sources.map(name => [name, readFileSync(join(inputRoot, name))]));
  function write(name, content) {
    const target = join(output, name); mkdirSync(dirname(target), { recursive: true });
    if (existsSync(target) && lstatSync(target).isSymbolicLink()) throw new Error('Refusing linked build file');
    writeFileSync(target, content);
  }
  write('app.mjs', compileLegacyUi(originals['app.js'].toString(), readFileSync(join(root, 'catalog-v2/browser-hooks.txt'), 'utf8')));
  let html = originals['index.html'].toString();
  for (const name of ['config', 'category-tree', 'app']) {
    const pattern = new RegExp(`  <script src="${name}\\.js\\?v=[^"]+"></script>`, 'g');
    if ([...html.matchAll(pattern)].length !== 1) throw new Error(`Unexpected HTML bootstrap: ${name}`);
    html = html.replace(pattern, '');
  }
  html = once(html, '</body>', '  <script type="module" src="app.mjs"></script>\n</body>');
  html = once(html, '<div id="errorState" class="state-card state-error" hidden></div>', '<div id="errorState" class="state-card state-error" hidden></div><div class="catalog-data-tools"><p id="catalogSnapshotStatus" role="status" aria-live="polite"></p><button id="retrySnapshot" type="button">بررسی به‌روزرسانی کاتالوگ</button></div>');
  write('index.html', refineCatalogMarkup(html)); write('styles.css', originals['styles.css'].toString() + '\n' + readFileSync(join(root, 'catalog-v2/overrides.css'), 'utf8'));
  write('runtime-config.mjs', `export const runtimeConfig = Object.freeze(${JSON.stringify({ apiBaseUrl: deployment.apiBaseUrl, approvedApiOrigin: deployment.approvedApiOrigin, allowInsecureLocalhost: localDev })});\n`);
  write('credit-seed.mjs', 'export default ' + JSON.stringify(creditSeeds) + ';\n');
  for (const file of ['credit-partners.mjs', 'credit-partners.css', 'price-calculator.mjs', 'price-calculator-model.mjs', 'price-calculator.css', 'public-endpoint.mjs']) write(file, readFileSync(join(root, 'catalog-v2', file)));
  write('assets/credit-partners-source.png', readFileSync(join(root, 'assets/credit-partners-source.png')));
  for (const [source, target] of [['shared/catalog-client/snapshots.mjs', 'snapshots.mjs'], ['catalog-v2/view-model.mjs', 'view-model.mjs'], ['catalog-v2/analytics.mjs', 'analytics.mjs'], ['catalog-v2/video-player.mjs', 'video-player.mjs'], ['catalog-v2/purchase-journey.mjs', 'purchase-journey.mjs']]) write(target, readFileSync(join(root, source)));
  const assets = ['xpoint.svg', 'fonts/Vazirmatn-Variable.woff2', 'category-all.jpg', 'category-home.jpg', 'category-digital.jpg', 'category-tv.jpg', 'category-small-home.jpg'];
  for (const name of assets) {
    const source = join(root, 'assets', name), target = join(output, 'assets', name);
    if (lstatSync(source).isSymbolicLink() || !realpathSync(source).startsWith(root + sep)) throw new Error('Unexpected asset link');
    mkdirSync(dirname(target), { recursive: true });
    if (existsSync(target) && lstatSync(target).isSymbolicLink()) throw new Error('Refusing linked asset output');
    copyFileSync(source, target);
  }
  const darkLogo = join(root, 'admin-v2/src/xpoint-on-dark.svg');
  if (lstatSync(darkLogo).isSymbolicLink() || !realpathSync(darkLogo).startsWith(root + sep)) throw new Error('Unexpected dark logo link');
  write('assets/xpoint-on-dark.svg', readFileSync(darkLogo));
  for (const file of ['theme.js', 'theme.css']) write(file, readFileSync(join(root, 'shared/ui', file)));
  const provenance = Object.fromEntries(sources.map(name => [name, digest(originals[name])]));
  write('source-provenance.json', JSON.stringify({ format_version: 1, originals: provenance }, null, 2));
  if (deployment.publicBasePath !== '/') for (const name of ['index.html', 'credit-partners.mjs', 'purchase-journey.mjs']) {
    const text = readFileSync(join(output, name), 'utf8');
    write(name, text.replaceAll('"/branches/"', JSON.stringify(deployment.publicBasePath + 'branches/')).replaceAll("'/branches/'", JSON.stringify(deployment.publicBasePath + 'branches/')));
  }
  buildBranches(root, output, { apiBaseUrl: deployment.apiBaseUrl, adminHref: deployment.adminHref, catalogHref: deployment.publicBasePath });
  for (const name of sources) if (digest(readFileSync(join(inputRoot, name))) !== provenance[name]) throw new Error('Production source changed during build');
  return { output, productionSourcesUnchanged: true, originals: provenance };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.some(value => value !== '--local-dev' && !value.startsWith('--api-base=') && !value.startsWith('--public-base=')) || args.filter(value => value.startsWith('--api-base=')).length > 1 || args.filter(value => value.startsWith('--public-base=')).length > 1) throw new Error('Invalid build options');
  console.log(JSON.stringify(buildCatalog(resolve(dirname(fileURLToPath(import.meta.url)), '..'), { localDev: args.includes('--local-dev'), apiBaseUrl: args.find(value => value.startsWith('--api-base='))?.slice(11) || '/api/v1', publicBasePath: args.find(value => value.startsWith('--public-base='))?.slice(14) || '/' }), null, 2));
}
