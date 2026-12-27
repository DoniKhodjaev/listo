/**
 * Два языка интерфейса. Ключом служит сам русский текст, переводы лежат в en.ts.
 *
 *   t('Скачать')                     строка
 *   t`Выбрано ${a} из ${b}`          строка с подстановками, в словаре это «Выбрано {0} из {1}»
 *   texts([['auto', 'Сама'], …])     таблица на уровне модуля: при смене языка строки в ней меняются на месте
 *
 * Если строке нужны разные переводы в разных местах, к ней дописывают уточнение: t('Поля||на странице').
 */
import { touch } from '@/ui/system';

export type Lang = 'ru' | 'en';
type Dict = Record<string, string>;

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
    return /[«“]/.test(out[at - 1] ?? '') && /[»”]/.test(out[at + hole.length] ?? '') ? nested(word) : word;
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

/** По-русски «нажмите» годится и мыши, и пальцу, а по-английски пальцем не click, а tap */
export const tapped = (d: Dict): Dict => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.replace(/\b([Cc])lick\b/g, (_, c) => (c === 'C' ? 'Tap' : 'tap'))]));

export async function setLang(next: Lang): Promise<void> {
  if (next === now && (next === 'ru' || dict)) return;
  const { EN } = next === 'ru' ? { EN: null } : await import('./en');
  dict = EN && touch ? tapped(EN) : EN;
  now = next;
  put(cells);
  for (const f of watchers) f();
}

/** На каком языке начать: по-русски для тех, у кого русский в числе языков браузера, иначе по-английски */
export function guessLang(list: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language]): Lang {
  return list.some((l) => /^(ru|be|kk|ky)\b/i.test(l)) ? 'ru' : 'en';
}

/** Для дат и чисел: английский берём такой, какой стоит в браузере */
export function locale(): string {
  if (now === 'ru') return 'ru-RU';
  const own = typeof navigator === 'undefined' ? '' : navigator.language ?? '';
  return /^en\b/i.test(own) ? own : 'en-GB';
}

/** Название языка по его коду: «немецкий» или “German” */
export function langTitle(code: string): string {
  try {
    return new Intl.DisplayNames([now], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Число с дробной частью так, как его пишут на этом языке: 1,5 или 1.5 */
export const num = (v: number | string): string => (now === 'ru' ? String(v).replace('.', ',') : String(v));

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
  if (/^(«[^«»]+»|“[^“”]+”|„[^„“]+“|"[^"]+")$/.test(s)) return s.slice(1, -1);
  if (now !== 'ru') return s.replaceAll('“', '‘').replaceAll('”', '’');
  if (!s.includes('«')) return s;
  // Ёлочки и лапки меняются местами. Без „ знак “ английский, его не трогаем.
  return s.replace(s.includes('„') ? /[«»„“]/g : /[«»]/g, (c) => '„“«»'['«»„“'.indexOf(c)]);
}

/** Имя или слова в кавычках того языка, на котором говорит программа */
export const quoted = (s: string): string => (now === 'ru' ? `«${nested(s)}»` : `“${nested(s)}”`);

/** Название настройки внутри фразы: с маленькой буквы, но «PDF» и «Russian» остаются как есть */
export const inline = (s: string): string => (/^\p{Lu}(?!\p{Lu})/u.test(s) && !/^Russian/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** Слово при числе. В словаре лежит по всем формам сразу: «файл|файла|файлов» → «file|files» */
export function plural(n: number, one: string, few: string, many: string): string {
  if (now !== 'ru') {
    const [a, b = a] = look(`${one}|${few}|${many}`).split('|');
    return Math.abs(n) === 1 ? a : b;
  }
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  return b === 1 ? one : many;
}
