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
  /** Место слова отражено слева направо */
  mirrored?: boolean;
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

/** Арабское письмо и иврит: следующая буква стоит левее */
export const BACKWARDS = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/** Слово разорвано переносом: «дого-» в конце строки и «вор» в начале следующей. У Chrome и Word чёрточки разные */
export const torn = (a: string, b: string): boolean => /\p{L}[-\u2010]$/u.test(a) && /^\p{Ll}/u.test(b);
/** Слова, в которых дефис стоит и посреди строки */
const HYPHENED = /^["«(]?(из-(за|под)|кое-\p{L}+|во-(первых|вторых)|в-третьих|\p{L}+-(либо|нибудь|таки)|(как\p{L}{0,3}|кто|ко[гм]о|кому|кем|что|чего|чему|чем|где|когда|куда|откуда|почему|зачем|чей|чья|чьё|сколько)-то|\p{L}+-(\p{L}|of|to|by|in|on|up|the|and|for|und|et|en|de|do)-.+)[^\p{L}]*$/iu;
/** Первая половина перенесённого слова a, какой она станет, если дописать к ней вторую: «дого-» и «вор», но «из-» и «за» */
export const halfOf = (a: string, b: string): string => (HYPHENED.test(`${/\S+$/.exec(a)![0].replace(/\u2010$/, '-')}${/^\S+/.exec(b)![0]}`) ? a : a.slice(0, -1));

export function pageWords(glyphs: Glyph[]): Word[] {
  const words: Word[] = [];
  let cur: Word | null = null;
  let prev: Glyph | null = null;
  let back = false;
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
      back = along < 0 && BACKWARDS.test(prev.c + g.c);
      const left = back ? g : prev;
      const gap = (back ? -along : along) - Math.max(left.adv ?? 0, left.w, left.size * 0.2);
      const styleChange = Math.abs(g.size - prev.size) > 0.6 || g.angle !== prev.angle;
      if (across > g.size * 0.35 || gap > g.size * 0.28 || (!back && along < -g.size * 0.3) || g.hidden !== prev.hidden || (styleChange && gap > g.size * 0.05)) flush();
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
      // Место слова отмечаем по его левому концу
      if (back && c.angle) [c.bx, c.by] = [g.bx, g.by];
    }
    prev = g;
  }
  flush();
  return words;
}

/** Длина слова вдоль строки. У слова под углом рамка и шире, и выше его самого. */
export function lengthOf({ w, h, angle = 0, size = 0 }: { w: number; h: number; angle?: number; size?: number }): number {
  if (!angle) return w;
  const [sin, cos] = [Math.sin, Math.cos].map((f) => Math.abs(f((angle * Math.PI) / 180)));
  const both = cos * cos - sin * sin;
  // Около 45° стороны рамки почти равны, и высоту букв из них не узнать: берём её по размеру
  const length = Math.abs(both) > 0.2 ? (w * cos - h * sin) / both : cos > sin ? (w - size * sin) / cos : (h - size * cos) / sin;
  return Math.max(length, size * 0.2);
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

/**
 * Буквы без второго слоя распознавания. Лист мог пройти через две программы, и тогда каждое слово записано дважды, одно поверх
 * другого, а нарисовано на снимке один раз. Оставляем слова, записанные первыми.
 */
export function single(glyphs: Glyph[]): Glyph[] {
  if (!glyphs.some((g) => g.hidden)) return glyphs;
  const words = pageWords(glyphs);
  const own = lettersOf(words, glyphs);
  const kept: Word[] = [];
  const extra = new Set<Glyph>();
  for (const [i, w] of words.entries()) {
    if (!w.hidden) continue;
    const rad = (w.angle * Math.PI) / 180;
    const [sin, cos] = [Math.sin(rad), Math.cos(rad)];
    const length = lengthOf(w);
    let taken = 0;
    for (const o of kept) {
      const [dx, dy] = [(o.bx ?? o.x) - (w.bx ?? w.x), o.by - w.by];
      // Слово другого размера или под другим углом сюда просто попало: так лежит надпись через весь лист
      if (Math.abs(dy * cos - dx * sin) > w.size * 0.35 || Math.abs(Math.log(o.size / w.size)) > 0.5 || Math.cos(((o.angle - w.angle) * Math.PI) / 180) < 0.98) continue;
      const from = dx * cos + dy * sin;
      taken += Math.max(0, Math.min(from + lengthOf(o), length) - Math.max(from, 0));
    }
    if (taken > length / 2) for (const g of own[i]) extra.add(g);
    else kept.push(w);
  }
  return extra.size ? glyphs.filter((g) => !extra.has(g)) : glyphs;
}

/** Середина списка, где у каждого значения свой вес */
function weighted(list: { v: number; weight: number }[]): number {
  let rest = list.reduce((s, x) => s + x.weight, 0) / 2;
  return [...list].sort((a, b) => a.v - b.v).find((x) => (rest -= x.weight) <= 0)?.v ?? 0;
}

/**
 * Наклон строк по шагам от слова к слову. Перескок между строками одной клетки тоже похож на шаг, и в таблице из многих
 * колонок таких немало. Но шагов вдоль строк больше, и наклон у них один: верим самой плотной кучке.
 */
function thickest(steps: { v: number; weight: number }[]): number {
  const sorted = [...steps].sort((a, b) => a.v - b.v);
  let [from, best]: [number, typeof sorted] = [0, []];
  for (const [i, s] of sorted.entries()) {
    while (s.v - sorted[from].v > 0.03) from++;
    if (i - from >= best.length) best = sorted.slice(from, i + 1);
  }
  return weighted(best);
}

/** Лист под углом. Место на выпрямленном листе и место на самом листе — одно и то же, посчитанное по-разному. */
export interface Lean {
  /** На сколько сдвинуть слово, чтобы оно встало прямо */
  shift(w: Pick<Word, 'x' | 'w' | 'by'>): [number, number];
  /** Где на самом листе стоит точка выпрямленного */
  real(x: number, y: number): [number, number];
  /** Наклон строк на этой высоте выпрямленного листа, в градусах по часовой стрелке */
  angle(y: number): number;
}

/**
 * На снимке под углом строки идут вкось: конец одной стоит на высоте начала другой. Прежде чем искать строки и таблицы,
 * лист мысленно выпрямляем. null — лист и так прямой.
 */
function leveling(words: Word[]): Lean | null {
  // Буквы, напечатанные без поворота, стоят прямо, как бы ни шли их строки. Косым бывает только снимок, а его слова распознаны.
  if (words.filter((w) => w.hidden).length * 2 <= words.length) return null;
  // Слова идут в порядке чтения, поэтому рядом в списке почти всегда соседи по строке
  const steps = words.slice(1).flatMap((w, i) => {
    const [a, b] = words[i].x < w.x ? [words[i], w] : [w, words[i]];
    // Влево от соседа следующее слово стоит только в письме справа налево, а в остальных это уже новая строка
    if (b !== w && !BACKWARDS.test(w.text)) return [];
    const [run, gap, size] = [b.x + b.w / 2 - a.x - a.w / 2, b.x - a.x - a.w, Math.min(a.size, b.size)];
    return run > 0 && gap > size * -0.3 && gap < size * 4 && Math.abs(b.by - a.by) < size * 0.5 + run * 0.3 ? [{ v: (b.by - a.by) / run, weight: run, y: (a.by + b.by) / 2 }] : [];
  });
  if (steps.length < 3 || steps.every((s) => Math.abs(s.v) < 0.002)) return null;
  // Снизу листа строки бывают круче, чем сверху: телефон держали не точно над серединой
  steps.sort((a, b) => a.y - b.y);
  const third = Math.floor(steps.length / 3);
  const ends = [steps.slice(0, third), steps.slice(-third)].map((list) => ({ y: weighted(list.map((s) => ({ v: s.y, weight: s.weight }))), v: thickest(list) }));
  const usual = thickest(steps);
  const more = third > 7 && ends[1].y - ends[0].y > 150 ? (ends[1].v - ends[0].v) / (ends[1].y - ends[0].y) : 0;
  const center = more ? (ends[0].y + ends[1].y) / 2 : 0;
  const slope = (y: number) => (more ? (ends[0].v + ends[1].v) / 2 : usual) + more * (Math.max(ends[0].y, Math.min(ends[1].y, y)) - center);
  if (Math.max(Math.abs(slope(ends[0].y)), Math.abs(slope(ends[1].y))) < 0.004) return null;
  const middle = (list: number[]) => (Math.min(...list) + Math.max(...list)) / 2;
  const [cx, cy] = [middle(words.flatMap((w) => [w.x, w.x + w.w])), middle(words.map((w) => w.by))];
  return {
    shift: (w) => {
      const x = w.x + w.w / 2 - cx;
      let y = w.by;
      for (let n = 0; n < 3; n++) y = w.by - slope(y) * x;
      return [slope(cy) * (y - cy), y - w.by];
    },
    real: (x, y) => {
      const at = x - slope(cy) * (y - cy);
      return [at, y + slope(y) * (at - cx)];
    },
    angle: (y) => (Math.atan(slope(y)) * 180) / Math.PI,
  };
}

/** Собрать слова в строки. gap — разрыв, после которого начинается новая колонка, в долях кегля. */
export function wordsToLines(words: Word[], gap = 1.6): Line[] {
  const straight = words.filter((w) => w.angle < 1 || w.angle > 359);
  const tilted = words.filter((w) => !(w.angle < 1 || w.angle > 359));
  const level = leveling(straight);
  const by = new Map(straight.map((w) => [w, level ? w.by + level.shift(w)[1] : w.by]));
  const rows: Word[][] = [];
  // Идём слева направо и цепляем слово к ближайшему по высоте хвосту строки:
  // на чуть наклонённом скане начало и конец строки стоят на разной высоте
  for (const w of [...straight].sort((a, b) => a.x - b.x || by.get(a)! - by.get(b)!)) {
    let best: Word[] | null = null;
    let near = Infinity;
    for (const r of rows) {
      const last = r[r.length - 1];
      const d = Math.abs(by.get(last)! - by.get(w)!);
      if (d < Math.min(last.size, w.size) * 0.35 && d < near) [best, near] = [r, d];
    }
    if (best) best.push(w);
    else rows.push([w]);
  }
  rows.sort((a, b) => by.get(a[0])! - by.get(b[0])!);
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

/** Слова строки в порядке чтения. Письмо справа налево и латиница идут в ней каждое в свою сторону, а сама строка — туда, куда большинство слов */
function asRead(words: Word[]): Word[] {
  const back = (w: Word) => BACKWARDS.test(w.text);
  if (!words.some(back)) return words;
  const row = words[0].mirrored ? [...words].reverse() : words;
  const spoken = new Set(row.filter((w) => /\p{L}/u.test(w.text)));
  const whole = [...spoken].filter(back).length * 2 >= spoken.size;
  const guest = (w?: Word) => !!w && spoken.has(w) && back(w) !== whole;
  const parts: Word[][] = [];
  for (let i = 0, j = 0; i < row.length; i = j) {
    j = i + 1;
    if (guest(row[i])) {
      while (j < row.length && (guest(row[j]) || !spoken.has(row[j]))) j++;
      // В обычной строке число за таким куском к нему уже не относится
      while (!whole && !guest(row[j - 1])) j--;
    }
    parts.push(row.slice(i, j));
  }
  return whole ? parts.reverse().flat() : parts.flatMap((p) => p.reverse());
}

export function toLine(words: Word[]): Line {
  const x = Math.min(...words.map((w) => w.x));
  const y = Math.min(...words.map((w) => w.y));
  const x1 = Math.max(...words.map((w) => w.x + w.w));
  const y1 = Math.max(...words.map((w) => w.y + w.h));
  const spans: Span[] = [];
  const read = asRead(words);
  const before = (i: number) => {
    if (!i) return '';
    const [a, b] = [read[i - 1], read[i]];
    return Math.max(b.x - a.x - a.w, a.x - b.x - b.w) > b.size * 0.9 ? ' ' : joint(a.text, b.text);
  };
  read.forEach((w, i) => {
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
    text: read.map((w, i) => before(i) + w.text).join(''),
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
/** Сокращение, после которого называют номер: «в п. 4.2. Договора» */
const REFERS = /(^|[^\p{L}])(пп?|ст|ч|гл|см|рис|табл|разд|прил|arts?|sec|cl|no|nr|n|abs|ziff|kap|fig|tab|para?|n[uú]m)\.$/iu;
const CLAUSE = /^(\d{1,2}(?:\.\d{1,2}){1,4})(?:[.)]\s*|\s+)["«„“(]?(?:(\p{Lu})|\p{L})/u;
/** После 1.1 идёт 1.2 */
function follows(a: string, b: string): boolean {
  const [x, y] = [a, b].map((s) => s.split('.').map(Number));
  return x.length === y.length && x.every((v, i) => y[i] - v === +(i === x.length - 1));
}
/** Начинает ли строка новый пункт: «1.2. Заказчик», «5.1.1. документы». Похожее число бывает и посреди предложения: «не ниже / 2.5 Гбит». */
function opensClause(l: Line, prev: Line, first: Line): boolean {
  const number = CLAUSE.exec(l.text);
  if (!number) return false;
  if (/[:;]$/.test(prev.text) || (number[2] && /[.!?]["»”)]?$/.test(prev.text) && !REFERS.test(prev.text))) return true;
  // Пункты перечисляют и через запятую, а на плохом снимке за неё сходит и точка
  const before = CLAUSE.exec(first.text);
  return !!before && /\D,$/.test(prev.text) && follows(before[1], number[1]);
}
/** Предложение переходит со строки на строку: в тексте так почти всегда, между ячейками таблицы — почти никогда */
const runsOn = (a: Line, b: Line) => /[\p{L}\d,–—-]$/u.test(a.text) && /^\p{Ll}/u.test(b.text) && !NUMBER.test(b.text);

export const pageBlocks = (glyphs: Glyph[], pageWidth: number, bodySize?: number): Block[] => lineBlocks(pageLines(glyphs), pageWidth, bodySize);

export function lineBlocks(all: Line[], pageWidth: number, bodySize?: number): Block[] {
  const lines = all.filter((l) => l.angle < 1 || l.angle > 359);
  if (!lines.length) return [];
  const body = bodySize ?? mainSize(lines);
  const [flat, back] = leveled(lines);
  return columnsOf(flat, 0, pageWidth).flatMap((region) => regionBlocks(region, body)).map((b) => {
    if (flat === lines) return b;
    // Отступы и колонки остаются выпрямленными, а сами строки стоят там, где они на листе
    const real = b.lines.map(back);
    const { x, y, w, h } = toLine(real.flatMap((l) => l.words));
    return { ...b, x, y, w, h, lines: real };
  });
}

/** Строки такими, какими они были бы на прямом листе, как вернуть их обратно и сам наклон, если он есть */
export function leveled(lines: Line[]): [lines: Line[], back: (l: Line) => Line, lean: Lean | null] {
  const level = leveling(lines.flatMap((l) => l.words));
  if (!level) return [lines, (l) => l, null];
  const own = new Map<Word, Word>();
  const flat = lines.map((l) => toLine(l.words.map((w) => {
    const [dx, dy] = level.shift(w);
    const f = { ...w, x: w.x + dx, y: w.y + dy, by: w.by + dy };
    own.set(f, w);
    return f;
  })));
  return [flat, (l) => toLine(l.words.map((w) => own.get(w)!)), level];
}

type Seen = Box & { text: string; by?: number; size?: number; angle?: number };

/**
 * Распознанный лист в порядке чтения: колонка за колонкой, а надписи поперёк листа в конце. own — какое слово из списка чему равно.
 * Лист справа налево раскладываем в зеркале: у него и слова в строке, и колонки, и ячейки таблицы идут справа налево.
 */
function readSeen(words: Seen[], width: number) {
  const lettered = words.filter((w) => /\p{L}/u.test(w.text));
  const back = lettered.filter((w) => BACKWARDS.test(w.text)).length > lettered.length / 2;
  // О шрифте снимок молчит, а линию строки и размер, если их не измерили, считаем от рамки слова
  const own = new Map(words.map((w, i): [Word, number] => [{
    font: '', bold: false, italic: false, serif: false, mono: false, color: '', hidden: true, ...w,
    x: back ? width - w.x - w.w : w.x, by: w.by ?? w.y + w.h * 0.8, size: w.size ?? w.h, angle: w.angle ?? 0, mirrored: back,
  }, i]));
  const lines = wordsToLines([...own.keys()]);
  return { blocks: lineBlocks(lines, width), cross: lines.filter((l) => !(l.angle < 1 || l.angle > 359)), own };
}

/** Текст распознанных слов: строки таблицы через табуляцию */
export function layerText(words: Seen[], width: number): string {
  const { blocks, cross } = readSeen(words, width);
  return [...blocks.map((b) => (b.kind === 'table' ? b.rows.map((r) => r.cells.map((c) => c.text).join('\t')) : b.lines.map((l) => l.text)).join('\n')), ...cross.map((l) => l.text)].join('\n\n');
}

/** Те же слова в порядке чтения */
export function inOrder<T extends Seen>(words: T[], width: number): T[] {
  const { blocks, cross, own } = readSeen(words, width);
  return [...blocks.flatMap((b) => b.lines), ...cross].flatMap((l) => {
    const at = l.words.map((w) => own.get(w)!);
    // Среди слов справа налево числа и латиница идут слева направо, и порядок в такой строке знает только тот, кто её читал
    return BACKWARDS.test(l.text) ? at.sort((a, b) => a - b) : at;
  }).map((i) => words[i]);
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
 * (колонки газеты), потом читаем каждую колонку сверху вниз. x и w — где стоит и какой ширины та часть листа, которую режем.
 */
function columnsOf(lines: Line[], x: number, w: number): Line[][] {
  if (!lines.length) return [];
  const sorted = [...lines].sort((a, b) => a.by - b.by || a.x - b.x);
  // Половину листа режем так же: колонок бывает и три, и четыре
  const halves = (list: Line[], at: number) => [...columnsOf(list.filter((l) => center(l) < at), x, at - x), ...columnsOf(list.filter((l) => center(l) >= at), at, x + w - at)];
  const cards = findCards(groupRows(sorted), x, w);
  if (cards) return [...columnsOf(cards.above, x, w), ...halves(cards.both, cards.at), ...columnsOf(cards.below, x, w)];
  const gutter = findGutter(sorted, x, w);
  if (gutter === null) {
    const part = findColumns(sorted, x, w);
    return part ? [...columnsOf(part.above, x, w), ...halves([...part.left, ...part.right], part.at), ...columnsOf(part.below, x, w)] : [sorted];
  }
  const own = sorted.flatMap((l) => cut(l, gutter));
  const sides = [own.filter((l) => !crosses(l, gutter) && center(l) < gutter), own.filter((l) => !crosses(l, gutter) && center(l) >= gutter)];
  const rows = groupRows([...own.filter((l) => crosses(l, gutter)), ...sides.flatMap((side) => (side.length ? joinStretched(side) : side))]);
  const whole = rows.map((r) => r.some((l) => crosses(l, gutter)));
  // Под колонками бывает таблица. Пополам её не делим, а узнаём по строкам из трёх и более частей. Между ними стоят строки покороче:
  // длинная ячейка продолжается, пустая молчит. Но куски и там начинаются под кусками строк выше
  for (let i = 0; i < rows.length; i++) {
    const known: number[] = [];
    const fits = (r: Line[] | undefined, top: Line, far: number) => !!r && r[0].by - top.by < r[0].size * far && (r.length > 2 || r.every((l) => known.some((x) => Math.abs(l.x - x) < l.size * 0.3)));
    let [full, end] = [0, i];
    for (let j = i; rows[j].length > 2 || full; j++) {
      if (rows[j].length > 2) {
        full++;
        end = j + 1;
        known.push(...rows[j].map((l) => l.x));
      }
      if (!fits(rows[j + 1], rows[j][0], 3.6)) break;
    }
    if (full < 3) continue;
    // Последняя ячейка тоже бывает в несколько строк
    while (fits(rows[end], rows[end - 1][0], 1.5)) end++;
    if (together(rows, gutter, rows.slice(i, end))) whole.fill(true, i, end);
    i = end - 1;
  }
  const out: Line[][] = [];
  for (let i = 0, j = 0; i < rows.length; i = j) {
    while (j < rows.length && whole[j] === whole[i]) j++;
    const band = rows.slice(i, j).flat();
    out.push(...(whole[i] ? [band] : halves(band, gutter)));
  }
  return out;
}

/** Из чего сложена строка: почта или адрес сайта, число, слова — и набраны ли они жирным. Одно и то же несколько раз подряд — это одно */
function look(row: Line[]): string {
  const kinds = row.map(({ text, bold }) => {
    const [digits, letters] = [/\d/g, /\p{L}/gu].map((r) => text.match(r)?.length ?? 0);
    return (bold ? 'b' : '') + (/@|www\.|:\/\//.test(text) ? '@' : digits > letters ? '0' : 'a');
  });
  const unit = kinds.findIndex((_, n) => n > 0 && kinds.every((k, i) => k === kinds[i % n]));
  return kinds.slice(0, unit < 0 ? undefined : unit).join(' ');
}

/**
 * Карточки в две колонки и больше: визитки, меню, реквизиты сторон. По строке в них одно и то же — имя против имени, телефон против
 * телефона, — а вниз по колонке разное. В таблице наоборот: вниз по столбцу одно и то же, а соседние столбцы о разном.
 */
function findCards(rows: Line[][], x0: number, width: number): { at: number; above: Line[]; both: Line[]; below: Line[] } | null {
  let best: { score: number; at: number; from: number; to: number } | null = null;
  const starts = new Map<number, number>();
  for (const l of rows.flatMap((r) => r.slice(1))) starts.set(Math.round(l.x), (starts.get(Math.round(l.x)) ?? 0) + 1);
  for (const [start, times] of starts) {
    const at = start - 1;
    if (times < 3 || at < x0 + width * 0.28 || at > x0 + width * 0.72) continue;
    let [score, from, more, last] = [0, 0, Infinity, ['', '']];
    let [both, changes] = [0, 0];
    rows.forEach((r, i) => {
      const { left, right, over } = apart(r, at);
      if (!over && !(left.length && right.length)) return;
      if (score <= 0) [score, from, more, last, both, changes] = [0, i, Infinity, ['', ''], 0, 0];
      const looks = [look(left), look(right)];
      // Шапка таблицы под карточками тоже из одних слов, но стоят они на своих местах, а не там же, где в соседней колонке
      const same = !over && looks[0] === looks[1] && right[0].x < start + right[0].size * 0.5 && right.length <= left.length * more
        && left.every((l, n) => !right[n] || [0, 1].some((k) => Math.abs(l.x + l.w * k - left[0].x - right[n].x - right[n].w * k + right[0].x) < l.size));
      if (!same) {
        score -= 4;
        return;
      }
      score++;
      both++;
      if (both > 1 && looks.every((t, k) => t !== last[k])) changes++;
      [more, last] = [right.length / left.length, looks];
      if (score > 4 && score > (best?.score ?? 0) && changes > 2 && changes >= (both - 1) * 0.4) best = { score, at, from, to: i };
    });
  }
  if (!best) return null;
  const { at, from, to } = best as { at: number; from: number; to: number };
  const found = rows.slice(from, to + 1).map((r) => apart(r, at));
  // Одна колонка бывает длиннее, а карточки — из разного числа строк. Всё, что стоит в тех же колонках и не дальше обычного, тоже их
  const far = Math.max(...found.slice(1).map((_, i) => rows[from + i + 1][0].by - rows[from + i][0].by)) * 1.1;
  const edges = [0, 1].map((k) => median(found.flatMap((s) => [s.left, s.right][k].slice(0, 1).map((l) => l.x))));
  const most = Math.max(...found.map((s) => s.left.length + s.right.length));
  const ours = (r: Line[]) => {
    const { left, right, over } = apart(r, at);
    return !over && left.length + right.length <= most && [left, right].every((side, k) => !side.length || Math.abs(side[0].x - edges[k]) < side[0].size * 0.5);
  };
  let [top, end] = [from, to + 1];
  while (top > 0 && rows[top][0].by - rows[top - 1][0].by < far && ours(rows[top - 1])) top--;
  while (end < rows.length && rows[end][0].by - rows[end - 1][0].by < far && ours(rows[end])) end++;
  return { at, above: rows.slice(0, top).flat(), both: rows.slice(top, end).flat().flatMap((l) => cut(l, at)), below: rows.slice(end).flat() };
}

/** Что стоит в строке слева от просвета, что справа и нет ли куска прямо поперёк него */
function apart(row: Line[], x: number): { left: Line[]; right: Line[]; over: boolean } {
  const own = row.flatMap((l) => cut(l, x));
  return { left: own.filter((l) => center(l) < x), right: own.filter((l) => center(l) >= x), over: own.some((l) => crosses(l, x)) };
}

const center = (l: Line) => l.x + l.w / 2;
const crosses = (l: Line, x: number) => l.x < x - 3 && l.x + l.w > x + 3;
/** У газет просвет между колонками не шире кегля, и соседние строки слиты в одну. Режем её, если на этом месте в ней разрыв */
function cut(l: Line, x: number): Line[] {
  const i = l.words.findIndex((w) => w.x > x - 3);
  const end = i > 0 ? l.words[i - 1].x + l.words[i - 1].w : Infinity;
  return end < x + 3 && l.words[i].x - end > l.size * 0.9 ? [toLine(l.words.slice(0, i)), toLine(l.words.slice(i))] : [l];
}

/** Просвет между колонками: на большинстве строк он пуст, а слева и справа — сплошной текст */
function findGutter(lines: Line[], x0: number, width: number): number | null {
  // Короче бывают номера и отдельные слова, а строки колонок длиннее, даже когда колонок шесть
  const long = (l: Line) => l.w > width * 0.12;
  if (lines.filter(long).length < 6) return null;
  const strips = groupRows(lines);
  let best: { x: number; to: number; score: number } | null = null;
  for (let x = x0 + width * 0.3; x <= x0 + width * 0.7; x += 4) {
    // Спрашиваем только соседей просвета: дальняя ячейка таблицы о нём ничего не говорит. А поперёк него не стоит ничего, даже цена или дата
    const parts = strips.flatMap((r) => {
      const own = r.flatMap((l) => cut(l, x));
      return [...own.filter((l) => crosses(l, x)), ...[...own.filter((l) => l.x + l.w <= x + 3).slice(-1), ...own.filter((l) => l.x >= x - 3).slice(0, 1)].filter(long)];
    });
    const cross = parts.filter((l) => crosses(l, x)).length;
    const left = parts.filter((l) => l.x + l.w <= x + 3).length;
    const right = parts.filter((l) => l.x >= x - 3).length;
    if (parts.length < 12 || left < 5 || right < 5 || cross > (left + right) * 0.35) continue;
    const score = Math.min(left, right) - cross;
    if (!best || score > best.score) best = { x, to: x, score };
    else if (score === best.score && x - best.to < 5) best.to = x;
  }
  if (!best || best.score < 5) return null;
  // Посередине пустой полосы: у её края выключенная по ширине строка потеряла бы последнее слово
  const at = (best.x + best.to) / 2;
  return together(groupRows(lines.flatMap((l) => cut(l, at))), at) ? null : at;
}

/** С заглавной пишут и новую запись, и немецкое существительное, а со строчной — почти всегда продолжение */
const capital = ({ text }: Line) => /^[^\p{L}(]*\p{Lu}/u.test(text);
/** Пункт списка: «1.», «•», «[12]» */
const listed = ({ text }: Pick<Line, 'text'>) => NUMBER.test(text) || BULLET.test(text) || /^\[\d{1,3}\]/.test(text);

/**
 * Продолжает ли строка предыдущую: первому слову там уже не хватило места. Верим этому, когда строка начинается не с заглавной,
 * а остальные такие строки пока под вопросом: с заглавной пишут и новую запись, и немецкое существительное. Но если несомненных
 * среди них хотя бы шестая часть или до края доходят почти все строки, это сплошной текст, и вопросов нет.
 */
function carried(side: Line[], alone = true): { on: Set<Line>; maybe: Set<Line>; solid: boolean } {
  const [on, full] = [new Set<Line>(), new Set<Line>()];
  // Время, дата или номер в первой ячейке — не продолжение предложения, хотя начинается строка и не с заглавной
  const cell = (l: Line) => {
    const i = l.words.findIndex((w, n) => n > 0 && w.x - l.words[n - 1].x - l.words[n - 1].w > l.size * 0.7);
    return i > 0 && !l.words.slice(0, i).some((w) => /\p{L}/u.test(w.text));
  };
  // Номер телефона или сумма без единого слова — тоже ячейка, а «12 Ручка» — строка с номером
  const small = (l: Line) => /\p{L}/u.test(l.text) && !capital(l) && !cell(l);
  let free = 0;
  side.forEach((l, i) => {
    const above = side[i - 1];
    if (!above || !/\p{L}/u.test(above.text + l.text) || listed(l) || CLAUSE.test(l.text) || l.by - above.by > l.size * 1.9) return;
    // Запятая в конце обещает продолжение, даже если до края далеко: так разбиты стихи
    if (above.text.endsWith(',')) on.add(l);
    const edge = Math.max(...side.filter((a) => Math.abs(a.x - above.x) < l.size * 2).map((a) => a.x + a.w));
    const need = joint(above.text, l.text) ? l.words[0].w + l.size * 0.25 : l.size;
    // Слову длиннее половины строки места не хватает почти всегда, и это ни о чём не говорит
    if (edge - above.x - above.w <= need && need <= (edge - above.x) * 0.5) full.add(l);
    else if (small(l) && !on.has(l)) free++;
  });
  const sure = [...full].filter(small);
  // Ответы в анкете и со строчной, и с цифры начинаются где угодно: там по первой букве ничего не узнать
  const said = sure.length > free;
  if (said) sure.forEach((l) => on.add(l));
  // Подписи с заглавной буквы бывают одной длины и десять раз подряд, а на пяти строках совпадает всякое
  const solid = side.length > 5 && full.size > side.length * (side.some((l) => /\p{Ll}/u.test(l.text)) ? 0.9 : 0.65);
  if ((solid && alone) || (said && sure.length > full.size * 0.15)) full.forEach((l) => on.add(l));
  return { on, maybe: new Set([...full].filter((l) => !on.has(l))), solid };
}

/** При выключке по ширине строка колонки рассыпается на куски: здесь она нужна целиком */
const oneLine = (row: Line[]) => toLine(row.flatMap((l) => l.words));

/**
 * Где в этой половине листа ещё один просвет: на том же месте почти в каждой строке, которой есть что о нём сказать. Пустая ячейка
 * и вторая строка длинной ячейки молчат. Если просветов несколько, нужен ближний к середине.
 */
function inner(side: Line[][], right: boolean): number | null {
  const rows = side.filter((r) => r.length);
  const at = [...new Set(rows.flatMap((r) => r.slice(1).map((l) => Math.round(l.x) - 1)))].sort((a, b) => (right ? a - b : b - a));
  return at.find((x) => {
    let [yes, no, marks] = [0, 0, 0];
    for (const r of rows) {
      const s = apart(r, x);
      if (s.over) no++;
      else if (s.left.length && s.right.length) {
        yes++;
        if (s.left.every((l) => listed({ text: `${l.text} ` }))) marks++;
      }
    }
    // «1.» с отступом — это номер пункта, а не столбец
    return yes > 2 && yes > (yes + no) * 0.6 && marks < yes * 0.6;
  }) ?? null;
}

/**
 * Строка таблицы или анкеты начинается сразу по обе стороны просвета. Соседние колонки текста друг о друге не знают:
 * когда в одной предложение начинается, в другой оно часто продолжается. А номера по обе стороны — это список в две колонки.
 * some — о каких строках спрашивают: как идёт текст, видно только по всем.
 */
function together(rows: Line[][], at: number, some = rows): boolean {
  const own = rows.map((r) => r.filter((l) => !crosses(l, at)));
  const parts = [own.map((r) => r.filter((l) => center(l) < at)), own.map((r) => r.filter((l) => center(l) >= at))];
  // Половина бывает сама из столбцов. Склеенные вместе, они похожи на строку во всю ширину, и спрашиваем только тот, что у просвета
  const asked = new Set(some);
  const edges = parts.map((side, k) => inner(side, !!k) ?? inner(side.filter((_, i) => asked.has(rows[i])), !!k));
  const near = parts.map((side, k) => side.map((r) => {
    const edge = edges[k];
    const list = edge === null ? r : apart(r, edge)[k ? 'left' : 'right'];
    return list.length ? oneLine(list) : null;
  }));
  const sides = new Map(rows.map((r, i) => [r, near.map((side) => side[i])]));
  const halves = [0, 1].map((i) => [...sides.values()].flatMap((s) => s[i] ?? []));
  // Имена в столбце таблицы тоже бывают одной длины. За сплошной текст принимаем такое, только когда оно с обеих сторон
  const same = halves.every((side) => carried(side).solid);
  const flow = halves.map((side) => carried(side, same));
  if (edges.every((x) => x === null) && mixed(near)) return false;
  // Рядом со столбцами и сомнений меньше: хватит, чтобы текст не шёл со строки на строку хотя бы с одной стороны
  if (edges.some((x) => x !== null) && flow.some((f, i) => f.on.size < halves[i].length * 0.3)) return true;
  const on = (l: Line | null) => flow.some((f) => f.on.has(l!));
  // Номер или дата в крайнем столбце стоят там, где строка таблицы начинается сразу во всех ячейках, даже если в каждой по три строки
  if (parts.some((side, k) => {
    const edge = edges[k] === null ? null : inner(side, !k);
    const outer = edge === null ? [] : side.map((r) => apart(r, edge)[k ? 'right' : 'left']);
    const own = outer.flatMap((list, i) => (list.length && near.every((n) => n[i]) ? [i] : []));
    return own.length > 3 && carried(own.map((i) => oneLine(outer[i]))).on.size < own.length * 0.3 && own.filter((i) => !near.some((n) => on(n[i]) && !capital(n[i]!))).length > own.length * 0.8;
  })) return true;
  const both = some.map((r) => sides.get(r)!).filter((s) => s.every(Boolean)) as Line[][];
  // Если текст нигде на другую строку не перешёл, то и сомневаться не в чем: каждая строка сама по себе
  const sure = flow.some((f) => f.on.size) ? both.filter((s) => !s.some((l) => flow.some((f) => f.maybe.has(l)))) : both;
  const starts = sure.filter((s) => !s.some(on) && !s.every(listed)).length;
  // Понятных строк бывает мало, поэтому считаем и от всех
  return starts > 2 && starts > sure.length * 0.6 && starts > both.length * 0.34;
}

/** Карточки из разного числа строк: против имени стоит телефон, но сложены обе колонки из одного и того же, и вниз по каждой оно сменяется */
function mixed(near: (Line | null)[][]): boolean {
  const looks = near.map((side) => side.flatMap((l) => (l ? [look([l])] : [])));
  const share = (list: string[], t: string) => list.filter((x) => x === t).length / list.length;
  return looks.every((list) => list.length > 4 && list.filter((t, i) => i && t !== list[i - 1]).length > (list.length - 1) * 0.5)
    && [...new Set(looks[0])].reduce((sum, t) => sum + Math.min(...looks.map((list) => share(list, t))), 0) > 0.7;
}

const median = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

/**
 * Две колонки на части страницы: сверху заголовок во всю ширину, ниже текст в две колонки, потом таблица.
 * От таблицы колонки отличаются тем, что строки заполняют их почти целиком, а просветы между абзацами стоят на разной высоте.
 */
function findColumns(lines: Line[], x: number, w: number): { at: number; above: Line[]; left: Line[]; right: Line[]; below: Line[] } | null {
  if (lines.length < 6) return null;
  let best: { score: number; at: number; left: Line[]; right: Line[] } | null = null;
  const wide = (l: Line) => l.w > w * 0.18;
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
      if ((!best || score > best.score) && packed(left) && packed(right) && !sameGaps(left, right, small) && prose(left) && prose(right)) best = { score, at, left, right };
    }
  };
  for (let at = x + w * 0.28; at <= x + w * 0.72; at += 4) {
    let run: Line[] = [];
    for (const l of lines) {
      if (crosses(l, at)) {
        check(run, at);
        run = [];
      } else run.push(l);
    }
    check(run, at);
  }
  if (!best) return null;
  const { at, left, right } = best as { at: number; left: Line[]; right: Line[] };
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
  return { at, above: rest.filter((l) => l.by < top), left, right, below: rest.filter((l) => l.by >= top) };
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
/** Подписи анкеты и ячейки таблицы тоже бывают одной длины, но с одной на другую текст не переходит */
const prose = (side: Line[]) => carried(groupRows(side).map(oneLine)).on.size >= side.length * 0.3;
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
      const newItem = BULLET.test(l.text) || NUMBER.test(l.text) || opensClause(l, prev, cur[0]);
      // Красная строка не бывает отбита на треть листа: это дата или подпись у правого края
      const aside = cur.length === 1 && prev.x - l.x > (right - left) * 0.35 && !centered;
      if (
        Math.abs(l.size - prev.size) > 0.8 ||
        l.bold !== prev.bold && (l.spans.length === 1 && prev.spans.length === 1) ||
        leading > Math.max(lead * 1.3, l.size * 1.9) ||
        leading < 0 ||
        newItem || aside ||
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
        if (torn(last.text, copy.text)) last.text = halfOf(last.text, copy.text);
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
