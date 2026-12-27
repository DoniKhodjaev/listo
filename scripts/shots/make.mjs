// Снимки программы для сайта и README: node scripts/shots/make.mjs [что…]
// Запускает сборщик, открывает настоящее приложение в Chrome и снимает его на всех языках и в двух темах.
// Что можно снять отдельно: stamp, scan, chain, translate, screens, phones, og, readme. Уточнить: язык (en, de…), light, dark.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { LANGS as ALL } from '../../src/i18n/list.ts';
import { LEAFLET } from './leaflet.mjs';
import { highlights, setup } from './readme.mjs';

const args = process.argv.slice(2);
const pick = (all) => { const some = all.filter((x) => args.includes(x)); return some.length ? some : all; };
const CODES = ALL.map(([code]) => code);
const LANGS = pick(CODES);
const THEMES = pick(['light', 'dark']);
const only = args.filter((a) => ![...CODES, 'light', 'dark'].includes(a));
const want = (name) => !only.length || only.includes(name);
const SITE = 'src/landing/img/';
const DOCS = 'docs/img/';
for (const d of [...LANGS.map((lang) => `${SITE}${lang}`), DOCS]) mkdirSync(d, { recursive: true });
const LOCALE = { en: 'en-US', de: 'de-DE', es: 'es-ES', fr: 'fr-FR', pt: 'pt-BR', ru: 'ru-RU' };

// Свой кэш, чтобы не мешать запущенному npm run dev
const server = await createServer({ cacheDir: 'node_modules/.vite-shots', server: { port: 5199, strictPort: false }, logLevel: 'error' });
await server.listen();
const site = server.resolvedUrls.local[0];
const url = `${site}app.html`;
const browser = await chromium.launch({ channel: 'chrome' });
// Первый заход собирает зависимости и перезагружает страницу: пусть это случится до съёмки
{
  const page = await browser.newPage();
  for (let calm = 0; calm < 2;) {
    await page.goto(url);
    calm = await page.evaluate(async () => { await import('/scripts/shots/scenes.ts'); await new Promise((r) => setTimeout(r, 1500)); return true; }).then(() => calm + 1, () => 0);
  }
  await page.close();
}

/** Словари распознавания и перевода качаем один раз: на частые одинаковые запросы jsDelivr перестаёт отвечать */
async function cached(route) {
  const at = path.join('node_modules/.cdn', new URL(route.request().url()).pathname);
  if (!existsSync(at)) {
    const r = await route.fetch();
    if (!r.ok()) return route.fulfill({ response: r });
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, await r.body());
  }
  return route.fulfill({ body: readFileSync(at), headers: { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' } });
}

async function open({ size = [1280, 800], theme = 'light', scale = 2, phone = false, lang = 'en' } = {}) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, colorScheme: theme, deviceScaleFactor: scale, isMobile: phone, hasTouch: phone, locale: LOCALE[lang] });
  await context.route('https://cdn.jsdelivr.net/**', cached);
  const page = await context.newPage();
  page.setDefaultTimeout(40_000);
  page.on('pageerror', (e) => console.log('Ошибка на странице:', e.message));
  await page.goto(url);
  await page.evaluate(async () => { window.S = await import('/scripts/shots/scenes.ts'); });
  await page.waitForFunction((code) => S.speaks() === code, lang);
  // Под нижней панелью у телефона полоска жестов: без неё углы снимка срезают подписи
  if (phone) await page.addStyleTag({ content: ':root { --dock: 74px !important; } .nav { padding-bottom: 18px !important; }' });
  return page;
}
/** Снимок сразу в WebP: PNG в четыре раза тяжелее */
async function shoot(page, file, quality = 0.82) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  await page.waitForFunction(() => [...document.querySelectorAll('.page canvas')].every((c) => {
    const r = c.getBoundingClientRect();
    return c.dataset.ready || r.bottom < 0 || r.top > innerHeight || !r.width;
  }));
  const png = await page.screenshot();
  const webp = await page.evaluate(async ([b64, q]) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0);
    return S.base64(new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: q })).arrayBuffer()));
  }, [png.toString('base64'), quality]);
  save(file, webp);
}
const save = (file, b64) => {
  const bytes = Buffer.from(b64, 'base64');
  writeFileSync(file, bytes);
  console.log(file, `${Math.round(bytes.length / 1024)} КБ`);
};
const each = (run) => Promise.all(LANGS.map(run));

/** Экраны программы: просмотр с пометками, а после него стол, страницы, сценарий и редактор с двумя документами */
async function screens(lang, theme, phone) {
  const look = phone ? { size: [390, 780], phone, theme, lang } : { theme, lang };
  const name = (what) => `${SITE}${lang}/${what}${phone ? '-phone' : ''}-${theme}.webp`;
  const reader = await open(look);
  await reader.evaluate(() => S.read());
  await reader.waitForFunction(() => document.querySelectorAll('.page canvas[data-ready]').length >= 1);
  await shoot(reader, name('viewer'));
  await reader.context().close();
  const page = await open(look);
  await page.evaluate(() => S.everything());
  await page.waitForFunction(() => document.querySelectorAll('.fsheet canvas[data-ready], .fsheet img').length >= 4);
  await shoot(page, name('home'));
  await page.evaluate(() => { location.hash = '/pages'; });
  await page.waitForFunction(() => document.querySelectorAll('.pagecard canvas[data-ready], .pcard canvas[data-ready], canvas[data-ready]').length >= 6);
  await page.waitForTimeout(900);
  await shoot(page, name('pages'));
  // Сценарий нужен только README, а он на двух языках
  if (!phone && ['en', 'ru'].includes(lang)) {
    await page.evaluate(() => { location.hash = '/scenarios/ready-scan'; });
    await page.waitForTimeout(1200);
    await shoot(page, name('workflow'));
  }
  await page.evaluate(async (phone) => { await S.pairOpen(); if (phone) S.rest(); }, phone);
  await page.waitForFunction(() => document.querySelectorAll('.page canvas[data-ready]').length >= 2);
  if (phone) { await page.evaluate(() => S.toStamps()); await page.waitForTimeout(600); }
  await shoot(page, name('editor'));
  await page.context().close();
}

const jobs = {
  stamp: () => each(async (lang) => {
    const page = await open({ scale: 1, lang });
    save(`${SITE}${lang}/stamp.webp`, await page.evaluate(() => S.stampWebp(720)));
  }),
  scan: () => each(async (lang) => {
    const page = await open({ scale: 1, lang });
    const r = await page.evaluate(() => S.recognized(2.2));
    save(`${SITE}${lang}/scan.webp`, r.webp);
    writeFileSync(`src/landing/scan.${lang}.json`, JSON.stringify({ width: r.width, height: r.height, words: r.words }));
    console.log('слов:', r.words.length, r.note);
  }),
  /** Настоящие размеры до и после сценария: из них собирается таблица на сайте */
  chain: () => each(async (lang) => {
    const page = await open({ scale: 1, lang });
    const list = await page.evaluate(() => S.chain());
    writeFileSync(`src/landing/chain.${lang}.json`, JSON.stringify(list, null, 1));
    console.log(lang, list.map((x) => `${x.name}: ${x.before} → ${x.after}, слов ${x.words}`).join('; '));
  }),
  /** Листок до и после переводчика. Читателю показываем чужой язык слева и его родной справа, перевод без правки */
  translate: () => each(async (lang) => {
    const from = lang === 'en' ? 'ru' : 'en';
    const sheet = await browser.newPage();
    await sheet.setContent(LEAFLET[from]);
    const pdf = await sheet.pdf({ preferCSSPageSize: true, printBackground: true });
    await sheet.close();
    const page = await open({ scale: 1, lang });
    const r = await page.evaluate(([b64, f, t]) => S.translated(b64, f, t), [pdf.toString('base64'), from, lang]);
    save(`${SITE}${lang}/leaflet-from.webp`, r.from);
    save(`${SITE}${lang}/leaflet-to.webp`, r.to);
    console.log(r.text, r.note);
  }),
  screens: () => Promise.all(LANGS.flatMap((l) => THEMES.map((t) => screens(l, t, false)))),
  phones: () => Promise.all(LANGS.flatMap((l) => THEMES.map((t) => screens(l, t, true)))),
  /** Картинка для ссылок: первый экран сайта без кнопок */
  og: () => each(async (lang) => {
    const context = await browser.newContext({ viewport: { width: 1200, height: 630 }, colorScheme: 'light', reducedMotion: 'reduce', locale: LOCALE[lang] });
    const page = await context.newPage();
    await page.goto(lang === 'en' ? site : `${site}${lang}/`);
    await page.addStyleTag({ content: `
      ::-webkit-scrollbar { display: none; }
      :root { --bar: 92px !important; }
      .bar nav, .bar-side, .do, .hint { display: none !important; }
      .bar-in { display: flex !important; justify-content: center; }
      .logo { font-size: 27px !important; gap: 13px !important; }
      .logo svg { width: 38px !important; height: 38px !important; }
      .hero { height: 630px; min-height: 0 !important; padding-top: 94px !important; --cm: 38px !important; }
      .hero h1 { font-size: 62px !important; }
      .hero .lead { font-size: 24px !important; margin-top: 14px !important; }
      .hero-work { margin-top: 34px !important; }` });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(900);
    writeFileSync(`public/og.${lang}.jpg`, await page.screenshot({ type: 'jpeg', quality: 88 }));
    console.log(`public/og.${lang}.jpg`);
  }),
  /** Картинки для README, а он на двух языках: полоса с числами, снимки программы со скруглёнными углами и окна установщика. Окна снимаются только в Windows, после node desktop/installer/build.mjs */
  readme: async () => {
    const two = LANGS.filter((lang) => lang === 'en' || lang === 'ru');
    const app = await open({ scale: 1 });
    const n = await app.evaluate(async () => {
      const [{ TOOLS }, { OCR_LANGS }, { MT_TO }, { BLENDS }] = await Promise.all(['tools/registry', 'services/langs', 'services/mt-langs', 'tools/blends'].map((x) => import(`/src/${x}.ts`)));
      return { tools: TOOLS.length, pdf: TOOLS.filter((x) => x.group !== 'image').length, ocr: OCR_LANGS.length, mt: MT_TO.length, blends: BLENDS.flatMap((g) => g.options).length };
    });
    console.log('числа из программы:', n);
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, deviceScaleFactor: 3 });
    const draw = async (name, html) => {
      const page = await context.newPage();
      await page.route(`${site}drawn`, (r) => r.fulfill({ contentType: 'text/html', body: html }));
      await page.goto(`${site}drawn`);
      await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]).then(() => 0));
      const png = await page.locator('main').screenshot({ omitBackground: true });
      save(`${DOCS}${name}.webp`, await app.evaluate(async (b64) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        c.getContext('2d').drawImage(bmp, 0, 0);
        return S.base64(new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: 0.9 })).arrayBuffer()));
      }, png.toString('base64')));
      await page.close();
    };
    const all = (run) => Promise.all(two.flatMap((l) => THEMES.flatMap((t) => [false, true].map((phone) => run(l, t, phone, `${l}-${t}${phone ? '-phone' : ''}`)))));
    await all((l, t, phone, name) => draw(`highlights-${name}`, highlights(l, t, phone, n)));
    for (const l of two) for (const t of THEMES) for (const x of ['viewer', 'editor', 'workflow', 'home']) {
      save(`${DOCS}${x}-${l}-${t}.webp`, await app.evaluate(async ([src, edge]) => {
        const bmp = await createImageBitmap(await (await fetch(src)).blob());
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const g = c.getContext('2d');
        // В README картинка шириной 860 точек, и размеры ниже считаны в них
        const k = bmp.width / 860;
        g.beginPath();
        g.roundRect(0, 0, bmp.width, bmp.height, 14 * k);
        g.clip();
        g.drawImage(bmp, 0, 0);
        g.lineWidth = 2 * k;
        g.strokeStyle = edge;
        g.stroke();
        return S.base64(new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: 0.9 })).arrayBuffer()));
      }, [`/${SITE}${l}/${x}-${t}.webp`, t === 'dark' ? 'rgb(255 255 255 / 0.16)' : 'rgb(0 0 0 / 0.1)']));
    }
    const exe = 'desktop/installer/bin/ListoSetup.exe';
    if (!existsSync(exe)) return console.log('Окон установщика нет: сначала node desktop/installer/build.mjs');
    const dir = mkdtempSync(path.join(tmpdir(), 'listo-shots-'));
    server.config.server.fs.allow.push(dir.replaceAll('\\', '/'));
    try {
      execFileSync(exe, ['shots', dir, '2', '', two.join()], { stdio: 'inherit' });
      await all((l, t, phone, name) => draw(`setup-${name}`, setup(l, t, phone, dir.replaceAll('\\', '/'))));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
};
for (const [k, run] of Object.entries(jobs)) if (want(k)) await run().catch((e) => { console.error(k, e.message); process.exitCode = 1; });
await browser.close();
await server.close();
