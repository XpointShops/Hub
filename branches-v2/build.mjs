/** Reviewed locator integration. Never edits the supplied standalone project. */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, dirname, sep } from 'node:path';

export function branchFiles(root) {
  const source = join(root, 'branches-v2/source');
  const files = ['index.html', 'app.js', 'style.css', 'assets/provinces.json', 'assets/MAP-LICENSE.txt',
    'assets/Dana-Regular.woff2', 'assets/Dana-Bold.woff2', 'assets/xpoint.svg'];
  for (const name of readdirSync(join(source, 'assets/storefronts'))) {
    if (/^branch-\d{3,8}\.webp$/.test(name)) files.push(`assets/storefronts/${name}`);
  }
  return files;
}

function once(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`Branch interface changed: ${from}`);
  return text.replace(from, to);
}

export function buildBranches(root, output, { apiBaseUrl = '/api/v1', adminHref = '/admin/#/branches', catalogHref = '/' } = {}) {
  root = realpathSync(root);
  const source = join(root, 'branches-v2/source');
  const destination = join(output, 'branches');
  for (const name of branchFiles(root)) {
    const input = join(source, name), target = join(destination, name);
    if (lstatSync(input).isSymbolicLink() || !realpathSync(input).startsWith(source + sep)) throw new Error('Unsafe branch source');
    mkdirSync(dirname(target), { recursive: true });
    if (existsSync(target) && lstatSync(target).isSymbolicLink()) throw new Error('Unsafe branch output');
    if (name === 'app.js') {
      let js = readFileSync(input, 'utf8');
      js = once(js, "'https://xpoint-branch-admin.nimasadeghi23.workers.dev/api/branches'", JSON.stringify(apiBaseUrl + '/branches'));
      js = once(js, "{cache:'no-store'}", "{cache:'no-store',credentials:'omit',redirect:'error'}");
      // Opening a malformed/unknown phone supplied by upstream must never dial it.
      js = once(js, "for(const [i,phone] of phones.entries())", "for(const [i,phone] of phones.filter(p=>/^0[0-9]{10}$/.test(p)).entries())");
      writeFileSync(target, js);
    } else if (name === 'index.html') {
      let html = readFileSync(input, 'utf8');
      html = once(html, '<head>', '<head>\n<script src="../theme.js"></script><link rel="stylesheet" href="../theme.css">');
      html = once(html, 'src="assets/xpoint.svg"', 'src="assets/xpoint.svg" data-theme-light="assets/xpoint.svg" data-theme-dark="../assets/xpoint-on-dark.svg"');
      html = once(html, 'href="admin.html"', `href="${adminHref}"`);
      html = once(html, '<header class="header wrap">', '<nav class="wrap catalog-return" aria-label="مسیر کاتالوگ"><a href="/">← بازگشت به کاتالوگ</a><span>شعب و محل خرید</span><details class="theme-menu"><summary aria-label="تنظیمات نمایش" title="تنظیمات نمایش"><span aria-hidden="true">⋯</span></summary><div class="theme-menu-popover"><label class="theme-control"><span>حالت نمایش</span><select data-theme-picker aria-label="پوستهٔ نمایش"><option value="system">مطابق دستگاه</option><option value="light">روشن</option><option value="dark">تیره</option></select></label></div></details></nav><header class="header wrap">');
      html = once(html, 'href="/"', `href="${catalogHref}"`);
      writeFileSync(target, html);
    } else if (name === 'style.css') {
      writeFileSync(target, readFileSync(input, 'utf8') + '\n.catalog-return{display:flex;justify-content:space-between;gap:16px;padding-block:16px;font-size:14px}.catalog-return a{color:#b8420d;font-weight:700;text-decoration:none}.catalog-return a:focus-visible{outline:3px solid #f26322;outline-offset:4px}\n');
    } else copyFileSync(input, target);
  }
  // Explicit allowlist excludes the old login/admin JS, credentials, GIS/source manifests and offline seed.
  return { output: destination, files: branchFiles(root).length };
}
