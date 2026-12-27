// Списки на сайте собираются из тех же данных, что и сама программа: число инструментов и лицензии не разойдутся с правдой.
import { ENGINES } from '@/app/engines';
import { SAMPLES } from '@/app/sample';
import { AUTHOR } from '@/author';
import { SIGNATURES } from '../../scripts/shots/signature';
import { strokeOutline } from '@/core/shapes';
import { setLang, type Lang } from '@/i18n';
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
import chainEn from './chain.en.json';
import chainRu from './chain.ru.json';
import early from './early.html?raw';
import foot from './foot.html?raw';
import { READING } from './reading';
import scanEn from './scan.en.json';
import scanRu from './scan.ru.json';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const picto = (id: string) => `<span class="tile"><svg class="picto" viewBox="0 0 32 32" aria-hidden="true">${pictogramArt(id)}</svg></span>`;

const row = (app: string, lang: Lang, e: { id: string; title: string; lead: string; words?: string; desktop?: boolean }, href: string) =>
  `<li><a href="${app}${href}" data-words="${esc(e.words ?? '')}" data-lead="${esc(e.lead)}">${picto(e.id)}<span>${esc(e.title)}${e.desktop ? ` <small>${lang === 'ru' ? 'в программе' : 'in the app'}</small>` : ''}</span></a></li>`;

// На телефоне разделы свёрнуты и показывают число инструментов, на широком экране всегда открыты
const group = (id: string, title: string, rows: string[]) =>
  `<details open style="--tile: var(--t-${id})"><summary><h3>${title}</h3><span>${rows.length}</span></summary><ul>${rows.join('')}</ul></details>`;
const tools = (app: string, lang: Lang) => GROUPS.map(([id, title]) => group(id, title, [
  ...(id === 'flow' ? PLACES.map((p) => row(app, lang, p, p.href)) : []),
  ...TOOLS.filter((x) => x.group === id).map((x) => row(app, lang, x, `#/t/${x.id}`)),
])).join('');

const engines = () => ENGINES.map((e) => `<tr><th scope="row"><a href="${e.url}" rel="noreferrer">${esc(e.name)}</a></th><td>${esc(e.what)}</td><td>${esc(e.license)}</td></tr>`).join('');

/** Подпись одним контуром: вес меньше, чем у картинки, и резкость при любом размере */
const signature = (k: keyof typeof SIGNATURES) =>
  `<svg class="sig ${k}" viewBox="0 0 300 124" aria-hidden="true"><path fill="#2b3fa8" d="${SIGNATURES[k].map((s) => strokeOutline(s, 3.1, false)).join('')}"/></svg>`;

const PEOPLE = { ru: ['А. С. Петрова', 'М. Ю. Орлов', 'М.П.'], en: ['Grace Linden', 'Thomas Reed', 'Seal'] };
const stampSrc = (lang: Lang) => `/src/landing/img/${lang}/stamp.webp`;

/** Последний лист договора-образца из программы: обе подписи и место для печати */
function contract(lang: Lang): string {
  const { html } = SAMPLES[lang];
  const [first, second, seal] = PEOPLE[lang];
  const spot = (more = '') => `<span class="mp">${seal}${more}</span>`;
  let seals = 0;
  return html.slice(html.indexOf('<h2>5. '))
    .replace(`______________ / ${first}`, `<span class="line">${signature('anna')}______________</span> / ${first}`)
    .replace(`______________ / ${second}`, `<span class="line">${signature('mikhail')}______________</span> / ${second}`)
    .replaceAll(`<br>${seal}`, () => `<br>${spot(seals++ ? '' : `<img class="imprint first" data-first src="${stampSrc(lang)}" width="720" height="720" alt="">`)}`);
}

/** Акт с двумя местами для подписи: так файл видит тот, кого попросили подписать */
const NOTE = {
  en: { title: 'Delivery Note', text: ['Linden Paper Workshop Ltd has handed over, and Thomas Reed, trading as Reed Bindery, has accepted the goods under Supply Agreement No. 18.', 'Neither party has any claims against the other.'], sides: ['Handed over by', 'Accepted by'], spot: 'Signature' },
  ru: { title: 'Акт приёма-передачи', text: ['ООО «Мастерская „Лист“» передало, а ИП Орлов М. Ю. принял товар по Договору поставки № 18.', 'Стороны претензий друг к другу не имеют.'], sides: ['Сдал', 'Принял'], spot: 'Подпись' },
};
const INKS = ['anna', 'mikhail'] as const;
function note(lang: Lang): string {
  const x = NOTE[lang];
  const side = (i: 0 | 1) => `<div><b>${x.sides[i]}</b><p><span class="line">______________<button type="button" class="spot" aria-pressed="${!i}" aria-label="${x.spot}, ${PEOPLE[lang][i]}"><span>${x.spot}</span>${signature(INKS[i])}</button></span> / ${PEOPLE[lang][i]}</p></div>`;
  return `<p class="title">${x.title}</p>${x.text.map((p) => `<p>${p}</p>`).join('')}<div class="hands">${side(0)}${side(1)}</div>`;
}
const signers = (lang: Lang) => [0, 1].map((i) => `<li>${PEOPLE[lang][i]}<span>${lang === 'ru' ? (i ? 'ждёт подписи' : 'подписано') : i ? 'waiting' : 'signed'}</span></li>`).join('');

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
      return `<i${!look ? '' : look.startsWith('#') ? ` style="--mark:${look}"` : ` class="${look}"`}>${word}</i>`;
    };
    const cells = (words: string) => words.split(/( )/).filter(Boolean).map(cell).join('');
    // Предложение кончается перед заглавной буквой, но не после номера пункта и не после «г.» или «ул.»
    const lines = text!.split(/(?<!^[\d.]+|(?:^|[ ,])\p{Ll}{1,3}\.)(?<=[.!?])( )(?=\p{Lu})/u);
    return `<p role="presentation"${tag === 'h2' ? ' class="title"' : ''}>${lines.map((x) => (x === ' ' ? cell(x) : `<span role="option" aria-selected="false" tabindex="-1">${cells(x)}</span>`)).join('')}</p>`;
  }).join('');
}
const talk = (lang: Lang) => READING[lang].talk.map((text, i) => `<li><b>${PEOPLE[lang][1 - i]}</b><p>${text}</p></li>`).join('');
/** Инструменты и цвета те же, что в просмотре */
const MARKING = {
  en: { tools: { highlight: 'Highlighter', underline: 'Underline', strike: 'Strike out', erase: 'Eraser' }, colors: ['Yellow', 'Green', 'Blue', 'Pink', 'Orange'] },
  ru: { tools: { highlight: 'Маркер', underline: 'Подчеркнуть', strike: 'Зачеркнуть', erase: 'Ластик' }, colors: ['Жёлтый', 'Зелёный', 'Голубой', 'Розовый', 'Оранжевый'] },
};
const MARK_ICONS = { highlight: highlighter, underline, strike, erase: eraser };
const markers = (lang: Lang) => {
  const { tools, colors } = MARKING[lang];
  const tool = (Object.keys(MARK_ICONS) as (keyof typeof MARK_ICONS)[]).map((k, i) => `<label title="${tools[k]}"><input type="radio" name="tool" value="${k}"${i ? '' : ' checked'} aria-label="${tools[k]}" /><span>${MARK_ICONS[k].replace('<svg', '<svg aria-hidden="true"')}</span></label>`).join('');
  const color = MARKERS.map((c, i) => `<label title="${colors[i]}"><input type="radio" name="color" value="${c}"${i ? '' : ' checked'} aria-label="${colors[i]}" /><span style="--dot:${c}"></span></label>`).join('');
  return `<fieldset><legend class="sr">${lang === 'ru' ? 'Чем отмечать' : 'What to mark with'}</legend>${tool}</fieldset><fieldset><legend class="sr">${lang === 'ru' ? 'Цвет маркера' : 'Highlighter color'}</legend>${color}</fieldset>`;
};

/** Языки перевода: в обе стороны, только с этих, только на эти */
function tongues(): Record<'both' | 'from' | 'into', string> {
  const [from, into] = [MT_FROM, MT_TO].map((l) => l.map(([c]) => c));
  const list = (codes: string[]) => codes.map(within).join(', ').replace(/^./, (c) => c.toUpperCase());
  return { both: list(from.filter((c) => into.includes(c))), from: list(from.filter((c) => !into.includes(c))), into: list(into.filter((c) => !from.includes(c))) };
}

/** Шесть наложений, у которых разница видна сразу */
const modes = (lang: Lang) => ['multiply', 'normal', 'color-burn', 'hard-light', 'difference', 'luminosity'].map((id) => {
  const title = BLENDS.flatMap((g) => g.options).find(([k]) => k === id)![1].split(':')[0];
  return `<label><input type="radio" name="mode" value="${id}"${id === 'multiply' ? ' checked' : ''} /><span class="mode"><b>${lang === 'ru' ? '50 760' : '683.00'}</b><img data-imprint src="${stampSrc(lang)}" width="720" height="720" alt="" loading="lazy" /></span>${title}</label>`;
}).join('');

/** Подпись к снимку. Третья строка для телефона: там снимок другой. */
const SCREENS: Record<string, Record<Lang, [alt: string, caption: string, phone?: string]>> = {
  editor: {
    en: ['Listo editor with a signed agreement and a stamped delivery note side by side', 'On the left, both parties have signed the agreement. On the right, a stamp is selected, and the panel shows how every blend mode will look.', 'On a phone, documents sit one above the other.'],
    ru: ['Редактор Listo: рядом открыты подписанный договор и акт с печатью', 'Слева договор подписан обеими сторонами. Справа выбрана печать, и панель показывает, как она ляжет при каждом наложении.', 'На телефоне документы встают друг под другом.'],
  },
  viewer: {
    en: ['Listo viewer with a highlighted agreement, the list of marks and an open comment', 'Marks on the page are listed on the left, each with its author. Click one to read the comments and reply.', 'On a phone, comments open over the page from below.'],
    ru: ['Просмотр в Listo: договор с пометками, их список слева и открытая переписка', 'Слева все пометки документа: кто и когда их оставил. Щёлкните любую, чтобы прочитать переписку и ответить.', 'На телефоне переписка выезжает снизу поверх листа.'],
  },
  pages: {
    en: ['Pages screen with thumbnails of several documents', 'Pages of every open file lie on one board. Drag them inside a file or into the next one.'],
    ru: ['Экран «Страницы» с миниатюрами нескольких документов', 'Страницы всех открытых файлов лежат на одной доске. Перетаскивайте их внутри файла или в соседний.'],
  },
  home: {
    en: ['Desk with five files and the list of tools under them', 'Drop files on the desk first, then choose what to do with them. A tool takes all of them or only the ones you select.'],
    ru: ['Стол с пятью файлами и списком инструментов под ними', 'Сначала положите файлы на стол, потом выберите, что с ними сделать. Инструмент возьмёт все или только выбранные.'],
  },
};
const screens = (lang: Lang) => Object.entries(SCREENS).map(([id, words], i) => {
  const [alt, caption, phone] = words[lang];
  const text = phone ? `<span class="broad">${caption}</span><span class="narrow">${phone}</span>` : caption;
  const src = `/src/landing/img/${lang}/${id}`;
  const shot = (theme: string) => `<picture class="on-${theme}"><source media="(max-width: 700px)" srcset="${src}-phone-${theme}.webp" width="780" height="1560" /><img src="${src}-${theme}.webp" width="2560" height="1600" alt="${esc(alt)}" loading="lazy" /></picture>`;
  return `<figure data-for="${id}"${i ? ' hidden' : ''}>${shot('light')}${shot('dark')}<figcaption>${text}</figcaption></figure>`;
}).join('');

const steps = () => ['deskew', 'remove-blank', 'ocr', 'compress'].map((id) => {
  const x = toolById(id)!;
  return `<li style="--tile: var(--t-${x.group})">${picto(id)}${esc(x.title)}</li>`;
}).join('');

/** Размеры и слова посчитаны самой программой: npm run shots chain */
const NAMES = { ru: ['Договор, 2 страницы', 'Доверенность', 'Акт'], en: ['Agreement, 2 pages', 'Letter of authority', 'Delivery note'] };
const chain = (lang: Lang) => (lang === 'ru' ? chainRu : chainEn).map((x, i) => {
  const kb = (v: number) => `${Math.round(v / 1024)} ${lang === 'ru' ? 'КБ' : 'KB'}`;
  return `<tr><th scope="row">${NAMES[lang][i]}</th><td>${kb(x.before)}</td><td>${kb(x.after)}</td><td>${x.words}</td></tr>`;
}).join('');

const LOGO = '<svg viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="logo-blue" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#3a9bff"/><stop offset="1" stop-color="#0062e0"/></linearGradient></defs><rect width="32" height="32" rx="8.4" fill="url(#logo-blue)"/><path fill="#fff" fill-rule="evenodd" d="M16 5.800h4.300l5.900 5.900V16A10.200 10.200 0 1 1 16 5.800zm0 5.500a4.700 4.700 0 1 0 0 9.400 4.700 4.700 0 0 0 0-9.400z"/><path fill="#9cc9ff" d="M20.300 5.800l5.900 5.900h-4.100a1.800 1.800 0 0 1-1.800-1.800z"/></svg>';

const plural = (lang: Lang, n: number, one: string, few: string, many: string, en: [string, string]) =>
  `${n} ${lang === 'en' ? en[n === 1 ? 0 : 1] : n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many}`;

export interface Site {
  version: string;
  /** владелец/имя на GitHub. Неизвестно — ссылок на репозиторий на сайте не будет */
  repo?: string;
  /** Полный адрес сайта: нужен картинке для соцсетей и ссылкам на другой язык */
  url?: string;
}

/** Всё, что зависит только от языка */
function collect(lang: Lang) {
  const root = lang === 'ru' ? '../' : './';
  const app = `${root}app.html`;
  const scan = lang === 'ru' ? scanRu : scanEn;
  const mt = tongues();
  return {
    lang, root, app,
    other: lang === 'ru' ? '../' : './ru/',
    logo: LOGO,
    tools: tools(app, lang),
    engines: engines(),
    contract: contract(lang),
    note: note(lang),
    reading: reading(lang),
    markers: markers(lang),
    talk: talk(lang),
    talkAbout: READING[lang].about,
    signers: signers(lang),
    mtBoth: mt.both, mtFrom: mt.from, mtInto: mt.into,
    stamp: stampSrc(lang),
    modes: modes(lang),
    screens: screens(lang),
    steps: steps(),
    chain: chain(lang),
    // Инструменты для картинок в списке есть, но заголовок говорит о PDF
    countTools: plural(lang, TOOLS.filter((x) => x.group !== 'image').length, 'инструмент', 'инструмента', 'инструментов', ['tool', 'tools']),
    langs: String(OCR_LANGS.length - 2),
    words: plural(lang, scan.words.length, 'слово', 'слова', 'слов', ['word', 'words']),
  };
}
// Словарь подгружается отдельным файлом, а сборщик даёт на это время, только пока открывает модуль
await setLang('en');
const en = collect('en');
await setLang('ru');
const FACTS = { en, ru: collect('ru') };

/** Для поисковиков: карта со всеми страницами и robots.txt. Его читают только в корне домена, поэтому в папке он не нужен */
export function forSearch(url: string): Record<string, string> {
  const home = url.replace(/\/?$/, '/');
  const both = (name: string) => {
    const also = [['en', ''], ['ru', 'ru/'], ['x-default', '']].map(([l, to]) => `<xhtml:link rel="alternate" hreflang="${l}" href="${home}${to}${name}"/>`).join('');
    return ['', 'ru/'].map((to) => `<url><loc>${home}${to}${name}</loc>${also}</url>`).join('');
  };
  return {
    'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${both('')}${both('privacy.html')}</urlset>\n`,
    ...(new URL(home).pathname === '/' && { 'robots.txt': `User-agent: *\nAllow: /\nSitemap: ${home}sitemap.xml\n` }),
  };
}

/** Куски, общие для всех страниц. Первая строка в них: зачем кусок нужен, читателю сайта она ни к чему */
const PARTS: Record<string, string> = Object.fromEntries(Object.entries({ early, foot }).map(([k, s]) => [k, s.replace(/^<!--.*?-->\s*/, '').trim()]));

/** page: имя файла страницы, у главной его нет */
export function fill(html: string, site: Site, lang: Lang, page = ''): string {
  const values: Record<string, string> = {
    ...FACTS[lang],
    page,
    other: FACTS[lang].other + page,
    version: site.version,
    repo: site.repo ? `https://github.com/${site.repo}` : '',
    url: site.url ? site.url.replace(/\/?$/, '/') : FACTS[lang].root,
    author: AUTHOR.name,
    linkedin: AUTHOR.linkedin,
    github: AUTHOR.github,
  };
  // Куски для одного языка и куски, которым нужен адрес репозитория или сайта. Без него убираем их целиком
  const keep: Record<string, boolean> = { ru: lang === 'ru', url: !!site.url, repo: !!site.repo, 'no-repo': !site.repo, linkedin: !!AUTHOR.linkedin };
  // Кусок бывает и внутри другого куска
  const cut = (s: string): string => s.replace(/<!--(ru|url|repo|no-repo|linkedin)-->([\s\S]*?)<!--\/\1-->/g, (_, k: string, inner: string) => (keep[k] ? cut(inner) : ''));
  return cut(html.replace(/^(<!doctype html>\s*)<!--[\s\S]*?-->\s*/, '$1').replace(/\{\{(early|foot)\}\}/g, (_, k: string) => PARTS[k]!))
    .replace(/\[\[([\s\S]*?)\|\|([\s\S]*?)\]\]/g, lang === 'ru' ? '$2' : '$1')
    .replace(/\{\{(\w+)\}\}/g, (all, k: string) => values[k] ?? all);
}
