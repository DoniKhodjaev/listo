// Списки на сайте собираются из тех же данных, что и сама программа: число инструментов и лицензии не разойдутся с правдой.
import { ENGINES } from '@/app/engines';
import { SAMPLES } from '@/app/samples';
import { AUTHOR } from '@/author';
import { SIGNATURES } from '../../scripts/shots/signature';
import { strokeOutline } from '@/core/shapes';
import { LANGS, NEAR, setLang, solid, type Lang } from '@/i18n';
import { OCR_LANGS } from '@/services/langs';
import { MT_FROM, MT_TO, within } from '@/services/mt-langs';
import { BLENDS } from '@/tools/blends';
import { PLACES, TOOLS, toolById } from '@/tools/registry';
import { GROUPS } from '@/tools/types';
import { MARKERS } from '@/ui/colors';
import { pictogramArt } from '@/ui/pictograms';
import eraser from '@phosphor-icons/core/regular/eraser.svg?raw';
import highlighter from '@phosphor-icons/core/regular/highlighter.svg?raw';
import strike from '@phosphor-icons/core/regular/text-strikethrough.svg?raw';
import underline from '@phosphor-icons/core/regular/text-underline.svg?raw';
import bar from './bar.html?raw';
import early from './early.html?raw';
import foot from './foot.html?raw';
import head from './head.html?raw';
import { PAGES } from './pages';
import { READING } from './reading';
import { SAID } from './said';
import { DE } from './words/de';
import { ES } from './words/es';
import { FR } from './words/fr';
import { PT } from './words/pt';

/** Английский и русский тексты стоят прямо в страницах, остальные языки в словарях, где ключом служит английский */
export const WORDS: Record<Exclude<Lang, 'en' | 'ru'>, Record<string, string>> = { de: solid(DE, 'de'), es: solid(ES, 'es'), fr: solid(FR, 'fr'), pt: PT };
export const spoken = Object.keys(SAID);

type Say = (en: string, ru: string) => string;
/** Слова на одном языке. Что спрашивали, помнит: по этому списку видно, чего словарю не хватает */
const speak = (lang: Lang, asked: Set<string>): Say => (en, ru) => {
  if (lang === 'en' || lang === 'ru') return lang === 'ru' ? ru : en;
  asked.add(en);
  return WORDS[lang][en] ?? en;
};
/** Папка, в которой лежит сайт на этом языке. Английский в корне. */
const folder = (lang: Lang) => (lang === 'en' ? '' : `${lang}/`);

/** Снято самой программой: npm run shots chain scan */
interface Chain { before: number; after: number; words: number }
const chains = import.meta.glob<Chain[]>('./chain.*.json', { eager: true, import: 'default' });
const scans = import.meta.glob<{ words: unknown[] }>('./scan.*.json', { eager: true, import: 'default' });

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const picto = (id: string) => `<span class="tile"><svg class="picto" viewBox="0 0 32 32" aria-hidden="true">${pictogramArt(id)}</svg></span>`;

const row = (app: string, w: Say, e: { id: string; title: string; lead: string; words?: string; desktop?: boolean }, href: string) =>
  `<li><a href="${app}${href}" data-words="${esc(e.words ?? '')}" data-lead="${esc(e.lead)}">${picto(e.id)}<span>${esc(e.title)}${e.desktop ? ` <small>${w('in the app', 'в программе')}</small>` : ''}</span></a></li>`;

// На телефоне разделы свёрнуты и показывают число инструментов, на широком экране всегда открыты
const group = (id: string, title: string, rows: string[]) =>
  `<details open style="--tile: var(--t-${id})"><summary><h3>${title}</h3><span>${rows.length}</span></summary><ul>${rows.join('')}</ul></details>`;
const tools = (app: string, w: Say) => GROUPS.map(([id, title]) => group(id, title, [
  ...(id === 'flow' ? PLACES.map((p) => row(app, w, p, p.href)) : []),
  ...TOOLS.filter((x) => x.group === id).map((x) => row(app, w, x, `#/t/${x.id}`)),
])).join('');

const engines = () => ENGINES.map((e) => `<tr><th scope="row"><a href="${e.url}" rel="noreferrer">${esc(e.name)}</a></th><td>${esc(e.what)}</td><td>${esc(e.license)}</td></tr>`).join('');

/** Подпись одним контуром: вес меньше, чем у картинки, и резкость при любом размере */
const signature = (k: keyof typeof SIGNATURES) =>
  `<svg class="sig ${k}" viewBox="0 0 300 124" aria-hidden="true"><path fill="#2b3fa8" d="${SIGNATURES[k].map((s) => strokeOutline(s, 3.1, false)).join('')}"/></svg>`;

/** Стороны договора-образца: поставщик и покупатель */
const people = (w: Say) => [w('Grace Linden', 'А. С. Петрова'), w('Thomas Reed', 'М. Ю. Орлов')] as const;
const stampSrc = (lang: Lang) => `/src/landing/img/${lang}/stamp.webp`;

/** Последний лист договора-образца из программы: обе подписи и место для печати */
function contract(lang: Lang, w: Say): string {
  const { html } = SAMPLES[lang];
  const [first, second] = people(w);
  const seal = w('Seal', 'М.П.');
  const spot = (more = '') => `<span class="mp">${seal}${more}</span>`;
  let seals = 0;
  return html.slice(html.indexOf('<h2>5. '))
    .replace(`______________ / ${first}`, `<span class="line">${signature('anna')}______________</span> / ${first}`)
    .replace(`______________ / ${second}`, `<span class="line">${signature('mikhail')}______________</span> / ${second}`)
    .replaceAll(`<br>${seal}`, () => `<br>${spot(seals++ ? '' : `<img class="imprint first" data-first src="${stampSrc(lang)}" width="720" height="720" alt="">`)}`);
}

/** Акт с двумя местами для подписи: так файл видит тот, кого попросили подписать */
const INKS = ['anna', 'mikhail'] as const;
function note(w: Say): string {
  const names = people(w);
  const spot = w('Signature', 'Подпись');
  const side = (i: 0 | 1, title: string) => `<div><b>${title}</b><p><span class="line">______________<button type="button" class="spot" aria-pressed="${!i}" aria-label="${spot}, ${names[i]}"><span>${spot}</span>${signature(INKS[i])}</button></span> / ${names[i]}</p></div>`;
  const text = [
    w('Linden Paper Workshop Ltd has handed over, and Thomas Reed, trading as Reed Bindery, has accepted the goods under Supply Agreement No. 18.', 'ООО «Мастерская „Лист“» передало, а ИП Орлов М. Ю. принял товар по Договору поставки № 18.'),
    w('Neither party has any claims against the other.', 'Стороны претензий друг к другу не имеют.'),
  ];
  return `<p class="title">${w('Delivery Note', 'Акт приёма-передачи')}</p>${text.map((p) => `<p>${p}</p>`).join('')}<div class="hands">${side(0, w('Handed over by', 'Сдал'))}${side(1, w('Accepted by', 'Принял'))}</div>`;
}
const signers = (w: Say) => people(w).map((name, i) => `<li>${name}<span>${i ? w('waiting', SAID.waiting) : w('signed', SAID.signed)}</span></li>`).join('');

/** Пункты 2 и 3 договора-образца для маркера. Каждое слово и каждый пробел отдельно: пометка ложится ровно от слова до слова. */
function reading(lang: Lang): string {
  const { html } = SAMPLES[lang];
  const part = html.slice(html.indexOf('<h2>2. '), html.indexOf('<h2>4. '));
  return [...part.matchAll(/<(h2|p)[^>]*>(.*?)<\/\1>/gs)].map(([, tag, text]) => {
    const marks = Object.entries(READING[lang].marks).map(([words, look]) => ({ from: text!.indexOf(words), length: words.length, look })).filter((m) => m.from >= 0);
    let at = 0;
    const cell = (word: string) => {
      const look = marks.find((m) => at >= m.from && at < m.from + m.length)?.look;
      at += word.length;
      // «E-Mail» не рвём по дефису. Строка переносится по пробелам, они в своих клетках
      const style = [look?.startsWith('#') && `--mark:${look}`, word.includes('-') && 'white-space:nowrap'].filter(Boolean).join(';');
      return `<i${style && ` style="${style}"`}${look && !look.startsWith('#') ? ` class="${look}"` : ''}>${word}</i>`;
    };
    const cells = (words: string) => words.split(/( )/).filter(Boolean).map(cell).join('');
    // Предложение кончается перед заглавной буквой, но не после номера пункта и не после «г.» или «ул.»
    const lines = text!.split(/(?<!^[\d.]+|(?:^|[ ,])\p{Ll}{1,3}\.)(?<=[.!?])( )(?=\p{Lu})/u);
    return `<p role="presentation"${tag === 'h2' ? ' class="title"' : ''}>${lines.map((x) => (x === ' ' ? cell(x) : `<span role="option" aria-selected="false" tabindex="-1">${cells(x)}</span>`)).join('')}</p>`;
  }).join('');
}
const talk = (lang: Lang, w: Say) => READING[lang].talk.map((text, i) => `<li><b>${people(w)[1 - i]}</b><p>${text}</p></li>`).join('');
/** Инструменты и цвета те же, что в просмотре */
const MARK_ICONS = { highlight: highlighter, underline, strike, erase: eraser };
const markers = (w: Say) => {
  const names = { highlight: w('Highlighter', 'Маркер'), underline: w('Underline', 'Подчеркнуть'), strike: w('Strike out', 'Зачеркнуть'), erase: w('Eraser', 'Ластик') };
  const colors = [w('Yellow', 'Жёлтый'), w('Green', 'Зелёный'), w('Blue', 'Голубой'), w('Pink', 'Розовый'), w('Orange', 'Оранжевый')];
  const tool = (Object.keys(MARK_ICONS) as (keyof typeof MARK_ICONS)[]).map((k, i) => `<label title="${names[k]}"><input type="radio" name="tool" value="${k}"${i ? '' : ' checked'} aria-label="${names[k]}" /><span>${MARK_ICONS[k].replace('<svg', '<svg aria-hidden="true"')}</span></label>`).join('');
  const color = MARKERS.map((c, i) => `<label title="${colors[i]}"><input type="radio" name="color" value="${c}"${i ? '' : ' checked'} aria-label="${colors[i]}" /><span style="--dot:${c}"></span></label>`).join('');
  return `<fieldset><legend class="sr">${w('What to mark with', 'Чем отмечать')}</legend>${tool}</fieldset><fieldset><legend class="sr">${w('Highlighter color', 'Цвет маркера')}</legend>${color}</fieldset>`;
};

/** Языки перевода: в обе стороны, только с этих, только на эти */
function pairs(): Record<'both' | 'from' | 'into', string> {
  const [from, into] = [MT_FROM, MT_TO].map((l) => l.map(([c]) => c));
  const list = (codes: string[]) => codes.map(within).join(', ').replace(/^./, (c) => c.toUpperCase());
  return { both: list(from.filter((c) => into.includes(c))), from: list(from.filter((c) => !into.includes(c))), into: list(into.filter((c) => !from.includes(c))) };
}

/** Шесть наложений, у которых разница видна сразу */
const modes = (lang: Lang, w: Say) => ['multiply', 'normal', 'color-burn', 'hard-light', 'difference', 'luminosity'].map((id) => {
  const title = BLENDS.flatMap((g) => g.options).find(([k]) => k === id)![1].split(':')[0];
  return `<label><input type="radio" name="mode" value="${id}"${id === 'multiply' ? ' checked' : ''} /><span class="mode"><b>${w('683.00', '50 760')}</b><img data-imprint src="${stampSrc(lang)}" width="720" height="720" alt="" loading="lazy" /></span>${title}</label>`;
}).join('');

/** Описание снимка и подпись к нему. Третья строка для телефона: там снимок другой. */
const SCREENS: Record<string, [en: string, ru: string][]> = {
  editor: [
    ['Listo editor with a signed agreement and a stamped delivery note side by side', 'Редактор Listo: рядом открыты подписанный договор и акт с печатью'],
    ['On the left, both parties have signed the agreement. On the right, a stamp is selected, and the panel shows how every blend mode will look.', 'Слева договор подписан обеими сторонами. Справа выбрана печать, и панель показывает, как она ляжет при каждом наложении.'],
    ['On a phone, documents sit one above the other.', 'На телефоне документы встают друг под другом.'],
  ],
  viewer: [
    ['Listo viewer with a highlighted agreement, the list of marks and an open comment', 'Просмотр в Listo: договор с пометками, их список слева и открытая переписка'],
    ['Marks on the page are listed on the left, each with its author. Click one to read the comments and reply.', 'Слева все пометки документа: кто и когда их оставил. Щёлкните любую, чтобы прочитать переписку и ответить.'],
    ['On a phone, comments open over the page from below.', 'На телефоне переписка выезжает снизу поверх листа.'],
  ],
  pages: [
    ['Pages screen with thumbnails of several documents', 'Экран «Страницы» с миниатюрами нескольких документов'],
    ['Pages of every open file lie on one board. Drag them inside a file or into the next one.', 'Страницы всех открытых файлов лежат на одной доске. Перетаскивайте их внутри файла или в соседний.'],
  ],
  home: [
    ['Desk with five files and the list of tools under them', 'Стол с пятью файлами и списком инструментов под ними'],
    ['Drop files on the desk first, then choose what to do with them. A tool takes all of them or only the ones you select.', 'Сначала положите файлы на стол, потом выберите, что с ними сделать. Инструмент возьмёт все или только выбранные.'],
  ],
};
const screens = (lang: Lang, w: Say) => Object.entries(SCREENS).map(([id, lines], i) => {
  const [alt, caption, phone] = lines.map(([en, ru]) => w(en, ru));
  const text = phone ? `<span class="broad">${caption}</span><span class="narrow">${phone}</span>` : caption;
  const src = `/src/landing/img/${lang}/${id}`;
  const shot = (theme: string) => `<picture class="on-${theme}"><source media="(max-width: 700px)" srcset="${src}-phone-${theme}.webp" width="780" height="1560" /><img src="${src}-${theme}.webp" width="2560" height="1600" alt="${esc(alt!)}" loading="lazy" /></picture>`;
  return `<figure data-for="${id}"${i ? ' hidden' : ''}>${shot('light')}${shot('dark')}<figcaption>${text}</figcaption></figure>`;
}).join('');

const steps = () => ['deskew', 'remove-blank', 'ocr', 'compress'].map((id) => {
  const x = toolById(id)!;
  return `<li style="--tile: var(--t-${x.group})">${picto(id)}${esc(x.title)}</li>`;
}).join('');

/** Размеры и слова посчитаны самой программой */
const chain = (lang: Lang, w: Say) => {
  const names = [w('Agreement, 2 pages', 'Договор, 2 страницы'), w('Letter of authority', 'Доверенность'), w('Delivery note', 'Акт')];
  const kb = (v: number) => `${Math.round(v / 1024)} ${w('KB', 'КБ')}`;
  return (chains[`./chain.${lang}.json`] ?? []).map((x, i) => `<tr><th scope="row">${names[i]}</th><td>${kb(x.before)}</td><td>${kb(x.after)}</td><td>${x.words}</td></tr>`).join('');
};

const LOGO = '<svg viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="logo-blue" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#3a9bff"/><stop offset="1" stop-color="#0062e0"/></linearGradient></defs><rect width="32" height="32" rx="8.4" fill="url(#logo-blue)"/><path fill="#fff" fill-rule="evenodd" d="M16 5.800h4.300l5.900 5.900V16A10.200 10.200 0 1 1 16 5.800zm0 5.500a4.700 4.700 0 1 0 0 9.400 4.700 4.700 0 0 0 0-9.400z"/><path fill="#9cc9ff" d="M20.300 5.800l5.900 5.900h-4.100a1.800 1.800 0 0 1-1.800-1.800z"/></svg>';

/** Число со словом. Инструментов и слов на листе десятки, поэтому единственное число нужно только русскому: 91 инструмент. */
const count = (w: Say, n: number, en: string, [one, few, many]: [string, string, string]) =>
  w(`{0} ${en}`, `{0} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many}`).replace('{0}', String(n));

/** Та же страница на всех языках. Каждый назван по-своему. */
const tongues = (lang: Lang, page: string) => LANGS.map(([code, title]) =>
  `<a href="${lang === 'en' ? './' : '../'}${folder(code)}${page}" lang="${code}" hreflang="${code}" data-lang="${code}"${code === lang ? ' aria-current="true"' : ''}>${title}</a>`).join('');
const LOCALE: Record<Lang, string> = { en: 'en_US', de: 'de_DE', es: 'es_ES', fr: 'fr_FR', pt: 'pt_BR', ru: 'ru_RU' };

export interface Site {
  version: string;
  /** владелец/имя на GitHub. Неизвестно — ссылок на репозиторий на сайте не будет */
  repo?: string;
  /** Полный адрес сайта: нужен картинке для соцсетей и ссылкам на другой язык */
  url?: string;
}

/** Всё, что зависит только от языка */
function collect(lang: Lang) {
  const asked = new Set<string>();
  const w = speak(lang, asked);
  const root = lang === 'en' ? './' : '../';
  const app = `${root}app.html`;
  const mt = pairs();
  const values = {
    lang, root, app,
    folder: folder(lang),
    locale: LOCALE[lang],
    manifest: `manifest${lang === 'en' ? '' : `.${lang}`}.webmanifest`,
    tongue: LANGS.find(([code]) => code === lang)![1],
    codes: LANGS.map(([code]) => code).join(' '),
    near: JSON.stringify(NEAR),
    said: lang === 'en' ? '{}' : JSON.stringify(Object.fromEntries(Object.entries(SAID).map(([en, ru]) => [en, w(en, ru)]))),
    logo: LOGO,
    tools: tools(app, w),
    engines: engines(),
    contract: contract(lang, w),
    note: note(w),
    reading: reading(lang),
    markers: markers(w),
    talk: talk(lang, w),
    talkAbout: READING[lang].about,
    signers: signers(w),
    mtBoth: mt.both, mtFrom: mt.from, mtInto: mt.into,
    stamp: stampSrc(lang),
    modes: modes(lang, w),
    screens: screens(lang, w),
    steps: steps(),
    chain: chain(lang, w),
    // Инструменты для картинок в списке есть, но заголовок говорит о PDF
    countTools: count(w, TOOLS.filter((x) => x.group !== 'image').length, 'tools', ['инструмент', 'инструмента', 'инструментов']),
    langs: String(OCR_LANGS.length - 2),
    words: count(w, scans[`./scan.${lang}.json`]?.words.length ?? 0, 'words', ['слово', 'слова', 'слов']),
  };
  return { asked, values };
}
// Словарь подгружается отдельным файлом, а сборщик даёт на это время, только пока открывает модуль
const FACTS = {} as Record<Lang, ReturnType<typeof collect>>;
for (const [code] of LANGS) {
  await setLang(code);
  FACTS[code] = collect(code);
}

/** Одна и та же страница на всех языках: так её адреса узнают поисковики */
const also = (home: string, page: string) => [...LANGS.map(([code]) => [code, folder(code)]), ['x-default', '']].map(([code, to]) => ({ code: code!, href: `${home}${to}${page}` }));

/** Для поисковиков: карта со всеми страницами и robots.txt. Его читают только в корне домена, поэтому в папке он не нужен */
export function forSearch(url: string): Record<string, string> {
  const home = url.replace(/\/?$/, '/');
  const all = (page: string) => {
    const links = also(home, page).map(({ code, href }) => `<xhtml:link rel="alternate" hreflang="${code}" href="${href}"/>`).join('');
    return LANGS.map(([code]) => `<url><loc>${home}${folder(code)}${page}</loc>${links}</url>`).join('');
  };
  return {
    'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${['', ...PAGES.map((name) => `${name}.html`)].map(all).join('')}</urlset>\n`,
    ...(new URL(home).pathname === '/' && { 'robots.txt': `User-agent: *\nAllow: /\nSitemap: ${home}sitemap.xml\n` }),
  };
}

/** Куски, общие для нескольких страниц. Первая строка в них: зачем кусок нужен, читателю сайта она ни к чему */
const PARTS: Record<string, string> = Object.fromEntries(Object.entries({ bar, early, foot, head }).map(([k, s]) => [k, s.replace(/^<!--.*?-->\s*/, '').trim()]));
/** Кусок бывает и внутри другого куска: early лежит в head */
const whole = (s: string): string => s.replace(/\{\{(bar|early|foot|head)\}\}/g, (_, k: string) => whole(PARTS[k]!));

/** page: имя файла страницы, у главной его нет. asked: сюда тест просит сложить всё, что искали в словаре */
export function fill(html: string, site: Site, lang: Lang, page = '', asked = new Set(FACTS[lang].asked)): string {
  for (const key of FACTS[lang].asked) asked.add(key);
  const w = speak(lang, asked);
  const url = site.url ? site.url.replace(/\/?$/, '/') : FACTS[lang].values.root;
  const values: Record<string, string> = {
    ...FACTS[lang].values,
    page,
    tongues: tongues(lang, page),
    alternates: also(url, page).map(({ code, href }) => `<link rel="alternate" hreflang="${code}" href="${href}" />`).join('\n    '),
    version: site.version,
    repo: site.repo ? `https://github.com/${site.repo}` : '',
    url,
    author: AUTHOR.name,
    linkedin: AUTHOR.linkedin,
    github: AUTHOR.github,
  };
  // Куски для одного языка и куски, которым нужен адрес репозитория или сайта. Без него убираем их целиком
  const keep: Record<string, boolean> = { ru: lang === 'ru', url: !!site.url, repo: !!site.repo, 'no-repo': !site.repo, linkedin: !!AUTHOR.linkedin };
  // Кусок бывает и внутри другого куска
  const cut = (s: string): string => s.replace(/<!--(ru|url|repo|no-repo|linkedin)-->([\s\S]*?)<!--\/\1-->/g, (_, k: string, inner: string) => (keep[k] ? cut(inner) : ''));
  // Слова ставим раньше, чем убираем куски: словарь знает фразы целиком
  return cut(whole(html.replace(/^(<!doctype html>\s*)<!--[\s\S]*?-->\s*/, '$1'))
    .replace(/\[\[([\s\S]*?)\|\|([\s\S]*?)\]\]/g, (_, en: string, ru: string) => w(en, ru)))
    .replace(/\{\{(\w+)\}\}/g, (all, k: string) => values[k] ?? all);
}

/** Чего не хватает словарям. С пустым местом сайт не собираем: посреди страницы осталась бы английская фраза */
export function lost(lang: Lang, asked: Set<string>): string[] {
  return lang === 'en' || lang === 'ru' ? [] : [...asked].filter((key) => WORDS[lang][key] === undefined);
}
