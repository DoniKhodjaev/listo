/**
 * Языки интерфейса. Ключом служит сам русский текст, переводы лежат рядом: en.ts, es.ts и так далее.
 *
 *   t('Скачать')                     строка
 *   t`Выбрано ${a} из ${b}`          строка с подстановками, в словаре это «Выбрано {0} из {1}»
 *   texts([['auto', 'Сама'], …])     таблица на уровне модуля: при смене языка строки в ней меняются на месте
 *
 * Если строке нужны разные переводы в разных местах, к ней дописывают уточнение: t('Поля||на странице').
 */
import { touch } from '@/ui/system';
import { LANGS, NEAR, type Lang } from './list';

export { LANGS, NEAR, type Lang };
type Dict = Record<string, string>;

/** Словарь приезжает, только когда нужен: человеку нужен один из пяти */
const LOAD: Record<Exclude<Lang, 'ru'>, () => Promise<Dict>> = {
  en: () => import('./en').then((m) => m.EN),
  es: () => import('./es').then((m) => m.ES),
  de: () => import('./de').then((m) => m.DE),
  fr: () => import('./fr').then((m) => m.FR),
  pt: () => import('./pt').then((m) => m.PT),
};

let now: Lang = 'ru';
let dict: Dict | null = null;

const CYRILLIC = /[а-яё]/i;
const keys = new WeakMap<TemplateStringsArray, string>();
const keyOf = (s: TemplateStringsArray): string => {
  let k = keys.get(s);
  if (k === undefined) keys.set(s, (k = s.reduce((a, x, i) => `${a}{${i - 1}}${x}`)));
  return k;
};
const bare = (s: string): string => {
  const i = s.indexOf('||');
  return i < 0 ? s : s.slice(0, i);
};
const look = (key: string): string => {
  const found = dict?.[key];
  if (found !== undefined) return found;
  if (dict && import.meta.env?.DEV && CYRILLIC.test(key)) missing.add(key);
  return bare(key);
};
/** Строки, для которых не нашлось перевода: на них смотрят тесты */
export const missing = new Set<string>();

export function t(s: string | TemplateStringsArray, ...args: unknown[]): string {
  const out = look(typeof s === 'string' ? s : keyOf(s));
  return args.length ? out.replace(/\{(\d)\}/g, (hole, i, at: number) => {
    const word = String(args[+i]);
    const end = at + hole.length;
    return /[«“„]\u00a0?$/.test(out.slice(Math.max(0, at - 2), at)) && /^\u00a0?[»”“]/.test(out.slice(end, end + 2)) ? nested(word) : word;
  }) : out;
}

/* ---------- Таблицы ---------- */

interface Cell { box: Record<string, unknown>; key: string; ru: string }
const cells: Cell[] = [];

function collect(x: unknown, out: Cell[], seen = new Set<unknown>()): void {
  // Один и тот же объект таблица может держать в двадцати местах
  if (!x || typeof x !== 'object' || seen.has(x)) return;
  seen.add(x);
  for (const [key, v] of Object.entries(x)) {
    if (typeof v === 'string') { if (CYRILLIC.test(v)) out.push({ box: x as Record<string, unknown>, key, ru: v }); }
    else if (typeof v === 'object') collect(v, out, seen);
  }
}
const put = (list: Cell[]) => { for (const c of list) c.box[c.key] = look(c.ru); };

export function texts<T>(table: T): T {
  const mine: Cell[] = [];
  collect(table, mine);
  cells.push(...mine);
  put(mine);
  return table;
}

/** То, что собрано из переведённых таблиц: пересобирается, когда меняется язык */
export function perLang<T>(make: () => T): () => T {
  let made: { lang: Lang; value: T } | null = null;
  return () => (made?.lang === now ? made : (made = { lang: now, value: make() })).value;
}

/* ---------- Выбор языка ---------- */

const watchers = new Set<() => void>();
export const onLang = (f: () => void): (() => void) => { watchers.add(f); return () => watchers.delete(f); };
export const lang = (): Lang => now;

/** По-русски «нажмите» годится и мыши, и пальцу. На других языках щелчок и касание называют разными словами. */
const FINGER: Record<Exclude<Lang, 'ru'>, [RegExp, string][]> = {
  en: [[/\bclick\b/gi, 'tap']],
  es: [[/\bhaz doble clic\b/gi, 'toca dos veces'], [/\bhaz clic en (?=él\b)/gi, 'toca en '], [/\bhaz clic en /gi, 'toca '], [/\bhaz clic\b/gi, 'toca'], [/\bclic\b/gi, 'toque']],
  de: [[/\bdoppelklicken Sie\b/gi, 'tippen Sie doppelt'], [/\bklicken\b/gi, 'tippen'], [/\bmit einem Klick\b/g, 'mit einem Fingertipp'], [/\bDoppelklick\b/g, 'Doppeltipp']],
  fr: [[/\bdouble-cliquez\b/gi, 'appuyez deux fois'], [/\bcliquez\b/gi, 'appuyez'], [/\bclic\b/gi, 'appui']],
  pt: [[/\bclique\b/gi, 'toque']],
};
/** Правая кнопка есть только у мыши */
const RIGHT = /right-click|botón derecho|rechten Maustaste|clic droit|botão direito/i;
const turn = (d: Dict, f: (v: string) => string): Dict => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, f(v)]));
export const tapped = (d: Dict, code: Lang): Dict => (code === 'ru' ? d : turn(d, (v) => (RIGHT.test(v) ? v : FINGER[code].reduce((x, [from, to]) => x.replace(from, (m) => (/^\p{Lu}/u.test(m) ? to[0].toUpperCase() + to.slice(1) : to)), v))));

/** Пробелы, по которым строку рвать нельзя: «40 %» и французские « », : ; ! ?. В словарях они обычные, невидимый знак там легко потерять. */
export const solid = (d: Dict, code: Lang): Dict => (code === 'en' || code === 'pt' ? d : turn(d, (v) => {
  const x = v.replace(/ (?=%)/g, '\u00a0');
  return code === 'fr' ? x.replace(/« /g, '«\u00a0').replace(/ (?=[»:;!?])/g, '\u00a0') : x;
}));

let want: Lang = now;
let going: Promise<void> = Promise.resolve();

export function setLang(next: Lang): Promise<void> {
  if (next === want) return going;
  want = next;
  return (going = change(next));
}

async function change(next: Lang): Promise<void> {
  let own: Dict | null;
  try {
    own = next === 'ru' ? null : solid(await LOAD[next](), next);
  } catch (e) {
    // Словарь не доехал: остаёмся на прежнем языке, а в следующий раз пробуем снова
    if (want === next) want = now;
    throw e;
  }
  // Пока он ехал, выбрали другой язык: ждём уже его
  if (want !== next) return going;
  dict = own && touch ? tapped(own, next) : own;
  now = next;
  put(cells);
  for (const f of watchers) f();
}

/** На каком языке начать: на первом из языков браузера, который знает Listo. Английский часто стоит первым просто так, поэтому русский из того же списка важнее. */
export function guessLang(list: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language]): Lang {
  const known = list.flatMap((l) => {
    const code = l.toLowerCase().split('-')[0];
    return LANGS.find(([x]) => x === code)?.[0] ?? NEAR[code] ?? [];
  });
  const first = known[0] ?? 'en';
  return first === 'en' && known.includes('ru') ? 'ru' : first;
}

const HOME: Record<Lang, string> = { ru: 'ru-RU', en: 'en-GB', es: 'es-ES', de: 'de-DE', fr: 'fr-FR', pt: 'pt-BR' };
/** Страны, где календарь начинают с воскресенья */
const SUNDAY = /-(?:US|CA|IN|SG|HK|ZA|PH|PK|IL|JM|KE|BZ|TT|BW|ZW|MX|CO|PE|VE|GT|HN|SV|NI|PA|DO|PR|PY|BR|PT|MZ)$/i;
export const weekStart = (): 'mon' | 'sun' => (SUNDAY.test(locale()) ? 'sun' : 'mon');

/** Для дат и чисел: страну берём ту, что стоит в браузере, если язык тот же */
export function locale(): string {
  const own = typeof navigator === 'undefined' ? '' : navigator.language ?? '';
  return now !== 'ru' && own.toLowerCase().split('-')[0] === now ? own : HOME[now];
}

/** Название языка по его коду: «немецкий» или “German” */
export function langTitle(code: string): string {
  try {
    return new Intl.DisplayNames([now], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

const points = new Map<string, string>();
/** Число с дробной частью так, как его пишут в этой стране: 1,5 или 1.5 */
export function num(v: number | string): string {
  if (now === 'en') return String(v);
  const place = locale();
  if (!points.has(place)) points.set(place, new Intl.NumberFormat(place).format(1.5)[1]);
  return String(v).replace('.', points.get(place)!);
}

/** День и время для имён файлов: без знаков, которых Windows не терпит */
export const dayStamp = (d = new Date()): string => (now === 'ru' ? d.toLocaleDateString('ru-RU') : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`);
export const timeStamp = (d = new Date()): string => `${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
/** Когда это было, как говорят о дате люди: «3 дек., 14:05». Год называем, только если он не нынешний. */
export function dayTime(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleString(locale(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
const two = (n: number) => String(n).padStart(2, '0');

/** Имя, которое встаёт в кавычки. Свои наружные оно теряет: «Ромашка», а не ««Ромашка»». Внутренние становятся другими: «ООО „Ромашка“». */
function nested(s: string): string {
  const own = /^(?:«\s?([^«»]+?)\s?»|“([^“”]+)”|„([^„“]+)“|"([^"]+)")$/.exec(s);
  if (own) return own.slice(1).find((x) => x !== undefined)!;
  if (now === 'de') return s.replace(/[„“]([^„“”]+)[“”]/g, '‚$1‘');
  if (now === 'fr') return s.replace(/«\s?([^«»]+?)\s?»/g, '“$1”');
  if (now !== 'ru') return s.replaceAll('“', '‘').replaceAll('”', '’');
  if (!s.includes('«')) return s;
  // Ёлочки и лапки меняются местами. Без „ знак “ английский, его не трогаем.
  return s.replace(s.includes('„') ? /[«»„“]/g : /[«»]/g, (c) => '„“«»'['«»„“'.indexOf(c)]);
}

/** Подпись и значение: «Запустить: 3 файла». По-французски перед двоеточием стоит пробел, и строку по нему не рвут. */
export const colon = (what: string, value: string | number): string => `${what}${now === 'fr' ? '\u00a0' : ''}: ${value}`;

const QUOTES: Record<Lang, [string, string]> = { ru: ['«', '»'], en: ['“', '”'], es: ['“', '”'], de: ['„', '“'], fr: ['«\u00a0', '\u00a0»'], pt: ['“', '”'] };
/** Имя или слова в кавычках того языка, на котором говорит программа */
export const quoted = (s: string): string => QUOTES[now].join(nested(s));

/** Название настройки внутри фразы: с маленькой буквы, но «PDF» и «Russian» остаются как есть. По-немецки не трогаем: существительные там всегда с большой. */
export const inline = (s: string): string => (now !== 'de' && /^\p{Lu}(?!\p{Lu})/u.test(s) && !/^(Russian|English|German|French|Spanish|Portuguese|Brazilian)\b/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** Язык или месяц посреди фразы: с большой буквы их пишут только по-английски и по-немецки */
export const proper = (s: string): string => (now === 'en' || now === 'de' ? s : s.toLowerCase());

const rules = perLang(() => new Intl.PluralRules(now));
/** Слово при числе. В словаре лежит по всем формам сразу: «файл|файла|файлов» → «file|files» */
export function plural(n: number, one: string, few: string, many: string): string {
  if (now !== 'ru') {
    const [a, b = a] = look(`${one}|${few}|${many}`).split('|');
    return rules().select(Math.abs(n)) === 'one' ? a : b;
  }
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  return b === 1 ? one : many;
}
