import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { branchFiles } from '../branches-v2/build.mjs';

export default defineConfig({
  publicDir: fileURLToPath(new URL('../shared/ui', import.meta.url)),
  plugins: [{ name: 'reviewed-branch-preview-assets', configureServer(server) {
    const root = fileURLToPath(new URL('../', import.meta.url));
    const files = new Set(branchFiles(root).filter(path => path.startsWith('assets/')));
    server.middlewares.use((request, response, next) => {
      const path = new URL(request.url || '/', 'http://localhost').pathname;
      const name = path.slice('/branches/'.length);
      if (!path.startsWith('/branches/') || !files.has(name) || request.method !== 'GET') return next();
      try {
        response.setHeader('Content-Type', name.endsWith('.webp') ? 'image/webp' : name.endsWith('.svg') ? 'image/svg+xml' : name.endsWith('.json') ? 'application/json' : name.endsWith('.woff2') ? 'font/woff2' : 'text/plain');
        response.end(readFileSync(fileURLToPath(new URL(`../branches-v2/source/${name}`, import.meta.url))));
      } catch { response.statusCode = 404; response.end(); }
    });
  } }],
  base: './',
  // Discover optional editor/uploader dependencies before the first development click.
  // Production keeps these dynamic chunks; this prevents optimizer-triggered page reloads.
  optimizeDeps: { include: ['@tiptap/react', '@tiptap/starter-kit', '@tiptap/pm/model', '@tiptap/pm/state',
    '@uppy/core', '@uppy/dashboard', '@uppy/tus', '@uppy/locales/lib/fa_IR', 'exceljs',
    '@fullcalendar/react', '@fullcalendar/daygrid', '@fullcalendar/list', '@fullcalendar/luxon3',
    'echarts/core', 'echarts/charts', 'echarts/components', 'echarts/renderers'] },
  server: {
    host: '127.0.0.1', port: 5174, strictPort: true,
    fs: { allow: ['.', '../assets/fonts', '../assets/xpoint.svg', '../shared/catalog-client']
      .map(path => fileURLToPath(new URL(path, import.meta.url))) },
    proxy: { '/api': { target: 'http://127.0.0.1:8000', changeOrigin: false } },
  },
  build: { target: ['chrome110', 'firefox115', 'safari16'], sourcemap: false },
});
