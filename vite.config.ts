import { defineConfig, runnerImport, type CSSOptions, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// SharedArrayBuffer нужен LibreOffice (Word/Excel/PowerPoint → PDF).
// Браузер разрешает его только при этих двух заголовках.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

/** Ответу «файл не менялся» (304) Vite эти заголовки не даёт, а Safari без них второй раз воркер не запускает */
const isolated: Plugin = {
  name: 'isolated',
  configureServer(server) {
    server.middlewares.use((_req, res, next) => {
      for (const [name, value] of Object.entries(isolation)) res.setHeader(name, value);
      next();
    });
  },
};

/** .gz отдаём как обычные файлы: распаковываем их сами, браузер трогать не должен. */
const rawGzip: Plugin = {
  name: 'raw-gzip',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url && /\.gz(\?|$)/.test(req.url)) {
        const setHeader = res.setHeader.bind(res);
        res.setHeader = ((name: string, value: string) =>
          name.toLowerCase() === 'content-encoding' ? res : setHeader(name, value)) as typeof res.setHeader;
      }
      next();
    });
  },
};

/** Адреса репозитория и сайта. GitHub Actions, Vercel и Netlify сообщают их сами, дома помогут переменные SITE_REPO и SITE_URL. */
const site = (e: NodeJS.ProcessEnv) => ({
  repo: e.SITE_REPO || e.GITHUB_REPOSITORY || (e.VERCEL_GIT_PROVIDER === 'github' ? `${e.VERCEL_GIT_REPO_OWNER}/${e.VERCEL_GIT_REPO_SLUG}` : undefined),
  url: e.SITE_URL || (e.VERCEL_PROJECT_PRODUCTION_URL ? `https://${e.VERCEL_PROJECT_PRODUCTION_URL}` : e.NETLIFY ? e.URL : undefined),
});

const alias = { '@': fileURLToPath(new URL('./src', import.meta.url)) };

const pages = () => runnerImport<typeof import('./src/landing/static')>(fileURLToPath(new URL('./src/landing/static.ts', import.meta.url)), { configFile: false, logLevel: 'error', resolve: { alias } });

/** Страницы сайта. У каждой один файл на все языки, а в папке языка лежит заготовка с тем же именем */
const PAGE = /[\\/](ru[\\/])?(index|privacy)\.html$/;

/** Сайт на двух языках собирается из одних и тех же страниц, а списки инструментов и лицензий берутся из самой программы */
const landing: Plugin = {
  name: 'landing',
  // Русская страница читает английскую: пусть браузер обновит обе
  configureServer(server) {
    server.watcher.on('change', (f) => { if (PAGE.test(f) || /[\\/]landing[\\/](static\.ts|\w+\.html)$/.test(f)) server.ws.send({ type: 'full-reload' }); });
  },
  transformIndexHtml: {
    order: 'pre',
    async handler(html, { filename }) {
      const [, ru, name] = PAGE.exec(filename) ?? [];
      if (!name) return html;
      const page = ru ? readFileSync(new URL(`./${name}.html`, import.meta.url), 'utf8') : html;
      const { module } = await pages();
      return module.fill(page, { version, ...site(process.env) }, ru ? 'ru' : 'en', name === 'index' ? '' : `${name}.html`);
    },
  },
  async generateBundle() {
    const { url } = site(process.env);
    if (!url) return;
    const { module } = await pages();
    for (const [fileName, source] of Object.entries(module.forSearch(url))) this.emitFile({ type: 'asset', fileName, source });
  },
};

/** Снимки, которые браузер покажет, когда предложит поставить сайт как программу. Те же, что на сайте, но под постоянными именами: их знает manifest.webmanifest. */
const shots: Plugin = {
  name: 'shots',
  apply: 'build',
  generateBundle() {
    for (const lang of ['en', 'ru']) for (const what of ['home', 'editor']) for (const size of ['', '-phone'])
      this.emitFile({ type: 'asset', fileName: `img/${what}${size}-light.${lang}.webp`, source: readFileSync(new URL(`./src/landing/img/${lang}/${what}${size}-light.webp`, import.meta.url)) });
  },
};

/** После сборки пишет sw.js со списком файлов программы: по нему она докачивает себя и работает без интернета. Картинки сайта и страница для телефона ей не нужны. */
const offline: Plugin = {
  name: 'offline',
  apply: 'build',
  writeBundle: {
    order: 'post',
    sequential: true,
    handler({ dir }) {
      const root = dir!;
      const files = (readdirSync(root, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => statSync(path.join(root, f)).isFile() && !/^(sw\.js|og\.\w+\.jpg|_headers|phone\.html|sitemap\.xml|assets\/phone-.*)$|\.(txt|map|webp)$/.test(f));
      const list = files.sort().map((f) => {
        const bytes = readFileSync(path.join(root, f));
        const group = f.startsWith('vendor/libreoffice/') ? 'office' : /tesseract-core-/.test(f) ? 'ocr-core' : '';
        return [f, createHash('sha256').update(bytes).digest('hex').slice(0, 10), bytes.length, group];
      });
      writeFileSync(path.join(root, 'sw.js'), readFileSync(new URL('./src/offline/sw.js', import.meta.url), 'utf8').replace('/*FILES*/ []', JSON.stringify(list)));
    },
  },
};

/**
 * Телефон считает, что палец «навёлся» на кнопку, и оставляет её подсвеченной, пока не коснутся другого места.
 * Если экран сменился, загорается то, что оказалось под пальцем потом. Поэтому правила с :hover работают только там, где есть мышь.
 */
const mouseOnly: CSSOptions['postcss'] = {
  plugins: [{
    postcssPlugin: 'mouse-only',
    OnceExit(root, { AtRule }) {
      const params = '(any-hover: hover)';
      root.walkRules(/:hover/, (r) => {
        if (r.parent && 'params' in r.parent && r.parent.params === params) return;
        if (/:(is|not|where|has)\([^()]*:hover/.test(r.selector)) throw r.error('Внутри скобок :hover быть не должно: без мыши правило пропадёт целиком');
        const media = new AtRule({ name: 'media', params, source: r.source });
        media.append(r.clone({ selectors: r.selectors.filter((s) => s.includes(':hover')) }));
        r.after(media);
        const rest = r.selectors.filter((s) => !s.includes(':hover'));
        if (rest.length) r.selectors = rest;
        else r.remove();
      });
    },
  }],
};

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version), __SITE_URL__: JSON.stringify(site(process.env).url ?? '') },
  plugins: [react(), isolated, rawGzip, landing, shots, offline],
  resolve: { alias },
  css: { postcss: mouseOnly },
  server: { headers: isolation, port: 5173 },
  preview: { headers: isolation, port: 4173 },
  worker: { format: 'es' },
  optimizeDeps: {
    exclude: ['@embedpdf/pdfium'],
    // Библиотеки из воркеров Vite сам заранее не видит: найдя такую на ходу, он перезагружает страницу посреди работы
    include: [
      '@anylang/bergamot-wasm', '@cantoo/fontkit', '@cantoo/pdf-lib', '@cantoo/pdf-lib/standard-fonts', '@cantoo/pdf-lib/upng', '@jsquash/jpeg/encode', '@jsquash/webp/codec/enc/webp_enc_simd', '@jsquash/webp/meta', '@jsquash/webp/utils', '@neslinesli93/qpdf-wasm', 'asn1js', 'bwip-js/generic', 'diff', 'docx', 'dompurify', 'fflate', 'heic-to/csp',
      'marked', 'node-forge', 'perfect-freehand', 'pkijs', 'postal-mime', 'pptxgenjs', 'tesseract.js', 'utif2',
    ],
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        ru: fileURLToPath(new URL('./ru/index.html', import.meta.url)),
        privacy: fileURLToPath(new URL('./privacy.html', import.meta.url)),
        ruPrivacy: fileURLToPath(new URL('./ru/privacy.html', import.meta.url)),
        app: fileURLToPath(new URL('./app.html', import.meta.url)),
        phone: fileURLToPath(new URL('./phone.html', import.meta.url)),
      },
    },
  },
});
