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
import { fill, forSearch, spoken, WORDS, type Site } from '@/landing/static';
import { TOOLS } from '@/tools/registry';

const read = (name: string) => readFileSync(name, 'utf8').replace(/\r\n/g, '\n');
/** Страницы сайта кроме главной */
const PAGES = ['help.html', 'security.html', 'privacy.html', 'terms.html'];
const text = (name = '') => read(name || 'index.html');
const html = text();
const data = text('privacy.html');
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
      for (const name of ['', ...PAGES]) fill(text(name), site, lang, name, asked);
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

  it.each(CODES)('%s: на первом экране сказано, что делает программа, а число инструментов считает их все', (lang) => {
    const page = fill(html, site, lang);
    const flat = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&nbsp;|\u00a0/g, ' ').trim();
    const inside = (from: string, to: string) => page.slice(page.indexOf(from), page.indexOf(to, page.indexOf(from)));
    const hero = inside('<section class="hero">', '</section>');
    const [head, lead] = [/<h1>([\s\S]*?)<\/h1>/.exec(hero)![1]!, /<p class="lead">([\s\S]*?)<\/p>/.exec(hero)![1]!].map(flat);
    // Правка, перевод и подпись названы сразу, и сразу сказано, что загружать файл не нужно
    expect(head).toMatch({ ru: /^Правьте, переводите и подписывайте PDF.*не загружая$/, en: /^Edit, translate and sign.*without uploading/, de: /bearbeiten, übersetzen und unterschreiben.*ohne.*hochzuladen$/, es: /^Edita, traduce y firma.*sin subirlos/, fr: /^Modifiez, traduisez et signez.*sans/, pt: /^Edite, traduza e assine.*sem enviá-los/ }[lang]);
    expect(lead).toMatch({ ru: /^Listo распознаёт сканы.*без регистрации\.$/, en: /^Listo reads scans.*no account needed\.$/, de: /^Listo liest Scans.*ohne Konto\.$/, es: /^Listo lee.*sin registro\.$/, fr: /^Listo lit.*sans compte\.$/, pt: /^O Listo lê.*sem cadastro\.$/ }[lang]);
    // Сколько инструментов, столько и строк в указателе ниже, и ссылка под кнопками ведёт к нему
    const counts = [...flat(page).matchAll(/(\d+) (?:инструмент|tools|Werkzeuge|herramientas|outils|ferramentas)/g)].map((m) => +m[1]!);
    expect(counts).toEqual([TOOLS.length, TOOLS.length]);
    expect(flat(/<a [^>]*href="#tools">([\s\S]*?)<\/a>/.exec(hero)![1]!)).toContain(String(TOOLS.length));
    expect(inside('id="tools-all"', '</section>').match(/#\/t\//g)).toHaveLength(TOOLS.length);
    // Для чего он и чего он не делает с файлом
    const about = flat(inside('<div class="tools-head">', '</div>'));
    expect(about).toMatch({ ru: /договоров, счетов, сканов/, en: /contracts, invoices, scans/, de: /Verträge, Rechnungen, Scans/, es: /contratos, facturas, escaneos/, fr: /contrats, factures, scans/, pt: /contratos, faturas, digitalizações/ }[lang]);
    expect(about).toMatch({ ru: /водяных знаков/, en: /watermark/, de: /Wasserzeichen/, es: /marcas de agua/, fr: /filigrane/, pt: /marca-d’água/ }[lang]);
  });

  it.each(CODES)('%s: название и описание для поиска помещаются целиком', (lang) => {
    const page = fill(html, site, lang).replace(/&nbsp;|\u00a0/g, ' ');
    const [title, about] = [/<title>(.*?)<\/title>/.exec(page)![1]!, /<meta name="description" content="(.*?)" \/>/.exec(page)![1]!];
    expect(title).toMatch(/^Listo ?: /);
    // Дальше поисковики обычно обрезают
    expect(title.length, title).toBeLessThanOrEqual(60);
    expect(about.length, about).toBeLessThanOrEqual(160);
    // В карточке ссылки стоят те же слова
    expect(page).toContain(`<meta property="og:title" content="${title}" />`);
    expect(page).toContain(`<meta property="og:description" content="${about}" />`);
  });

  it.each(CODES)('%s: сказано, чем Listo отличается от похожих программ и когда лучше взять другую', (lang) => {
    const part = /<section class="limits" id="differs">([\s\S]*?)<\/section>/.exec(fill(html, site, lang))![1]!.replace(/&nbsp;|\u00a0/g, ' ');
    const rows = [...part.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map((m) => [m[1]!, m[2]!] as const);
    expect(rows).toHaveLength(4);
    expect(rows[0]![0]).toMatch(/iLovePDF .*Smallpdf/);
    expect(rows[1]![0]).toMatch(/BentoPDF .*KillerPDF/);
    // Общий сервер для команды и приложение для телефона есть у других, и об этом сказано прямо
    expect(rows[2]!.join(' ')).toMatch(/Stirling[\s\S]*API/);
    expect(rows[3]![1]).toMatch(/iLovePDF .*PDFgear .*Listo/);
    // Чужие программы меняются, поэтому стоит дата, на которую сравнивали
    expect(/<p class="aside">(.*?)<\/p>/.exec(part)![1]).toMatch(/28.*2026/);
    expect(part).not.toMatch(/единственн|уникальн|\b(?:the only|einzige|(?:el|la|o|a) únic[oa]|les? seuls?|la seule)\b/i);
  });

  it.each(CODES)('%s: сказано, что готовится для Windows, Mac и телефонов, а на чужом сервере об этом ни слова', (lang) => {
    const next = (repo: string) => /<table class="next">([\s\S]*?)<\/table>/.exec(fill(html, { ...site, repo }, lang))?.[1];
    const rows = [...(next(site.repo) ?? '').matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]!.replace(/<[^>]*>|&nbsp;/g, ' ').replace(/\s+/g, ' ').trim());
    expect(rows).toHaveLength(3);
    // «Listo» в магазине занято: человек должен знать, под каким именем его там искать
    expect(rows[0]).toMatch(/^Windows .*Microsoft Store .*Listo .*OpenListo/);
    expect(rows[1]).toMatch(/^Mac .*Apple Developer Program.* 2027.* macOS .*iPhone/);
    expect(rows[2]).toMatch(/^iPhone \S+ Android .*2027.* 2\.0/);
    // Без адреса репозитория нет и ссылок на файлы, а в магазины программу отдаёт только её автор
    expect(next('')).toBeUndefined();
  });

  it.each(CODES)('%s: страница знает себя на всех языках, и меню ведёт на ту же страницу', (lang) => {
    for (const name of ['', ...PAGES]) {
      const out = fill(text(name), site, lang, name);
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

  it.each(CODES)('%s: внизу любой страницы стоят ссылки на все остальные, и ни одна не ведёт в никуда', (lang) => {
    const filled = Object.fromEntries(['', ...PAGES].map((name) => [name, fill(text(name), site, lang, name)]));
    const at = `/${folder(lang)}`;
    for (const [name, page] of Object.entries(filled)) {
      expect(page, name).not.toMatch(/\{\{|\[\[|\]\]|<!--\/?(ru|url|repo|no-repo|linkedin)-->/);
      const foot = /<footer[\s\S]*<\/footer>/.exec(page)![0];
      for (const other of PAGES) expect(foot, name).toContain(`href="./${other}"`);
      for (const [, href] of page.matchAll(/<a [^>]*href="([^"]+)"/g)) {
        if (/^https:\/\//.test(href!)) continue;
        const to = new URL(href!, `http://x${at}${name}`);
        const [, home, file] = /^(\/(?:\w\w\/)?)(.*)$/.exec(to.pathname)!;
        expect(['', ...PAGES, 'app.html', 'licenses.txt', 'film/listo.mp4'], `${name}: ${href}`).toContain(file);
        // Место на странице тоже должно найтись. У программы после решётки её собственный адрес, и инструмент в нём настоящий
        if (to.hash && home === at && file !== 'app.html') expect(filled[file!], `${name}: ${href}`).toContain(`id="${to.hash.slice(1)}"`);
        if (to.hash.startsWith('#/t/')) expect(TOOLS.map((x) => x.id), `${name}: ${href}`).toContain(to.hash.slice(4));
      }
    }
  });

  it.each(CODES)('%s: кнопки и инструменты названы на страницах так же, как в программе', (lang) => {
    const names: Record<string, string[]> = {
      'help.html': ['Взять образец', 'Обновить', 'Стереть всё', 'О программе', 'Распознать текст', 'Документ Word', 'Для мелкого текста', 'Сколько файлов обрабатывать сразу', 'Снять пароль', 'Починить'],
      'security.html': ['Поставить пароль', 'Скрыть данные', 'Закрасить', 'Очистить от скрытого', 'Контрольная сумма', 'Обновить'],
      'privacy.html': ['Стереть всё', 'Сообщать о новых версиях', 'Обновить'],
    };
    const [open, close] = { ru: '«»', en: '“”', de: '„“', es: '“”', fr: '«»', pt: '“”' }[lang].split('');
    for (const [page, list] of Object.entries(names)) {
      const flat = fill(text(page), site, lang, page).replace(/&nbsp;|\u00a0/g, ' ');
      for (const name of list) {
        const word = lang === 'ru' ? name : APP[lang][name]!;
        expect(flat, page).toContain(lang === 'fr' ? `« ${word} »` : `${open}${word}${close}`);
      }
    }
  });

  it.each(CODES)('%s: помощь не расходится с программой в числах, а безопасность обещает то, что есть в коде', (lang) => {
    const page = (name: string) => fill(text(name), site, lang, name).replace(/&nbsp;|\u00a0/g, ' ');
    // Самые старые браузеры называет сама программа, когда не может открыться
    const old = /подойдут Chrome и Edge с версии (\d+), Firefox с версии (\d+), Safari с версии ([\d.]+)/i.exec(read('app.html'))!.slice(1);
    for (const version of old) expect(page('help.html')).toMatch(new RegExp(`(?<![\\d.])${version.replace('.', '\\.')}(?![\\d])`));
    const limit = /f\.bytes\.length < (\d+)e6/.exec(read('src/app/desk.ts'))![1];
    expect(page('help.html')).toMatch(new RegExp(`${limit} (МБ|MB|Mo)`));
    expect(read('desktop/phone.mjs')).toContain("createCipheriv('aes-256-gcm'");
    expect(read('src/tools/registry.ts')).toMatch(/allowAssemble: true, algorithm: 'aes256' \}/);
    expect(page('security.html').match(/AES-256/g)).toHaveLength(2);
    expect(read('desktop/update.mjs')).toContain("createHash('sha256')");
    expect(page('security.html')).toContain('SHA-256');
  });

  // Сюда посылает описание в Microsoft Store. Правило 11.16 требует, чтобы на неуместный ответ ИИ можно было пожаловаться автору
  it.each(CODES)('%s: помощь говорит, куда написать о неуместном ответе ИИ', (lang) => {
    const page = fill(text('help.html'), site, lang, 'help.html').replace(/&nbsp;|\u00a0/g, ' ');
    const report = {
      ru: /ИИ[\s\S]*неуместн[\s\S]*напишите автору/, en: /AI[\s\S]*inappropriate[\s\S]*write to the author/, es: /IA[\s\S]*inapropiada[\s\S]*escribe al autor/,
      de: /KI[\s\S]*unangemessen[\s\S]*schreiben Sie dem Autor/, fr: /IA[\s\S]*inappropriée[\s\S]*écrivez à l’auteur/, pt: /IA[\s\S]*inadequada[\s\S]*escreva ao autor/,
    }[lang];
    const [, ...questions] = page.split('<dt>').map((x) => x.split('</dd>')[0]!);
    expect(questions.filter((x) => report.test(x))).toHaveLength(1);
    expect(/<h2>[\s\S]*<\/main>/.exec(page)![0]).toContain(`href="https://github.com/${site.repo}/issues"`);
  });

  it('без репозитория страницы не зовут ни за файлами, ни в Issues, которых нет', () => {
    for (const name of PAGES) expect(fill(text(name), { version: '9.8.7' }, 'ru', name), name).not.toMatch(/\/releases|\/issues|\/actions|\/blob\/|\/security\//);
  });

  it.each(CODES)('%s: об уязвимости страница зовёт писать в закрытую форму, а не туда, где прочитают все', (lang) => {
    const advice = (more: Partial<Site>) => {
      const [main] = fill(text('security.html'), { ...site, ...more }, lang, 'security.html').split('</main>');
      return main!.slice(main!.lastIndexOf('<h2'));
    };
    const here = advice({});
    expect(here).toContain(`href="https://github.com/${site.repo}/security/advisories/new"`);
    expect(here).not.toContain('/issues');
    // Для формы нужен аккаунт GitHub, поэтому остаётся и второй путь. На чужом сервере он один
    expect(here).toContain(`href="${AUTHOR.linkedin}"`);
    expect(advice({ repo: undefined })).toContain(`href="${AUTHOR.linkedin}"`);
    expect(advice({ repo: undefined })).not.toMatch(/GitHub/i);
  });

  it('вместо неверного адреса сайт показывает свою страницу на любом языке, и поисковикам она не нужна', () => {
    const page = fill(text('404.html'), site, 'en', '404.html');
    expect(page).not.toMatch(/\{\{|<!--\/?(url|repo)-->/);
    // Адрес мог быть сколь угодно глубоким, поэтому все ссылки считаются от корня сайта
    expect(page).toContain('<base href="https://example.com/listo/" />');
    expect(page).toContain('<meta name="robots" content="noindex" />');
    const blocks = [...page.matchAll(/<div lang="(\w\w)">([\s\S]*?)<\/div>/g)].map((m) => [m[1]!, m[2]!] as const);
    expect(blocks.map(([lang]) => lang)).toEqual(CODES);
    for (const [lang, block] of blocks) {
      expect(block).toMatch(/<h1>[^<]{8,}<\/h1>/);
      const home = `./${folder(lang as Lang)}`;
      expect([...block.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([home, './app.html', `${home}help.html`]);
    }
    expect(forSearch('https://example.com')['sitemap.xml']).not.toContain('404');
  });

  it('страниц сайта внутри программы нет', () => {
    const out = /'!dist\/\{([\w,]+)\}\.html'/.exec(read('electron-builder.yml'))?.[1]!.split(',') ?? [];
    expect(out.map((x) => `${x}.html`).sort()).toEqual(['index.html', '404.html', ...PAGES].sort());
  });

  it.each(CODES)('%s: страница о данных называет всех, к кому Listo обращается через интернет', (lang) => {
    const page = fill(data, site, lang, 'privacy.html');
    // Чужие адреса, куда программе разрешено ходить, перечислены в её правилах безопасности
    const allowed = /"connect-src ([^"]*)"/.exec(read('desktop/files.mjs'))![1]!.match(/https?:\/\/\S+/g);
    expect(allowed).toEqual(['https://cdn.jsdelivr.net', 'http://127.0.0.1:11434']);
    for (const name of ['jsDelivr', 'Ollama', 'GitHub']) expect(page).toContain(name);
  });

  it.each(CODES)('%s: ролик стоит на главной странице и находится из любой папки', (lang) => {
    const page = fill(html, site, lang);
    const root = lang === 'en' ? './' : '../';
    expect(page).toContain(`href="${root}film/listo.mp4" data-upright="${root}film/listo-phone.mp4"`);
  });

  it('iPhone не делает из ИНН и телефонов договора-образца ссылки для звонка', () => {
    expect(html).toContain('<meta name="format-detection" content="telephone=no" />');
  });

  it('карта сайта знает все страницы, а robots.txt есть только в корне домена', () => {
    const own = forSearch('https://example.com');
    expect([...own['sitemap.xml']!.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])).toEqual(['', ...PAGES].flatMap((name) => CODES.map((code) => `https://example.com/${folder(code)}${name}`)));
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
