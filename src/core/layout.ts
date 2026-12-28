import type { Box, Glyph } from './pdfium';

/**
 * Из россыпи букв восстанавливаем слова, строки, абзацы и таблицы.
 * На этом держатся экспорт в Word, Excel и Markdown, правка текста и поиск заголовков.
 */

export interface Word extends Box {
  text: string;
  /** Базовая линия */
  by: number;
  /** У слова, стоящего боком: где по ширине листа начинается его первая буква */
  bx?: number;
  size: number;
  font: string;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  mono: boolean;
  color: string;
  angle: number;
  href?: string;
  /** Слово из слоя распознавания: сами буквы нарисованы на снимке под ним */
  hidden?: boolean;
}

export interface Span {
  text: string;
  bold: boolean;
  italic: boolean;
  size: number;
  font: string;
  color: string;
  serif: boolean;
  mono: boolean;
  href?: string;
}

const sameStyle = (a: Omit<Span, 'text'>, b: Omit<Span, 'text'>) => a.bold === b.bold && a.italic === b.italic && a.font === b.font && a.color === b.color && a.href === b.href && Math.abs(a.size - b.size) < 0.6;

export interface Line extends Box {
  text: string;
  words: Word[];
  spans: Span[];
  by: number;
  size: number;
  font: string;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  mono: boolean;
  color: string;
  angle: number;
}

const DENSE = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー々〆\\u3001-\\u301f\\uff01-\\uff60]';
const DENSE_END = new RegExp(DENSE + '$', 'u');
const DENSE_START = new RegExp('^' + DENSE, 'u');
/** Чем соединить два куска текста: в китайском и японском пробелов между словами нет */
export const joint = (a: string, b: string): string => (DENSE_END.test(a) && DENSE_START.test(b) ? '' : ' ');

/** Слово разорвано переносом: «дого-» в конце строки и «вор» в начале следующей. У Chrome и Word чёрточки разные */
export const torn = (a: string, b: string): boolean => /\p{L}[-\u2010]$/u.test(a) && /^\p{Ll}/u.test(b);

export function pageWords(glyphs: Glyph[]): Word[] {
  const words: Word[] = [];
  let cur: Word | null = null;
  let prev: Glyph | null = null;
  const flush = () => {
    if (cur?.text.trim()) words.push(cur);
    cur = null;
  };
  for (const g of glyphs) {
    if (!g.c.trim()) {
      flush();
      prev = null;
      continue;
    }
    if (cur && prev) {
      const rad = (g.angle * Math.PI) / 180;
      // Смещение от предыдущей буквы вдоль строки и поперёк неё
      const dx = g.bx - prev.bx;
      const dy = g.by - prev.by;
      const along = dx * Math.cos(rad) + dy * Math.sin(rad);
      const across = Math.abs(-dx * Math.sin(rad) + dy * Math.cos(rad));
      const advance = Math.max(prev.adv ?? 0, prev.w, prev.size * 0.2);
      const gap = along - advance;
      const styleChange = Math.abs(g.size - prev.size) > 0.6 || g.angle !== prev.angle;
      if (across > g.size * 0.35 || gap > g.size * 0.28 || along < -g.size * 0.3 || g.hidden !== prev.hidden || (styleChange && gap > g.size * 0.05)) flush();
    }
    if (!cur) {
      cur = { text: g.c, x: g.x, y: g.y, w: g.w, h: g.h, by: g.by, size: g.size, font: g.font, bold: g.bold, italic: g.italic, serif: g.serif, mono: g.mono, color: g.color, angle: g.angle, href: g.href, hidden: g.hidden, ...(g.angle && { bx: g.bx }) };
    } else {
      const c: Word = cur;
      const x1 = Math.max(c.x + c.w, g.x + g.w);
      const y1 = Math.max(c.y + c.h, g.y + g.h);
      c.x = Math.min(c.x, g.x);
      c.y = Math.min(c.y, g.y);
      c.w = x1 - c.x;
      c.h = y1 - c.y;
      c.text += g.c;
      c.href ??= g.href;
    }
    prev = g;
  }
  flush();
  return words;
}

/** Буквы каждого слова: слова собраны из них подряд */
export function lettersOf(words: Word[], glyphs: Glyph[]): Glyph[][] {
  const ink = glyphs.filter((g) => g.c.trim());
  let at = 0;
  return words.map((w) => {
    const from = at;
    for (let n = 0; n < w.text.length; at++) n += ink[at].c.length;
    return ink.slice(from, at);
  });
}

/** Собрать слова в строки. gap — разрыв, после которого начинается новая колонка, в долях кегля. */
export function wordsToLines(words: Word[], gap = 1.6): Line[] {
  const straight = words.filter((w) => w.angle < 1 || w.angle > 359);
  const tilted = words.filter((w) => !(w.angle < 1 || w.angle > 359));
  const rows: Word[][] = [];
  // Идём слева направо и цепляем слово к ближайшему по высоте хвосту строки:
  // на чуть наклонённом скане начало и конец строки стоят на разной высоте
  for (const w of [...straight].sort((a, b) => a.x - b.x || a.by - b.by)) {
    let best: Word[] | null = null;
    let near = Infinity;
    for (const r of rows) {
      const last = r[r.length - 1];
      const d = Math.abs(last.by - w.by);
      if (d < Math.min(last.size, w.size) * 0.35 && d < near) [best, near] = [r, d];
    }
    if (best) best.push(w);
    else rows.push([w]);
  }
  rows.sort((a, b) => a[0].by - b[0].by);
  const lines: Line[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let part: Word[] = [];
    for (const w of row) {
      const last = part.at(-1);
      if (last && w.x - (last.x + last.w) > Math.max(last.size, w.size) * gap) {
        lines.push(toLine(part));
        part = [];
      }
      part.push(w);
    }
    if (part.length) lines.push(toLine(part));
  }
  for (const w of tilted) lines.push(toLine([w]));
  return lines;
}

export function toLine(words: Word[]): Line {
  const x = Math.min(...words.map((w) => w.x));
  const y = Math.min(...words.map((w) => w.y));
  const x1 = Math.max(...words.map((w) => w.x + w.w));
  const y1 = Math.max(...words.map((w) => w.y + w.h));
  const spans: Span[] = [];
  const before = (i: number) => (!i ? '' : words[i].x - words[i - 1].x - words[i - 1].w > words[i].size * 0.9 ? ' ' : joint(words[i - 1].text, words[i].text));
  words.forEach((w, i) => {
    const s = spans.at(-1);
    const text = before(i) + w.text;
    if (s && sameStyle(s, w)) s.text += text;
    else {
      // Пробел перед ссылкой остаётся снаружи: иначе его тоже подчеркнёт
      if (s && w.href) s.text += before(i);
      spans.push({ text: s && w.href ? w.text : text, bold: w.bold, italic: w.italic, size: w.size, font: w.font, color: w.color, serif: w.serif, mono: w.mono, ...(w.href ? { href: w.href } : {}) });
    }
  });
  // Главный стиль строки — у самого длинного куска
  const main = [...spans].sort((a, b) => b.text.length - a.text.length)[0];
  return {
    x, y, w: x1 - x, h: y1 - y, words, spans,
    text: words.map((w, i) => before(i) + w.text).join(''),
    by: words[0].by, angle: words[0].angle,
    size: main.size, font: main.font, bold: main.bold, italic: main.italic, serif: main.serif, mono: main.mono, color: main.color,
  };
}

export const pageLines = (glyphs: Glyph[]): Line[] => wordsToLines(pageWords(glyphs));

/* ------------------------------ Абзацы ------------------------------ */

export type Align = 'left' | 'center' | 'right' | 'justify';

export interface Paragraph extends Box {
  kind: 'paragraph';
  lines: Line[];
  align: Align;
  indent: number;
  size: number;
  /** 1..3 — заголовок, 0 — обычный текст */
  heading: number;
  list: 'bullet' | 'number' | null;
  /** Края колонки, в которой стоит абзац */
  left: number;
  right: number;
}

export interface TableBlock extends Box {
  kind: 'table';
  rows: { cells: { text: string; spans: Span[] }[] }[];
  /** Левые границы колонок и правый край текста в каждой */
  columns: number[];
  ends: number[];
  /** Куски текста, из которых таблица собрана */
  lines: Line[];
}

export type Block = Paragraph | TableBlock;

const BULLET = /^[•●▪■◦○–—‣∙·*-]\s+/;
const NUMBER = /^(\d{1,3}|[a-zа-я])[.)]\s+/i;
/** Предложение переходит со строки на строку: в тексте так почти всегда, между ячейками таблицы — почти никогда */
const runsOn = (a: Line, b: Line) => /[\p{L}\d,–—-]$/u.test(a.text) && /^\p{Ll}/u.test(b.text) && !NUMBER.test(b.text);

export function pageBlocks(glyphs: Glyph[], pageWidth: number, bodySize?: number): Block[] {
  const lines = pageLines(glyphs).filter((l) => l.angle < 1 || l.angle > 359);
  if (!lines.length) return [];
  const body = bodySize ?? mainSize(lines);
  const blocks: Block[] = [];
  for (const region of columnsOf(lines, pageWidth)) blocks.push(...regionBlocks(region, body));
  return blocks;
}

export function mainSize(lines: Line[]): number {
  const m = new Map<number, number>();
  for (const l of lines) {
    const s = Math.round(l.size * 2) / 2;
    m.set(s, (m.get(s) ?? 0) + l.text.length);
  }
  return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 12;
}

/**
 * Рекурсивный разрез белыми полосами: сначала ищем широкий вертикальный просвет
 * (колонки газеты), потом читаем каждую колонку сверху вниз.
 */
function columnsOf(lines: Line[], pageWidth: number): Line[][] {
  const sorted = [...lines].sort((a, b) => a.by - b.by || a.x - b.x);
  const out: Line[][] = [];
  let band: Line[] = [];
  let split: number | null = null;
  const flush = () => {
    if (!band.length) return;
    if (split === null) out.push(band);
    else {
      const at = split;
      out.push(band.filter((l) => l.x + l.w / 2 < at), band.filter((l) => l.x + l.w / 2 >= at));
    }
    band = [];
  };
  const gutter = findGutter(sorted, pageWidth);
  if (gutter === null) {
    const part = findColumns(sorted, pageWidth);
    if (!part) return [sorted];
    return [part.above, part.left, part.right, part.below].flatMap((l, i) => (!l.length ? [] : i % 3 ? [l] : columnsOf(l, pageWidth)));
  }
  for (const l of sorted) {
    const crosses = l.x < gutter - 4 && l.x + l.w > gutter + 4;
    const want = crosses ? null : gutter;
    if (want !== split) flush();
    split = want;
    band.push(l);
  }
  flush();
  return out.filter((b) => b.length);
}

/** Просвет между колонками: на большинстве строк он пуст, а слева и справа — сплошной текст */
function findGutter(lines: Line[], pageWidth: number): number | null {
  const long = lines.filter((l) => l.w > pageWidth * 0.18);
  if (long.length < 12) return null;
  let best: { x: number; score: number } | null = null;
  for (let x = pageWidth * 0.3; x <= pageWidth * 0.7; x += 4) {
    const cross = long.filter((l) => l.x < x - 3 && l.x + l.w > x + 3).length;
    const left = long.filter((l) => l.x + l.w <= x + 3).length;
    const right = long.filter((l) => l.x >= x - 3).length;
    if (left < 5 || right < 5 || cross > (left + right) * 0.35) continue;
    const score = Math.min(left, right) - cross;
    if (!best || score > best.score) best = { x, score };
  }
  return best && best.score >= 5 ? best.x : null;
}

const median = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

/**
 * Две колонки на части страницы: сверху заголовок во всю ширину, ниже текст в две колонки, потом таблица.
 * От таблицы колонки отличаются тем, что строки заполняют их почти целиком, а просветы между абзацами стоят на разной высоте.
 */
function findColumns(lines: Line[], pageWidth: number): { above: Line[]; left: Line[]; right: Line[]; below: Line[] } | null {
  if (lines.length < 6) return null;
  let best: { score: number; left: Line[]; right: Line[] } | null = null;
  const wide = (l: Line) => l.w > pageWidth * 0.18;
  const check = (run: Line[], at: number) => {
    if (run.length < 6) return;
    // Режем полосы, пустые сразу в обеих колонках: под колонками может начинаться таблица
    const parts: Line[][] = [];
    let bottom = -Infinity;
    for (const l of run) {
      if (l.y - bottom > l.size * 0.5) parts.push([]);
      parts.at(-1)!.push(l);
      bottom = Math.max(bottom, l.y + l.h);
    }
    for (let i = 0; i < parts.length; i++) for (let j = i; j < Math.min(parts.length, i + 40); j++) {
      const list = parts.slice(i, j + 1).flat();
      const raw = joinStretched(list.filter((l) => l.x + l.w / 2 >= at));
      const left = trim(joinStretched(list.filter((l) => l.x + l.w / 2 < at)), raw);
      const right = trim(raw, left);
      const enough = Math.min(left.filter(wide).length, right.filter(wide).length);
      // Короткие колонки узнаём по предложениям, которые идут через несколько строк
      const small = run.length < 9 || enough < 4;
      if (small && (enough < 2 || !flows(left) || !flows(right))) continue;
      const score = fullness(left) + fullness(right);
      if ((!best || score > best.score) && packed(left) && packed(right) && !sameGaps(left, right, small)) best = { score, left, right };
    }
  };
  for (let at = pageWidth * 0.28; at <= pageWidth * 0.72; at += 4) {
    let run: Line[] = [];
    for (const l of lines) {
      if (l.x < at - 3 && l.x + l.w > at + 3) {
        check(run, at);
        run = [];
      } else run.push(l);
    }
    check(run, at);
  }
  if (!best) return null;
  const { left, right } = best as { left: Line[]; right: Line[] };
  const own = new Set([...left, ...right].flatMap((l) => l.words));
  // Короткая последняя строка абзаца портит счёт, но стоит в той же колонке: возвращаем её на место
  for (const side of [left, right]) {
    const step = median(side.slice(1).map((l, i) => l.by - side[i].by));
    const [x0, x1] = [Math.min(...side.map((l) => l.x)), Math.max(...side.map((l) => l.x + l.w))];
    for (const l of lines) {
      const last = side.at(-1)!;
      if (own.has(l.words[0]) || l.by <= last.by || l.x + l.w < x0 || l.x > x1) continue;
      if (l.by - last.by > step * 1.2 || Math.abs(l.x - x0) > l.size * 0.3 || l.x + l.w > x1 + 1 || Math.abs(l.size - last.size) > 0.8 || l.bold !== last.bold) break;
      side.push(l);
      l.words.forEach((w) => own.add(w));
    }
  }
  const top = Math.min(...[...left, ...right].map((l) => l.by));
  const rest = lines.filter((l) => !own.has(l.words[0]));
  return { above: rest.filter((l) => l.by < top), left, right, below: rest.filter((l) => l.by >= top) };
}

/**
 * При выключке по ширине пробелы в короткой строке растягиваются, и она рассыпается на куски, как строка таблицы.
 * Узнаём её по одинаковым пробелам от края до края и по обычной строке рядом.
 */
function joinStretched(lines: Line[]): Line[] {
  const rows = groupRows(lines);
  if (rows.every((r) => r.length < 2)) return lines;
  const left = Math.min(...lines.map((l) => l.x));
  const right = Math.max(...lines.map((l) => l.x + l.w));
  return rows.flatMap((row, i) => {
    if (row.length < 2) return row;
    const words = row.flatMap((l) => l.words);
    const { size, by } = row[0];
    const gaps = words.slice(1).map((w, k) => w.x - words[k].x - words[k].w);
    const last = words.at(-1)!;
    const near = [rows[i - 1], rows[i + 1]].some((r) => r?.length === 1 && Math.abs(r[0].by - by) < size * 1.9 && Math.abs(r[0].size - size) < 0.8 && r[0].words.length > 2);
    const even = Math.max(...gaps) <= Math.min(...gaps) * 1.3 + 0.5;
    return near && even && words[0].x - left < size * 3 && right - last.x - last.w < size * 0.6 ? [toLine(words)] : row;
  });
}

/** Заголовок над колонками и подпись под ними стоят только с одной стороны и поодаль: в колонку их не берём */
function trim(side: Line[], other: Line[]): Line[] {
  if (side.length < 3 || !other.length) return side;
  const step = median(side.slice(1).map((l, i) => l.by - side[i].by));
  const [first, last] = [Math.min(...other.map((l) => l.by)), Math.max(...other.map((l) => l.by))];
  let [a, z] = [0, side.length];
  // Обычный абзац после отступа остаётся в колонке, строка другого вида или совсем поодаль — нет
  const apart = (p: Line, q: Line) => q.by - p.by > step * (Math.abs(p.size - q.size) > 0.8 || p.bold !== q.bold ? 1.3 : 2.4);
  for (let i = 0; i < side.length - 1 && side[i].by < first - step * 0.5; i++) if (apart(side[i], side[i + 1])) a = i + 1;
  for (let i = side.length - 1; i > a && side[i].by > last + step * 0.5; i--) if (apart(side[i - 1], side[i])) z = i;
  return side.slice(a, z);
}

const fullLines = (side: Line[]) => {
  const [x0, x1] = [Math.min(...side.map((l) => l.x)), Math.max(...side.map((l) => l.x + l.w))];
  return side.filter((l) => x1 - (l.x + l.w) < (x1 - x0) * 0.2).length;
};
/** Полных строк больше, чем коротких: чем сильнее, тем больше похоже на колонку текста */
const fullness = (side: Line[]) => 2 * fullLines(side) - side.length;
const packed = (side: Line[]) => side.length >= 3 && fullLines(side) >= side.length * 0.55 && median(side.slice(1).map((l, i) => l.by - side[i].by)) < median(side.map((l) => l.size)) * 1.9;
const flows = (side: Line[]) => side.length >= 3 && side.slice(1).filter((l, i) => runsOn(side[i], l)).length >= (side.length - 1) * 0.6;

/** Просветы на одной высоте слева и справа бывают между строками таблицы. strict — хватит и одного: строк мало, ошибиться легко. */
function sameGaps(left: Line[], right: Line[], strict: boolean): boolean {
  const gaps = (side: Line[]) => {
    const step = median(side.slice(1).map((l, i) => l.by - side[i].by));
    return side.slice(1).filter((l, i) => l.by - side[i].by > step * 1.25);
  };
  const [a, b] = [gaps(left), gaps(right)];
  const common = a.filter((l) => b.some((r) => Math.abs(r.by - l.by) < l.size * 0.5)).length;
  return common >= (strict ? 1 : 2) && common >= Math.min(a.length, b.length) * 0.6;
}

function regionBlocks(lines: Line[], body: number): Block[] {
  const rows = groupRows(joinStretched(lines));
  const blocks: Block[] = [];
  let i = 0;
  let text: Line[] = [];
  const flushText = () => {
    if (text.length) blocks.push(...paragraphs(text, body));
    text = [];
  };
  while (i < rows.length) {
    const t = tableAt(rows, i);
    if (t) {
      flushText();
      blocks.push(t.block);
      i = t.next;
    } else {
      text.push(...rows[i]);
      i++;
    }
  }
  flushText();
  return blocks;
}

function groupRows(lines: Line[]): Line[][] {
  const rows: Line[][] = [];
  for (const l of [...lines].sort((a, b) => a.by - b.by || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && Math.abs(row[0].by - l.by) < Math.min(row[0].size, l.size) * 0.5) row.push(l);
    else rows.push([l]);
  }
  for (const r of rows) r.sort((a, b) => a.x - b.x);
  return rows;
}

/** Таблица — это несколько строк подряд, разбитых на куски, которые стоят друг под другом */
function tableAt(rows: Line[][], from: number): { block: TableBlock; next: number } | null {
  if (rows[from].length < 2) return null;
  let to = from + 1;
  let misses = 0;
  let lastGood = from;
  while (to < rows.length) {
    const prev = rows[to - 1][0];
    const cur = rows[to][0];
    if (cur.y - (prev.y + prev.h) > Math.max(prev.size, cur.size) * 2.6) break;
    if (rows[to].length >= 2) {
      lastGood = to;
      misses = 0;
    } else if (++misses > 2) break;
    to++;
  }
  const part = rows.slice(from, lastGood + 1);
  if (part.filter((r) => r.length >= 2).length < 2) return null;
  const columns = columnEdges(part.flat());
  if (columns.length < 2) return null;
  // Последняя ячейка тоже бывает в несколько строк
  for (let row = rows[lastGood + 1]; row?.length === 1; row = rows[lastGood + 1]) {
    const seg = row[0];
    const c = columnOf(seg, columns);
    const above = part.flat().filter((l) => columnOf(l, columns) === c).at(-1);
    if (!c || !above || Math.abs(seg.x - above.x) > 3 || Math.abs(seg.size - above.size) > 0.8 || seg.y - (above.y + above.h) > seg.size * 0.6) break;
    part.push(row);
    lastGood++;
  }

  const cells: { text: string; spans: Span[] }[][] = [];
  const ends = columns.map((c) => c);
  for (const row of part) {
    const line: { text: string; spans: Span[] }[] = columns.map(() => ({ text: '', spans: [] }));
    for (const seg of row) {
      const c = columnOf(seg, columns);
      if (!columns[c + 1] || seg.x + seg.w < columns[c + 1]) ends[c] = Math.max(ends[c], seg.x + seg.w);
      line[c].text = line[c].text ? `${line[c].text} ${seg.text}` : seg.text;
      line[c].spans.push(...seg.spans);
    }
    const prev = cells.at(-1);
    // Одинокий кусок без первой колонки — продолжение ячейки сверху
    if (prev && row.length === 1 && !line[0].text) {
      const c = line.findIndex((x) => x.text);
      prev[c].text += (prev[c].text ? ' ' : '') + line[c].text;
      prev[c].spans.push(...line[c].spans);
    } else cells.push(line);
  }
  const all = part.flat();
  const x = Math.min(...all.map((l) => l.x));
  const y = Math.min(...all.map((l) => l.y));
  return {
    block: { kind: 'table', rows: cells.map((c) => ({ cells: c })), columns, ends, lines: all, x, y, w: Math.max(...all.map((l) => l.x + l.w)) - x, h: Math.max(...all.map((l) => l.y + l.h)) - y },
    next: lastGood + 1,
  };
}

/** Левые границы колонок: проекция кусков на ось x, просветы между пятнами — границы */
function columnEdges(segs: Line[]): number[] {
  const spans = segs.map((s) => [s.x, s.x + s.w] as [number, number]).sort((a, b) => a[0] - b[0]);
  // Широкие куски (объединённые ячейки) склеили бы соседние колонки
  const widths = spans.map(([a, b]) => b - a).sort((a, b) => a - b);
  const cap = widths[Math.floor(widths.length * 0.9)] * 1.2 + 1;
  const merged: [number, number][] = [];
  for (const [a, b] of spans) {
    if (b - a > cap && spans.length > 6) continue;
    const last = merged.at(-1);
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  return merged.map(([a]) => a);
}

export function columnOf(seg: Line, edges: number[]): number {
  let c = 0;
  edges.forEach((e, i) => {
    if (seg.x >= e - 2) c = i;
  });
  return c;
}

function paragraphs(lines: Line[], body: number): Paragraph[] {
  const left = Math.min(...lines.map((l) => l.x));
  const right = Math.max(...lines.map((l) => l.x + l.w));
  const out: Paragraph[] = [];
  let cur: Line[] = [];
  const flush = () => {
    if (cur.length) out.push(finish(cur, left, right, body));
    cur = [];
  };
  // У заголовка и у врезки правый край свой: по нему видно, оборвана строка нарочно или следующее слово на ней не поместилось
  const edge = new Map<Line, number>();
  for (let i = 0; i < lines.length;) {
    let j = i + 1;
    while (j < lines.length && Math.abs(lines[j].size - lines[j - 1].size) < 0.8 && lines[j].bold === lines[j - 1].bold && lines[j].by > lines[j - 1].by && lines[j].by - lines[j - 1].by < lines[j].size * 1.9) j++;
    const set = lines.slice(i, j);
    const x = Math.max(...set.map((l) => l.x + l.w));
    set.forEach((l) => edge.set(l, x));
    i = j;
  }
  for (const l of lines) {
    const prev = cur.at(-1);
    if (prev) {
      const leading = l.by - prev.by;
      const lead = cur.length > 1 ? cur[1].by - cur[0].by : l.size * 1.45;
      const centered = isCentered(prev, left, right) && isCentered(l, left, right);
      const shortPrev = right - (prev.x + prev.w) > (right - left) * 0.14;
      // Длинная строка без точки, а следующая со строчной буквы: предложение продолжается, даже если край рваный
      const goesOn = prev.words.length > 5 && /[\p{L}\d]$/u.test(prev.text) && /^\p{Ll}/u.test(l.text) && !NUMBER.test(l.text);
      const loud = l.size > body * 1.12 || (l.bold && prev.bold);
      const wrapped = runsOn(prev, l) && prev.words.length > (loud ? 1 : 3) && prev.x + prev.w + l.size * 0.25 + l.words[0].w > edge.get(l)! - 1;
      const indented = l.x - Math.min(...cur.map((c) => c.x)) > l.size * 0.9 && !centered;
      const newItem = BULLET.test(l.text) || NUMBER.test(l.text);
      if (
        Math.abs(l.size - prev.size) > 0.8 ||
        l.bold !== prev.bold && (l.spans.length === 1 && prev.spans.length === 1) ||
        leading > Math.max(lead * 1.3, l.size * 1.9) ||
        leading < 0 ||
        newItem ||
        (!centered && (indented || (shortPrev && !/[,\-–—]$/.test(prev.text) && !goesOn && !wrapped)))
      ) flush();
    }
    cur.push(l);
  }
  flush();
  return out;
}

const isCentered = (l: Line, left: number, right: number) => {
  const a = l.x - left;
  const b = right - (l.x + l.w);
  return a > l.size * 1.5 && Math.abs(a - b) < l.size * 1.5;
};

function finish(lines: Line[], left: number, right: number, body: number): Paragraph {
  const x = Math.min(...lines.map((l) => l.x));
  const y = lines[0].y;
  const x1 = Math.max(...lines.map((l) => l.x + l.w));
  const size = mainSize(lines);
  const width = right - left;
  let align: Align = 'left';
  if (lines.every((l) => isCentered(l, left, right))) align = 'center';
  else if (lines.every((l) => l.x - left > width * 0.3 && Math.abs(right - l.x - l.w) < l.size)) align = 'right';
  else if (lines.length > 2 && lines.slice(0, -1).every((l) => Math.abs(right - l.x - l.w) < l.size * 0.8)) align = 'justify';
  const text = lines[0].text;
  const ratio = size / body;
  const short = lines.length <= 3 && lines.reduce((s, l) => s + l.text.length, 0) < 180;
  const heading = !short ? 0 : ratio >= 1.6 ? 1 : ratio >= 1.3 ? 2 : ratio >= 1.12 || (lines.every((l) => l.bold) && lines.length <= 2 && !/[.;,]$/.test(text)) ? 3 : 0;
  const list = BULLET.test(text) ? 'bullet' : NUMBER.test(text) && !heading ? 'number' : null;
  const indent = align === 'left' || align === 'justify' ? (lines.length > 1 ? lines[0].x - lines[1].x : lines[0].x - left) : 0;
  return { kind: 'paragraph', lines, align, indent: Math.max(0, indent), size, heading, list, left, right, x, y, w: x1 - x, h: lines.at(-1)!.y + lines.at(-1)!.h - y };
}

/** Склеить строки абзаца: перенос «дого-/вор» превращается в «договор» */
export function paragraphSpans(p: Paragraph): Span[] {
  const out: Span[] = [];
  p.lines.forEach((l, i) => {
    l.spans.forEach((s, k) => {
      const copy = { ...s };
      if (i > 0 && k === 0) {
        const last = out.at(-1)!;
        if (torn(last.text, copy.text)) last.text = last.text.slice(0, -1);
        else if (copy.href && copy.href !== last.href) last.text += joint(last.text, copy.text);
        else copy.text = joint(last.text, copy.text) + copy.text;
      }
      const last = out.at(-1);
      if (last && sameStyle(last, copy)) last.text += copy.text;
      else out.push(copy);
    });
  });
  return out;
}

export const paragraphText = (p: Paragraph): string => paragraphSpans(p).map((s) => s.text).join('').trim();
