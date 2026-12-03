/** Loopback-only development/test server. Not a production hosting entry point. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalog } from './build.mjs';
import { branchFiles } from '../branches-v2/build.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const { output } = buildCatalog(project, { localDev: true });
// Opt-in test bridge, never a production proxy or a caller-selected upstream.
const testReader = process.env.XPOINT_PUBLIC_TEST_READER;
if (testReader && testReader !== 'http://127.0.0.1:8767') throw new Error('Only the isolated loopback test reader is supported');
const csp = testReader ? readFileSync(join(project, 'infra/nginx/admin-security-headers.conf'), 'utf8')
  .match(/add_header Content-Security-Policy "([^"]+)" always;/)?.[1] : null;
if (testReader && !csp) throw new Error('The reviewed staging CSP is required for the real reader test');
const publicPath = /^\/api\/v1\/catalog\/(?:current|versions\/v1-[a-f0-9]{64}\/(?:data\.json|media\/[a-f0-9-]{36}\/(?:(?:main|thumb|poster)\.webp|main\.mp4)))$/;
const files = new Map([
  ['price-calculator.mjs', 'application/javascript; charset=utf-8'], ['price-calculator-model.mjs', 'application/javascript; charset=utf-8'], ['price-calculator.css', 'text/css; charset=utf-8'],
  ['credit-partners.mjs', 'application/javascript; charset=utf-8'], ['credit-seed.mjs', 'application/javascript; charset=utf-8'], ['credit-partners.css', 'text/css; charset=utf-8'], ['assets/credit-partners-source.png', 'image/png'],
  ['theme.js', 'application/javascript; charset=utf-8'], ['theme.css', 'text/css; charset=utf-8'],
  ['index.html', 'text/html; charset=utf-8'], ['app.mjs', 'application/javascript; charset=utf-8'],
  ['snapshots.mjs', 'application/javascript; charset=utf-8'], ['view-model.mjs', 'application/javascript; charset=utf-8'],
  ['analytics.mjs', 'application/javascript; charset=utf-8'],
  ['video-player.mjs', 'application/javascript; charset=utf-8'],
  ['purchase-journey.mjs', 'application/javascript; charset=utf-8'],
  ['runtime-config.mjs', 'application/javascript; charset=utf-8'], ['styles.css', 'text/css; charset=utf-8'],
  ['assets/xpoint.svg', 'image/svg+xml'], ['assets/xpoint-on-dark.svg', 'image/svg+xml'], ['assets/fonts/Vazirmatn-Variable.woff2', 'font/woff2'],
  ...['all', 'home', 'digital', 'tv', 'small-home'].map(name => [`assets/category-${name}.jpg`, 'image/jpeg']),
]);
for (const file of branchFiles(project)) files.set('branches/' + file, file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.js') ? 'application/javascript; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : file.endsWith('.json') ? 'application/json' : file.endsWith('.webp') ? 'image/webp' : file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.woff2') ? 'font/woff2' : 'text/plain; charset=utf-8');
const server = createServer(async (request, response) => {
  if (csp) response.setHeader('Content-Security-Policy', csp);
  const requested = new URL(request.url, 'http://127.0.0.1:5175');
  if (testReader && ['GET', 'HEAD'].includes(request.method) && !requested.search && publicPath.test(requested.pathname)) {
    try {
      const headers = {};
      if (request.headers['if-none-match']) headers['If-None-Match'] = request.headers['if-none-match'];
      if (request.headers.range) headers.Range = request.headers.range;
      const upstream = await fetch(testReader + requested.pathname, { method: request.method, headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
      for (const name of ['content-type', 'cache-control', 'etag', 'x-content-type-options', 'accept-ranges', 'content-range', 'content-length']) {
        if (upstream.headers.has(name)) response.setHeader(name, upstream.headers.get(name));
      }
      // Only bounded synthetic fixtures pass this test bridge; cookies/auth are never forwarded.
      const bytes = Buffer.from(await upstream.arrayBuffer());
      if (bytes.length > 1024 * 1024) throw new Error('Test fixture exceeded its size limit');
      response.writeHead(upstream.status).end(bytes);
    } catch { response.writeHead(502).end(); }
    return;
  }
  const path = requested.pathname === '/branches/' || requested.pathname === '/branches' ? 'branches/index.html' : requested.pathname.slice(1) || 'index.html';
  if (request.method !== 'GET' || !files.has(path)) { response.writeHead(404).end(); return; }
  try {
    const data = await readFile(join(output, path));
    response.writeHead(200, { 'Content-Type': files.get(path), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(data);
  } catch { response.writeHead(500).end(); }
});
server.listen(5175, '127.0.0.1', () => console.log('Catalog v2 test server: http://127.0.0.1:5175'));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => process.exit(0)));
