import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { wayFor } from '@/app/install';
import { mimeOf } from '@/core/kinds';
import { guessLang, LANGS, setLang, t } from '@/i18n';

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';

describe('как поставить сайт', () => {
  it.each([
    ['Chrome на Android', 'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Mobile Safari/537.36', false, false, 'menu'],
    ['Firefox на Android', 'Mozilla/5.0 (Android 16; Mobile; rv:147.0) Gecko/147.0 Firefox/147.0', false, false, 'menu'],
    ['Safari на iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1', false, true, 'share'],
    ['iPad, который называет себя Mac', `${SAFARI} Version/26.1 Safari/605.1.15`, false, true, 'share'],
    ['Safari на Mac', `${SAFARI} Version/26.1 Safari/605.1.15`, true, false, 'dock'],
    ['Safari 16: такого пункта там ещё нет', `${SAFARI} Version/16.6 Safari/605.1.15`, true, false, null],
    ['Chrome на Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36', true, false, null],
    ['Firefox на Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:147.0) Gecko/20100101 Firefox/147.0', false, false, null],
  ])('%s', (_, agent, mac, touch, way) => {
    expect(wayFor(agent, mac, touch)).toBe(way);
  });
});

it('тип файла узнаётся по имени', () => {
  expect(mimeOf('Договор.PDF')).toBe('application/pdf');
  expect(mimeOf('Смета.xlsx')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  expect(mimeOf('фото.jpeg')).toBe('image/jpeg');
  expect(mimeOf('без расширения')).toBe('application/octet-stream');
});

const CODES = LANGS.map(([code]) => code);
const manifest = (lang: string) => JSON.parse(readFileSync(`public/manifest${lang === 'en' ? '' : `.${lang}`}.webmanifest`, 'utf8')) as Record<string, unknown>;

it('описания сайта для браузеров на разных языках отличаются только словами', () => {
  const bare = (x: unknown): unknown => Array.isArray(x) ? x.map(bare) : x && typeof x === 'object'
    ? Object.fromEntries(Object.entries(x).filter(([k]) => !['name', 'short_name', 'description', 'label', 'lang'].includes(k)).map(([k, v]) => [k, bare(v)]))
    : typeof x === 'string' ? x.replace(/\.\w\w\.webp$/, '.webp') : x;
  const en = manifest('en');
  for (const lang of CODES) {
    const own = manifest(lang);
    expect(own.lang).toBe(lang);
    expect(bare(own), lang).toEqual(bare(en));
    expect(Object.keys(own)).toEqual(Object.keys(en));
    for (const { src } of own.screenshots as { src: string }[]) expect(src).toContain(`.${lang}.webp`);
  }
  expect(new Set(CODES.map((lang) => manifest(lang).description)).size).toBe(CODES.length);
});

describe('страница программы до того, как программа загрузилась', () => {
  afterEach(() => setLang('ru'));
  const code = /<script>([\s\S]*?)<\/script>/.exec(readFileSync('app.html', 'utf8'))![1]!;
  /** Выполняет первый скрипт страницы, как это сделал бы браузер с такими языками */
  const open = (languages: string[], saved: object = {}, listo?: { lang: string }) => {
    const link = { href: './manifest.webmanifest' }, root = { id: 'root', style: { cssText: '' }, innerHTML: '' };
    const document = { title: 'Listo: every tool for PDF', documentElement: { lang: 'en', dataset: {} }, querySelector: (s: string) => (s.startsWith('link') ? link : { content: '' }), getElementById: () => root, addEventListener() {} };
    const world: Record<string, unknown> = { document, navigator: { languages, userAgent: '' }, matchMedia: () => ({ matches: false }), localStorage: { getItem: () => JSON.stringify(saved), removeItem() {}, setItem() {} }, addEventListener() {} };
    world.window = Object.assign(world, listo ? { listo } : {});
    runInNewContext(code, world);
    return { lang: document.documentElement.lang, title: document.title, manifest: link.href, instead: (what: string) => { (world.instead as (what: string) => void)(what); return root.innerHTML; } };
  };

  it.each(CODES)('сразу говорит на своём языке: %s', async (lang) => {
    await setLang(lang);
    for (const page of [open([lang]), open(['ja'], { lang }), open(['ja'], {}, { lang })]) {
      expect(page.lang).toBe(lang);
      expect(page.title).toBe(t('Listo — все инструменты для PDF'));
      expect(page.manifest).toBe(`./manifest${lang === 'en' ? '' : `.${lang}`}.webmanifest`);
    }
    const page = open([lang]), en = open(['en']);
    expect(page.instead('old')).toContain(`href="./${lang === 'en' ? '' : `${lang}/`}#download"`);
    for (const what of ['old', 'lost']) {
      expect(page.instead(what)).toMatch(/<h1>[^<]{10,}<\/h1><p>[^<]{40,}<\/p>/);
      if (lang !== 'en') expect(page.instead(what)).not.toBe(en.instead(what));
    }
  });

  it('угадывает язык по тому же правилу, что программа', () => {
    for (const list of [['ru-RU'], ['de-AT', 'en'], ['en-US', 'ru'], ['en-US', 'de'], ['es-419'], ['ca-ES'], ['pt-PT'], ['fr-CA'], ['it-IT', 'fr'], ['ja'], [], ['kk-KZ'], ['EN-gb', 'BE']]) expect(open(list).lang, list.join()).toBe(guessLang(list));
    expect(open(['ru'], { lang: 'toString' }).lang).toBe('ru');
  });
});
