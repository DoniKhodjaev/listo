import { defineConfig, normalizePath, runnerImport, type CSSOptions, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { LANGS, type Lang } from './src/i18n/list.ts';
import { PAGES } from './src/landing/pages.ts';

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

const describe = () => runnerImport<typeof import('./src/landing/static')>(fileURLToPath(new URL('./src/landing/static.ts', import.meta.url)), { configFile: false, logLevel: 'error', resolve: { alias } });

/** Описание сайта одно на все страницы. Собирается оно полсекунды, поэтому держим его, пока не поменялся исходник */
let ready: ReturnType<typeof describe> | undefined;
const pages = () => (ready ??= describe());

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const fileOf = (lang: Lang, name: string) => path.join(ROOT, lang === 'en' ? '' : lang, `${name}.html`);
/** Все страницы сайта: index.html английская, de/index.html немецкая. Папок с языками на диске нет, у каждой страницы один файл на все языки. 404.html и на сайте одна */
const SITE: { lang: Lang; name: string }[] = [...LANGS.flatMap(([lang]) => ['index', ...PAGES].map((name) => ({ lang, name }))), { lang: 'en', name: '404' }];
const pageOf = (file: string) => SITE.find((x) => path.normalize(file) === fileOf(x.lang, x.name));
const source = (name: string) => readFileSync(fileOf('en', name), 'utf8');

/** Сайт на всех языках собирается из одних и тех же страниц, а списки инструментов и лицензий берутся из самой программы */
const landing: Plugin = {
  name: 'landing',
  resolveId: (id) => (pageOf(id) ? normalizePath(id) : null),
  load(id) {
    const page = pageOf(id);
    return page && source(page.name);
  },
  configureServer(server) {
    server.watcher.on('all', () => { ready = undefined; });
    server.watcher.on('change', (f) => { if (pageOf(f) || /[\\/]landing[\\/]((static|said)\.ts|words[\\/]\w+\.ts|\w+\.html)$/.test(f)) server.ws.send({ type: 'full-reload' }); });
    // Без сборки сервер ищет страницу на диске, а там её нет
    server.middlewares.use(async (req, res, next) => {
      const at = new URL(req.url ?? '/', 'http://localhost').pathname.replace(/\/$/, '/index.html');
      const page = pageOf(path.join(ROOT, at));
      if (!page || page.lang === 'en') return next();
      try {
        const html = await server.transformIndexHtml(at, source(page.name), req.originalUrl);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(html);
      } catch (e) { next(e); }
    });
  },
  transformIndexHtml: {
    order: 'pre',
    async handler(html, { filename, server }) {
      const page = pageOf(filename);
      if (!page) return html;
      const { module } = await pages();
      const asked = new Set<string>();
      const out = module.fill(html, { version, ...site(process.env) }, page.lang, page.name === 'index' ? '' : `${page.name}.html`, asked);
      // Без перевода посреди страницы осталась бы английская фраза. Пока её пишут, хватит и предупреждения
      const lost = module.lost(page.lang, asked);
      if (!lost.length) return out;
      const text = `src/landing/words/${page.lang}.ts: нет перевода\n${lost.map((x) => `  ${x}`).join('\n')}`;
      if (!server) throw new Error(text);
      server.config.logger.warn(text);
      return out;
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
    for (const [lang] of LANGS) for (const what of ['home', 'editor']) for (const size of ['', '-phone'])
      this.emitFile({ type: 'asset', fileName: `img/${what}${size}-light.${lang}.webp`, source: readFileSync(new URL(`./src/landing/img/${lang}/${what}${size}-light.webp`, import.meta.url)) });
  },
};

/** После сборки пишет sw.js со списком файлов программы: по нему она докачивает себя и работает без интернета. Картинки и ролик сайта, страницы для телефона, терминала и неверных адресов ей не нужны. */
const offline: Plugin = {
  name: 'offline',
  apply: 'build',
  writeBundle: {
    order: 'post',
    sequential: true,
    handler({ dir }) {
      const root = dir!;
      const files = (readdirSync(root, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => statSync(path.join(root, f)).isFile() && (f.startsWith('vendor/ocr/') || !/^(sw\.js|og\.\w+\.jpg|_headers|(404|phone|terminal)\.html|sitemap\.xml|assets\/(phone|terminal)-.*|film\/.*)$|\.(txt|map|webp)$/.test(f)));
      const list = files.sort().map((f) => {
        const bytes = readFileSync(path.join(root, f));
        const group = f.startsWith('vendor/libreoffice/') ? 'office' : /^vendor\/ocr\/han\./.test(f) ? 'han' : /^vendor\/(ocr|ort)\//.test(f) ? 'nets' : /tesseract-core-/.test(f) ? 'ocr-core' : '';
        return [f, createHash('sha256').update(bytes).digest('hex').slice(0, 10), bytes.length, group];
      });
      writeFileSync(path.join(root, 'sw.js'), readFileSync(new URL('./src/offline/sw.js', import.meta.url), 'utf8').replace('/*FILES*/ []', JSON.stringify(list)));
    },
  },
};

/** Движок моделей программа отдаёт библиотеке сама, см. engine в src/core/ocr/net.ts, а та на всякий случай помнит и свой адрес. По нему сборщик положил бы рядом вторую такую же копию, ещё 15 МБ */
const oneEngine: Plugin = {
  name: 'one-engine',
  apply: 'build',
  transform: {
    filter: { id: /onnxruntime-web[\\/]dist[\\/]/ },
    handler: (code) => ({ code: code.replaceAll('new URL("ort-wasm-simd-threaded.wasm",import.meta.url)', 'new URL("ort-wasm-simd-threaded.wasm",location.href)'), map: null }),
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
  worker: {
    format: 'es',
    plugins: () => [oneEngine],
    // Первый файл потока программа открывает по адресу с номером, см. own в src/worker/thread.ts. Остальной код лежит отдельно:
    // проси его части у первого файла, они завели бы в том же потоке вторую копию, в которой ничего не настроено
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: (id, graph) => (graph.getModuleInfo(id)?.isEntry ? null : 'thread'), debugName: 'thread', tags: ['$initial'] }] } } },
  },
  optimizeDeps: {
    exclude: ['@embedpdf/pdfium'],
    // Библиотеки из воркеров Vite сам заранее не видит: найдя такую на ходу, он перезагружает страницу посреди работы
    include: [
      '@anylang/bergamot-wasm', '@cantoo/fontkit', '@cantoo/pdf-lib', '@cantoo/pdf-lib/standard-fonts', '@cantoo/pdf-lib/upng', '@jsquash/jpeg/encode', '@jsquash/webp/codec/enc/webp_enc_simd', '@jsquash/webp/meta', '@jsquash/webp/utils', '@neslinesli93/qpdf-wasm', 'asn1js', 'bwip-js/generic', 'diff', 'docx', 'dompurify', 'fflate', 'heic-to/csp',
      'marked', 'node-forge', 'onnxruntime-web/wasm', 'perfect-freehand', 'pkijs', 'postal-mime', 'pptxgenjs', 'tesseract.js', 'utif2',
    ],
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      input: {
        ...Object.fromEntries(SITE.map(({ lang, name }) => [lang === 'en' ? name : `${lang}-${name}`, fileOf(lang, name)])),
        app: fileOf('en', 'app'),
        phone: fileOf('en', 'phone'),
        terminal: fileOf('en', 'terminal'),
      },
    },
  },
});
