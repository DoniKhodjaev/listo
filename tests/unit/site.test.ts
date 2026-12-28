import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTHOR } from '@/author';
import { READING } from '@/landing/reading';
import { guessLang, LANGS, type Lang } from '@/i18n';
import { DE } from '@/i18n/de';
import { EN } from '@/i18n/en';
import { ES } from '@/i18n/es';
import { FR } from '@/i18n/fr';
import { PT } from '@/i18n/pt';
import { fill, forSearch, spoken, WORDS } from '@/landing/static';

const read = (name: string) => readFileSync(name, 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const data = read('privacy.html');
const site = { version: '9.8.7', repo: 'someone/listo', url: 'https://example.com/listo' };
const CODES = LANGS.map(([code]) => code);
const MORE = Object.keys(WORDS) as (keyof typeof WORDS)[];
const APP: Record<Exclude<Lang, 'ru'>, Record<string, string>> = { en: EN, de: DE, es: ES, fr: FR, pt: PT };
const folder = (lang: Lang) => (lang === 'en' ? '' : `${lang}/`);

describe('страница сайта', () => {
  it.each(CODES)('%s: все места заполнены, а для поисковиков есть описание программы и автор', (lang) => {
    const page = fill(html, site, lang);
    expect(page).not.toMatch(/\{\{|\[\[|\]\]|<!--\/?(ru|url|repo|no-repo|linkedin)-->/);
    const about = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(page)![1]!);
    expect(about).toMatchObject({ name: 'Listo', url: `https://example.com/listo/${folder(lang)}`, inLanguage: lang, softwareVersion: '9.8.7', author: { name: AUTHOR.name, url: AUTHOR.github } });
    expect(page).toContain(`<html lang="${lang}">`);
    expect(page).toContain(`<meta name="author" content="${AUTHOR.name}" />`);
    expect(page).toContain({ en: 'The author of Listo', de: 'hat Listo entwickelt', es: 'ha creado Listo', fr: 'a créé Listo', pt: 'criou o Listo', ru: 'Автор Listo' }[lang]);
    expect(page).toContain(`href="${AUTHOR.github}" rel="me noopener">GitHub</a>`);
    // Пока адреса LinkedIn нет, нет и пустой ссылки на него
    expect(page.includes('>LinkedIn</a>')).toBe(!!AUTHOR.linkedin);
    expect(about.author.sameAs).toBe(AUTHOR.linkedin || undefined);
  });

  it('у каждой фразы сайта есть перевод на все языки, а лишних в словарях нет', () => {
    const lost: string[] = [];
    for (const lang of MORE) {
      const asked = new Set<string>();
      for (const [page, name] of [[html, ''], [data, 'privacy.html']]) fill(page!, site, lang, name, asked);
      for (const key of asked) if (!WORDS[lang][key]) lost.push(`${lang}: нет перевода «${key}»`);
      for (const key of Object.keys(WORDS[lang])) if (!asked.has(key)) lost.push(`${lang}: лишнее «${key}»`);
    }
    expect(lost).toEqual([]);
  });

  it('переводы держат ту же разметку и те же места для подстановок, русских букв и прямых кавычек в них нет', () => {
    const marks = (s: string) => (s.replace(/&nbsp;/g, ' ').match(/<!--[^>]*-->|<\/?\w+|\{\{\w+\}\}|\{\d\}|https?:[^"]*?(?=[/"])/g) ?? []).sort();
    // Точка в «S. L.» и «Ltda.» стоит от сокращения, фраза на ней не кончается
    const ends = (s: string) => /[.!?…]$/.test(s) && !/(S\. L|Ltda)\.$/.test(s);
    const wrong: string[] = [];
    for (const lang of MORE) for (const [key, text] of Object.entries(WORDS[lang])) {
      if (JSON.stringify(marks(key)) !== JSON.stringify(marks(text))) wrong.push(`${lang}: разметка «${key}» → «${text}»`);
      if (/[а-яё]/i.test(text)) wrong.push(`${lang}: русские буквы «${text}»`);
      if (/["']/.test(text.replace(/<[^>]*>/g, ''))) wrong.push(`${lang}: прямая кавычка «${text}»`);
      if (/^\s|\s$| {2}/.test(text)) wrong.push(`${lang}: пробелы «${text}»`);
      // Последний знак: точка в конце должна быть и там, и там
      if (ends(key) !== ends(text)) wrong.push(`${lang}: конец «${key}» → «${text}»`);
    }
    expect(wrong).toEqual([]);
  });

  it.each(CODES)('%s: сказано, что готовится для Windows, Mac и телефонов, а на чужом сервере об этом ни слова', (lang) => {
    const next = (repo: string) => /<table class="next">([\s\S]*?)<\/table>/.exec(fill(html, { ...site, repo }, lang))?.[1];
    const rows = [...(next(site.repo) ?? '').matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]!.replace(/<[^>]*>|&nbsp;/g, ' ').replace(/\s+/g, ' ').trim());
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/^Windows .*Microsoft Store/);
    expect(rows[1]).toMatch(/^Mac .*Apple Developer Program.* 2027.* macOS .*iPhone/);
    expect(rows[2]).toMatch(/^iPhone \S+ Android .*2027.* 2\.0/);
    // Без адреса репозитория нет и ссылок на файлы, а в магазины программу отдаёт только её автор
    expect(next('')).toBeUndefined();
  });

  it.each(CODES)('%s: страница знает себя на всех языках, и меню ведёт на ту же страницу', (lang) => {
    for (const [page, name] of [[html, ''], [data, 'privacy.html']] as const) {
      const out = fill(page, site, lang, name);
      expect(out).toContain(`<link rel="canonical" href="https://example.com/listo/${folder(lang)}${name}" />`);
      const also = [...out.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)" \/>/g)].map((m) => [m[1], m[2]]);
      expect(also).toEqual([...CODES.map((code) => [code, `https://example.com/listo/${folder(code)}${name}`]), ['x-default', `https://example.com/listo/${name}`]]);
      const up = lang === 'en' ? './' : '../';
      for (const [code, title] of LANGS) {
        const link = `<a href="${up}${folder(code)}${name}" lang="${code}" hreflang="${code}" data-lang="${code}"${code === lang ? ' aria-current="true"' : ''}>${title}</a>`;
        expect(out.split(link).length - 1, `${name} ${code}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('до первой отрисовки сайт выбирает тот же язык, что и программа', () => {
    const early = (page: Lang, languages: string[], chosen?: string) => {
      const script = /<script>([\s\S]*?)<\/script>/.exec(fill(data, site, page, 'privacy.html'))![1]!;
      const root = { lang: page as string, classList: { add() {} }, dataset: {} };
      const store = { getItem: (k: string) => (k === 'listo.settings' && chosen ? JSON.stringify({ lang: chosen }) : null), setItem() {}, removeItem() {} };
      let gone = '';
      new Function('document', 'localStorage', 'navigator', 'location', 'matchMedia', script)({ documentElement: root, addEventListener() {} }, store, { languages }, { hash: '#x', replace: (to: string) => { gone = to; } }, () => ({ matches: false }));
      return gone;
    };
    for (const list of [['en-US'], ['de-AT', 'en'], ['es-MX'], ['fr'], ['pt-PT', 'es'], ['ru-RU'], ['en-US', 'ru'], ['uk', 'en'], ['kk-KZ'], ['ca', 'en'], ['ja', 'de'], ['zh-CN']]) {
      const to = guessLang(list);
      expect(early('en', list), list.join()).toBe(to === 'en' ? '' : `./${to}/privacy.html#x`);
      // Кто пришёл по ссылке на свой язык, на нём и остаётся
      expect(early('fr', list), list.join()).toBe('');
    }
    // Выбор человека сильнее и браузера, и ссылки
    expect(early('en', ['de'], 'es')).toBe('./es/privacy.html#x');
    expect(early('de', ['de'], 'en')).toBe('../privacy.html#x');
    expect(early('de', ['de'], 'pt')).toBe('../pt/privacy.html#x');
    expect(early('de', ['fr'], 'de')).toBe('');
    // Языка, которого на сайте нет, в настройках быть не должно, но и он никуда не уводит
    expect(early('en', ['en'], 'xx')).toBe('');
  });

  it('фразы, которые страница говорит сама, лежат в ней на её языке', () => {
    const script = read('src/landing/main.ts');
    const asked = [...script.matchAll(/\bsay\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]!.replace(/\\(.)/g, '$1'));
    expect(asked.length).toBeGreaterThan(8);
    expect([...new Set(asked)].sort()).toEqual([...spoken].sort());
    for (const lang of CODES) {
      const said = JSON.parse(/<script type="application\/json" id="said">([\s\S]*?)<\/script>/.exec(fill(html, site, lang))![1]!) as Record<string, string>;
      expect(Object.keys(said).sort(), lang).toEqual(lang === 'en' ? [] : [...spoken].sort());
    }
  });

  it.each(CODES)('%s: лист для маркера разбит на предложения, и всё, что обещано, на нём отмечено', (lang) => {
    const page = fill(html, site, lang);
    const sheet = /<div[^>]*id="read-sheet"[^>]*>([\s\S]*?)<\/div>/.exec(page)![1]!;
    expect(sheet.match(/role="option"/g)).toHaveLength(7);
    const words = [...sheet.matchAll(/<i([^>]*)>([^<]*)<\/i>/g)];
    for (const [text, look] of Object.entries(READING[lang].marks)) {
      const by = look.startsWith('#') ? `--mark:${look}` : `class="${look}"`;
      expect(words.filter((w) => w[1]!.replace(/: /g, ':').includes(by)).map((w) => w[2]).join('').replace(/&nbsp;| /g, ' ')).toContain(text);
    }
    expect(Object.keys(READING[lang].marks)).toContain(READING[lang].about);
  });

  it('без адреса сайта и репозитория ссылок на них нет', () => {
    const page = fill(html, { version: '9.8.7' }, 'en');
    expect(page).not.toMatch(/ld\+json|rel="canonical"|<!--\/?(ru|url|repo|no-repo|linkedin)-->/);
    expect(page).not.toMatch(/github\.com\/[^"/]+\/listo/i);
  });

  it.each(CODES)('%s: страница о данных заполнена, а сайт ведёт на неё', (lang) => {
    expect(fill(data, site, lang, 'privacy.html')).not.toMatch(/\{\{|\[\[|\]\]|<!--\/?(ru|url|repo|no-repo|linkedin)-->/);
    expect(fill(html, site, lang)).toContain('href="./privacy.html"');
  });

  it.each(CODES)('%s: страница о данных называет всех, к кому Listo обращается через интернет', (lang) => {
    const page = fill(data, site, lang, 'privacy.html');
    // Чужие адреса, куда программе разрешено ходить, перечислены в её правилах безопасности
    const allowed = /"connect-src ([^"]*)"/.exec(read('desktop/files.mjs'))![1]!.match(/https?:\/\/\S+/g);
    expect(allowed).toEqual(['https://cdn.jsdelivr.net', 'http://127.0.0.1:11434']);
    for (const name of ['jsDelivr', 'Ollama', 'GitHub']) expect(page).toContain(name);
    // Кнопки названы так же, как в программе
    const [open, close] = { ru: '«»', en: '“”', de: '„“', es: '“”', fr: '«»', pt: '“”' }[lang].split('');
    const flat = page.replace(/&nbsp;|\u00a0/g, ' ');
    for (const name of ['Стереть всё', 'Сообщать о новых версиях', 'Обновить']) {
      const word = lang === 'ru' ? name : APP[lang][name]!;
      expect(flat).toContain(lang === 'fr' ? `« ${word} »` : `${open}${word}${close}`);
    }
  });

  it.each(CODES)('%s: ролик стоит на главной странице и находится из любой папки', (lang) => {
    const page = fill(html, site, lang);
    const root = lang === 'en' ? './' : '../';
    expect(page).toContain(`href="${root}film/listo.mp4" data-upright="${root}film/listo-phone.mp4"`);
  });

  it('карта сайта знает все страницы, а robots.txt есть только в корне домена', () => {
    const own = forSearch('https://example.com');
    expect([...own['sitemap.xml']!.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])).toEqual(['', 'privacy.html'].flatMap((name) => CODES.map((code) => `https://example.com/${folder(code)}${name}`)));
    expect(own['sitemap.xml']!.match(/hreflang="ru" href="https:\/\/example\.com\/ru\/"/g)).toHaveLength(CODES.length);
    expect(own['robots.txt']).toContain('Sitemap: https://example.com/sitemap.xml');
    const deep = forSearch('https://example.com/listo/');
    expect(deep['sitemap.xml']).toContain('<loc>https://example.com/listo/de/</loc>');
    expect(deep).not.toHaveProperty(['robots.txt']);
  });

  it('адреса автора настоящие', () => {
    expect(AUTHOR.github).toMatch(/^https:\/\/github\.com\/[\w-]+$/);
    // Без кода страны в начале: адрес один для всех
    if (AUTHOR.linkedin) expect(AUTHOR.linkedin).toMatch(/^https:\/\/linkedin\.com\/in\/[^/?#\s]+$/);
  });
});
