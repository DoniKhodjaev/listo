import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFStream, decodePDFRawStream, type PDFContext, type PDFDocument, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';
import { concat } from './ole';

/** Содержимое страницы — программа из команд. Здесь она делится на команды, чтобы вырезать лишнее и не трогать остальное. */

export interface Op {
  name: string;
  /** Где команда лежит в исходнике вместе со своими данными */
  start: number;
  end: number;
  args: [number, number][];
}

const SPACE = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) SPACE[c] = 1;
const DELIM = new Uint8Array(256);
for (const c of '()<>[]{}/%') DELIM[c.charCodeAt(0)] = 1;

/** Пропустить пробелы и примечания */
function gap(s: Uint8Array, i: number): number {
  for (;;) {
    while (i < s.length && SPACE[s[i]]) i++;
    if (s[i] !== 0x25) return i;
    while (i < s.length && s[i] !== 10 && s[i] !== 13) i++;
  }
}

/** Где кончается то, что начинается в i: строка, имя, число, массив, словарь или слово */
function after(s: Uint8Array, i: number): number {
  const c = s[i];
  if (c === 0x28) {
    let depth = 1;
    for (i++; i < s.length; i++) {
      if (s[i] === 0x5c) i++;
      else if (s[i] === 0x28) depth++;
      else if (s[i] === 0x29 && !--depth) return i + 1;
    }
    return s.length;
  }
  if (c === 0x5b || (c === 0x3c && s[i + 1] === 0x3c)) {
    const [close, size] = c === 0x5b ? [0x5d, 1] : [0x3e, 2];
    for (i = gap(s, i + size); i < s.length; i = gap(s, after(s, i))) if (s[i] === close) return i + size;
    return s.length;
  }
  if (c === 0x3c) {
    while (i < s.length && s[i] !== 0x3e) i++;
    return Math.min(s.length, i + 1);
  }
  if (c !== 0x2f && DELIM[c]) return i + 1;
  for (i++; i < s.length && !SPACE[s[i]] && !DELIM[s[i]]; i++);
  return i;
}

const latin = (s: Uint8Array, a: number, b: number) => {
  let out = '';
  for (let i = a; i < b; i++) out += String.fromCharCode(s[i]);
  return out;
};

/** Картинка внутри содержимого длины не сообщает: ищем EI, после которого снова идут команды, а не точки */
function imageEnd(s: Uint8Array, from: number): number {
  for (let k = from; k + 1 < s.length; k++) {
    if (s[k] !== 0x45 || s[k + 1] !== 0x49 || (k > from && !SPACE[s[k - 1]]) || (k + 2 < s.length && !SPACE[s[k + 2]])) continue;
    let j = k + 2;
    while (j < s.length && j < k + 14 && (SPACE[s[j]] || (s[j] > 31 && s[j] < 127))) j++;
    if (j >= s.length || j >= k + 14) return k + 2;
  }
  return s.length;
}

export function* operators(s: Uint8Array): Generator<Op> {
  let args: [number, number][] = [];
  for (let i = gap(s, 0); i < s.length; i = gap(s, i)) {
    const from = i;
    i = after(s, i);
    const c = s[from];
    const data = DELIM[c] || (c >= 0x30 && c <= 0x39) || c === 0x2b || c === 0x2d || c === 0x2e;
    const word = data ? '' : latin(s, from, i);
    if (data || word === 'true' || word === 'false' || word === 'null') {
      args.push([from, i]);
      continue;
    }
    if (word === 'BI') {
      for (i = gap(s, i); i < s.length; i = gap(s, i)) {
        const at = i;
        i = after(s, i);
        if (i - at === 2 && s[at] === 0x49 && s[at + 1] === 0x44) break;
      }
      i = imageEnd(s, i + 1);
    }
    yield { name: word, start: args[0]?.[0] ?? from, end: i, args };
    args = [];
  }
}

/** Имя, которое взяла команда: рисунок (Do), узор (scn) или настройки, где бывает маска (gs) */
export type Call = [name: string, by: 'Do' | 'scn' | 'gs'];
const CALLS = (['Do', 'scn', 'SCN', 'gs'] as const).map((word) => [Array.from(word, (c) => c.charCodeAt(0)), word === 'SCN' ? 'scn' : word] as const);

/**
 * Что вызывают команды. Полный разбор большого чертежа долгий, поэтому ищем сами имена: изредка найдётся лишнее,
 * внутри строки или снимка, зато пропустить ничего нельзя.
 */
export function calls(s: Uint8Array): Call[] {
  const out: Call[] = [];
  for (let i = s.indexOf(0x2f); i >= 0; i = s.indexOf(0x2f, i + 1)) {
    const end = after(s, i);
    const at = gap(s, end);
    const by = CALLS.find(([word]) => word.every((c, k) => s[at + k] === c) && (at + word.length >= s.length || SPACE[s[at + word.length]] || DELIM[s[at + word.length]]));
    if (by) out.push([latin(s, i + 1, end), by[1]]);
  }
  return out;
}

/**
 * Собрать содержимое заново. fn смотрит на команду и отвечает, чем её заменить: '' убирает, null оставляет как есть.
 * Если менять нечего, вернёт null.
 */
export function rewrite(s: Uint8Array, fn: (op: Op, arg: (i: number) => string) => string | null): Uint8Array | null {
  const parts: Uint8Array[] = [];
  let kept = 0;
  for (const op of operators(s)) {
    const next = fn(op, (i) => {
      const a = op.args.at(i);
      return a ? latin(s, a[0], a[1]) : '';
    });
    if (next === null) continue;
    // Команды бывают записаны вплотную: «gs/G8 gs». Новая без пробела приклеилась бы к прошлой.
    const close = next && op.start && !SPACE[s[op.start - 1]] ? ' ' : '';
    parts.push(s.subarray(kept, op.start), Uint8Array.from(close + next, (c) => c.charCodeAt(0)));
    kept = op.end;
  }
  if (!parts.length) return null;
  parts.push(s.subarray(kept));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Словарь из команды без этих ключей. null — их там и не было. */
export function withoutKeys(dict: string, keys: string[]): string | null {
  const s = Uint8Array.from(dict, (c) => c.charCodeAt(0));
  let out = '';
  let kept = 0;
  for (let i = gap(s, 2); i < s.length && s[i] === 0x2f; ) {
    const end = after(s, i);
    const value = gap(s, end);
    const next = gap(s, after(s, value));
    if (keys.includes(latin(s, i + 1, end))) {
      out += latin(s, kept, i);
      kept = next;
    }
    i = next;
  }
  return kept ? out + latin(s, kept, s.length) : null;
}

const N = (s: string) => PDFName.of(s);
export const decode = (o: PDFObject | undefined) => (o instanceof PDFRawStream ? decodePDFRawStream(o).decode() : o instanceof PDFStream ? o.getContents() : new Uint8Array());
const dictOf = (o: PDFObject | undefined) => (o instanceof PDFDict ? o : undefined);

type Fix = (content: Uint8Array, resources: PDFDict | undefined) => Uint8Array | null;

/** Команды страницы. В файле они бывают разрезаны на куски в любом месте, поэтому читаем их целиком. */
export function contentOf({ node, doc: { context } }: PDFPage): Uint8Array {
  const c = node.lookup(N('Contents'));
  const parts = (c instanceof PDFArray ? c.asArray().map((r) => context.lookup(r)) : [c]).map(decode);
  const whole = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0)).fill(10);
  let at = 0;
  for (const p of parts) {
    whole.set(p, at);
    at += p.length + 1;
  }
  return whole;
}

/** Исправить содержимое страницы */
export function fixPage(page: PDFPage, fn: Fix): void {
  const { context } = page.doc;
  const next = fn(contentOf(page), page.node.Resources());
  if (next) page.node.set(N('Contents'), context.register(context.flateStream(next)));
}

/** Тот же рисунок с другими командами внутри */
export function refilled(context: PDFContext, old: PDFStream, content: Uint8Array): PDFStream {
  const fresh = context.flateStream(content);
  for (const [k, v] of old.dict.entries()) if (!['Filter', 'DecodeParms', 'Length'].includes(k.decodeText())) fresh.dict.set(k, v);
  return fresh;
}

/** Тот же рисунок, но перед его командами стоит ещё одна */
export const prefixed = (context: PDFContext, old: PDFStream, command: string): PDFStream => refilled(context, old, concat([Uint8Array.from(command, (c) => c.charCodeAt(0)), decode(old)]));

/** То же для рисунков, которые страницы вставляют целиком: внутри у них такие же команды */
export function fixForms(doc: PDFDocument, fn: Fix): void {
  const { context } = doc;
  for (const [ref, o] of context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFRawStream) || String(o.dict.lookup(N('Subtype'))) !== '/Form') continue;
    const next = fn(decode(o), dictOf(o.dict.lookup(N('Resources'))));
    if (next) context.assign(ref, refilled(context, o, next));
  }
}

/** Метки, на которые ссылается содержимое страниц: слои и подсказки для чтения с экрана */
export function* markLists(doc: PDFDocument): Generator<PDFDict> {
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    const d = o instanceof PDFStream ? o.dict : dictOf(o);
    const list = dictOf(dictOf(d?.lookup(N('Resources')))?.lookup(N('Properties'))) ?? dictOf(d?.lookup(N('Properties')));
    if (list) yield list;
  }
}
