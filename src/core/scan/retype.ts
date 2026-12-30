import { ruler, textWidth, unknown } from '../doc';
import { halfOf, lengthOf, leveled, lineBlocks, toLine, torn, type Align, type Block, type Line, type Word } from '../layout';
import type { Box, Patch, PdfiumDoc } from '../pdfium';
import { scanned, type Row, type Scan } from '../scanned';
import { underOf, type Under } from './bars';
import type { Bend } from './bend';
import { flowed, LEAST, marginOf, smaller, type Piece, type Place } from './flow';
import { holeOf, jobOf, relaid, type Grid } from './lay';
import { letters, looker, LONG, type Families, type Fits, type Look, type Looker, type Shot, type Sight } from './look';
import { lettersOf, paperOf } from './paper';
import { fallOf, groundOf, rulesOf, spansOf, spareOf, wallOf, type Frame, type Rule, type Span, type Track } from './strip';
import { reachOf, thickOf, traced, type Outline, type Typed } from './type';

/**
 * Перенабрать слова на снимке. Вид нового слова берём у старого: шрифт, наклон, толщину и мягкость букв, цвет краски.
 * Соседние слова не набираем заново, а двигаем вместе с их точками. Здесь только решаем, что куда ляжет;
 * рисует это движок, одинаково на экране и в файле.
 */

/** Что теперь написано вместо слов. Пустая строка убирает слово, пробел в ней отделяет одно новое слово от другого. */
export type Retype = (texts: Map<Word, string>) => Promise<Patch[]>;

/** Что о странице уже узнали. Пока её правят, второй раз то же самое не рассматриваем. */
export interface Known {
  scan: Scan;
  families: Families;
  fits: Fits;
  /** Готовые места: что на них было и что написано → чем это стало */
  done: Map<string, Patch[]>;
  /** Места, которые уже рассмотрели и вот-вот перестроят. В каждом лежит кусок снимка, поэтому их здесь немного. */
  open: Map<string, Promise<Fill>>;
}
/** Перестроить место: новые тексты его слов по порядку. Сами слова каждый раз приходят из редактора новыми, по ним место не узнать. */
type Fill = (texts: string[]) => Promise<Patch[]>;
export const knownOf = async (d: PdfiumDoc, page: number, { families = new Map(), done = new Map() }: Partial<Known> = {}): Promise<Known> => ({ scan: await scanned(d, page), families, done, fits: new Map(), open: new Map() });

/** Что на листе уже не так, как в файле */
export interface Since {
  known?: Known;
  /** Слова, которые убрали со снимка */
  gone?: Patch[];
  /** Где поверх снимка что-то стоит: туда новые слова не заходят */
  busy?: Box[];
}

const same = (a: Word, b: Word) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.by - b.by) < 0.5;
const sum = (list: number[]) => list.reduce((s, v) => s + v, 0);
const meet = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
/** Закрывает ли эта рамка из слоя распознавания это слово */
const covers = ({ word: b }: Patch, { x, y, w, h }: Word) => x + w / 2 > b.x && x + w / 2 < b.x + b.w && y + h / 2 > b.y && y + h / 2 < b.y + b.h;
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1];
/** Подробнее этого буквы рассматривать незачем: 450 точек на дюйм */
const ENOUGH = 450 / 72;

/* ------------------------------ Что с чем заменить ------------------------------ */

/** Разложить новый текст по прежним словам так, чтобы как можно больше из них остались нетронутыми */
export function spread(old: string[], now: string[]): string[] {
  // Самая длинная общая цепочка слов
  const best = Array.from({ length: old.length + 1 }, () => new Uint16Array(now.length + 1));
  for (let i = old.length - 1; i >= 0; i--) for (let j = now.length - 1; j >= 0; j--) best[i][j] = old[i] === now[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  const out = old.map(() => '');
  let [i, j] = [0, 0];
  while (i < old.length || j < now.length) {
    const [a, b] = [i, j];
    while (i < old.length && j < now.length && old[i] !== now[j]) best[i + 1][j] >= best[i][j + 1] ? i++ : j++;
    if (i === old.length || j === now.length) [i, j] = [old.length, now.length];
    // Кусок между общими словами: слово на слово, а лишние новые встают рядом с последним
    const [gone, fresh] = [i - a, now.slice(b, j)];
    if (gone) for (let k = 0; k < gone; k++) out[a + k] = k < gone - 1 ? (fresh[k] ?? '') : fresh.slice(k).join(' ');
    else if (fresh.length && a) out[a - 1] = `${out[a - 1]} ${fresh.join(' ')}`.trim();
    if (i < old.length) {
      out[i] = !gone && !a && fresh.length ? `${fresh.join(' ')} ${old[i]}` : old[i];
      i++;
      j++;
    }
  }
  return out;
}

/**
 * Какие слова скана поменял человек, если вся надпись читалась was, а теперь читается now. Слово, перенесённое по слогам,
 * и слова без пробела между ними в надписи одно целое. null — надпись составлена не из этих слов.
 */
export function changes(words: Word[], was: string, now: string): [word: Word, text: string][] | null {
  const tokens = (text: string) => text.split(/\s+/).filter(Boolean);
  const old = tokens(was);
  const parts: Word[][] = [];
  let at = 0;
  for (const text of old) {
    const part: Word[] = [];
    // Чего ещё не хватает до целого слова. Перенос в нём мог пропасть, а мог и остаться.
    let rest = [text];
    while (rest.length && !rest.includes('')) {
      const word = words[at++];
      if (!word) return null;
      part.push(word);
      const heads = [word.text, word.text.replace(/[-\u2010\u00ad]$/, '')];
      rest = rest.flatMap((r) => [...new Set(heads)].flatMap((h) => (h && r.startsWith(h) ? [r.slice(h.length)] : [])));
    }
    if (!rest.length) return null;
    parts.push(part);
  }
  if (at < words.length) return null;
  return spread(old, tokens(now)).flatMap((text, i) => (text === old[i] ? [] : parts[i].map((w, k): [Word, string] => [w, k ? '' : text])));
}

/* ------------------------------ Строки и абзацы ------------------------------ */

interface Cell {
  was: Word;
  now: Word;
  row: Row;
}

/** Строки, которые перестраиваются вместе. Края набора — в пунктах, для каждой строки свои. */
interface Group {
  align: Align;
  lines: { cells: Cell[]; edge: [number, number] | null }[];
}

/** По какому краю стоит ячейка таблицы: по тому, который у неё общий с ячейками сверху и снизу. null — общего нет ни с кем. */
function sideOf(l: Line, all: Line[]): Align | null {
  const near = all.filter((o) => o !== l && Math.abs(o.by - l.by) > l.size * 0.5 && o.x < l.x + l.w && o.x + o.w > l.x).sort((a, b) => Math.abs(a.by - l.by) - Math.abs(b.by - l.by)).slice(0, 6);
  const share = (at: (l: Line) => number) => near.filter((o) => Math.abs(at(o) - at(l)) < l.size * 0.14 + 0.4 && Math.abs(o.w - l.w) > l.size * 0.4).length;
  const [left, center, right] = [share((o) => o.x), share((o) => o.x + o.w / 2), share((o) => o.x + o.w)];
  const number = /^[^\p{L}]*\d[^\p{L}]*$/u.test(l.text);
  // Суммы одной длины сходятся сразу обоими краями, но стоят в столбце по правому
  const money = /^[^\p{L}]*\d[.,]\d\d[^\p{L}\d]*$/u.test(l.text) && near.some((o) => [o.x - l.x, o.x + o.w - l.x - l.w].every((d) => Math.abs(d) < l.size * 0.14 + 0.4));
  if (right > left || (right === left && ((right && number) || money))) return right >= center ? 'right' : 'center';
  return center > left ? 'center' : left ? 'left' : null;
}

/**
 * Края набора, если одинокая строка стоит между ними ровно посередине, как заголовок. Края ищем у ближних строк: на фото поля
 * к дальнему концу листа сходятся, а середина листа не посередине снимка.
 */
function amid(l: Line, all: Line[]): [number, number] | null {
  const near = all.filter((o) => o !== l && Math.abs(o.by - l.by) < l.size * 8);
  if (near.some((o) => Math.abs(o.by - l.by) < l.size * 0.5)) return null;
  const [from, to] = [Math.min(...near.map((o) => o.x)), Math.max(...near.map((o) => o.x + o.w))];
  // Красная строка тоже отступает от левого края, зато почти доходит до правого
  return l.x - from > l.size * 3 && l.w < (to - from) * 0.8 && Math.abs(l.x - from - (to - l.x - l.w)) < l.size ? [from, to] : null;
}

/**
 * Выровнен ли абзац по обоим краям. Строки тогда кончаются как по линейке, а просветы между словами в каждой свои.
 * У обычного абзаца соседние строки тоже бывают одной длины, но просветы в нём везде одинаковые.
 */
function isFilled(lines: Line[], all: Line[]): boolean {
  if (lines.length < 2) return false;
  const { size } = lines[0];
  const end = (l: Line) => l.x + l.w;
  const full = lines.slice(0, -1);
  if (full.some((l, i) => i && Math.abs(end(l) - end(full[i - 1])) > size * 0.25) || end(lines.at(-1)!) > Math.max(...full.map(end)) + size * 0.25) return false;
  // Одной полной строки мало: такой же край должен быть и у других абзацев
  if (full.length === 1 && all.filter((l) => l.words.length > 3 && Math.abs(end(l) - end(full[0])) < size * 0.25).length < 4) return false;
  const air = lines.filter((l) => l.words.length > 2).map((l) => middle(l.words.slice(1).map((w, i) => w.x - l.words[i].x - l.words[i].w)));
  return air.length > 1 && Math.max(...air) - Math.min(...air) > size * 0.06;
}

function groupsOf(rows: Row[], width: number): Group[] {
  const own = new Map<Word, Cell>();
  const lines = rows.map((row) => toLine(row.words.map((now, i) => {
    const w = { ...now, size: row.size };
    own.set(w, { was: row.was[i], now, row });
    return w;
  })));
  if (!lines.length) return [];
  const [flat, back] = leveled(lines);
  const cellsOf = (l: Line) => l.words.map((w) => own.get(w)!);
  const blocks = lineBlocks(flat, width);
  // Поля слева и справа почти всегда близки: одинокой строке этого хватает, чтобы знать, докуда расти
  const mirror = width - Math.min(...flat.map((l) => l.x));
  /** Одинокая строка правее всех сама себе не край: верим ему, только если там поле или кончаются и другие строки */
  const edged = ({ x, w, by, size }: Line) => [mirror, ...flat.filter((o) => Math.abs(o.by - by) > size * 0.5).map((o) => o.x + o.w)].some((to) => Math.abs(to - x - w) < size);
  const ends = (b: Block) => b.lines.map((l) => ({ to: l.x + l.w, first: l.words[0].w }));
  return blocks.flatMap((b): Group[] => {
    const placed = (l: Line, edge: [number, number] | null) => {
      const real = back(l);
      return { cells: cellsOf(real), edge: edge && edge.map((x) => x + real.x - l.x) as [number, number] };
    };
    if (b.kind === 'table') return b.lines.map((l) => {
      // Реквизиты и товары в счёте похожи на одну таблицу, и заголовок между ними оказывается внутри неё.
      // Он крупнее ячеек, и если край у него с какой-то из них общий, то случайно
      const edge = amid(l, flat);
      const side = sideOf(l, edge ? b.lines.filter((o) => Math.abs(o.size - l.size) < l.size * 0.1) : b.lines);
      return { align: side ?? (edge ? 'center' : 'left'), lines: [placed(l, side ? null : edge)] };
    });
    const { size } = b.lines[0];
    const between = b.lines.map((l) => amid(l, flat));
    // У рваного края середина колонки видна плохо, а заголовок почти всегда стоит посередине листа
    const centered = between.every(Boolean) || b.lines.every((l) => l.x - b.left > size * 3 && Math.abs(l.x + l.w / 2 - width / 2) < size * 0.4);
    const side = b.align === 'right' && b.lines.length < 2 && !edged(b.lines[0]) ? 'left' : b.align;
    const align = centered ? 'center' : side === 'justify' || side === 'left' ? (isFilled(b.lines, flat) ? 'justify' : 'left') : side;
    const far = Math.max(...b.lines.map((l) => l.x + l.w));
    const column = blocks.filter((o) => o.kind === 'paragraph' && o.left === b.left && o.right === b.right);
    // Правее стоит другая колонка: о поле листа колонка ничего не знает
    const beside = flat.some((l) => l.x > b.right && l.by > b.y - size * 2 && l.by < b.y + b.h + size * 2);
    const right = align === 'justify' ? far : align === 'left' ? marginOf([ends(b), ...column.filter((o) => o !== b).map(ends)], beside ? 0 : mirror, size) : Math.max(b.right, beside ? 0 : mirror);
    return [{
      align,
      lines: b.lines.map((l, i) => placed(l, (centered && between[i]) || [b.left, right])),
    }];
  });
}

/** Те же строки без слов, которых на снимке больше нет. Строка, от которой ничего не осталось, делит абзац надвое. */
function without(groups: Group[], gone: Patch[]): Group[] {
  return groups.flatMap((g) => {
    const out: Group[] = [];
    let last = -2;
    g.lines.forEach((l, i) => {
      const cells = l.cells.filter((c) => !gone.some((p) => covers(p, c.was)));
      if (!cells.length) return;
      if (last < i - 1) out.push({ align: g.align, lines: [] });
      out.at(-1)!.lines.push({ ...l, cells });
      last = i;
    });
    return out;
  });
}

/** По какому краю стоит текст ячейки: это видно по тому, сколько места осталось до линеек слева и справа */
function sideIn(left: number, right: number, size: number): Align | null {
  if (Math.abs(left - right) < size * (Math.min(left, right) > size * 0.8 ? 0.5 : 0.15)) return 'center';
  if (Math.min(left, right) > size * 1.2 || Math.abs(left - right) < size * 0.5) return null;
  return left < right ? 'left' : 'right';
}

/** Наклон строки: на сколько пунктов она опускается на каждый пункт вправо. Короткой строке верим меньше, чем соседним. */
function slopeOf(cells: Cell[], rows: Row[]): number {
  let [total, weight] = [0, 0];
  const { was: { by }, row: { size } } = cells[0];
  for (const r of rows) {
    const spots = r.words.map((w) => [w.x + w.w / 2, w.by]);
    if (spots.length < 2) continue;
    const [mx, my] = [0, 1].map((c) => sum(spots.map((p) => p[c])) / spots.length);
    const wide = sum(spots.map((p) => (p[0] - mx) ** 2));
    if (wide < (r.size * 3) ** 2) continue;
    const far = (r.words[0].by - by) / (size * 6);
    const g = Math.exp(-far * far) * wide;
    [total, weight] = [total + (sum(spots.map((p) => (p[0] - mx) * (p[1] - my))) / wide) * g, weight + g];
  }
  return weight ? total / weight : 0;
}

/* ------------------------------ Место на снимке ------------------------------ */

/** Та же рамка от другого края до другого. Если она наклонена, то середина у неё теперь на другой высоте. */
const across = (p: Patch, x: number, w: number): Patch => ({ ...p, x, w, y: p.y + (p.lean ?? 0) * (x + w / 2 - p.x - p.w / 2) });

/** Слово в точках куска */
interface Spot extends Cell {
  /** Каким оно пришло от того, кто просит его поменять */
  key?: Word;
  span: Span;
  patch: Patch;
  /** Подчёркивание, которое ему принадлежит, от какой точки до какой. У нескольких слов оно бывает одно. */
  under?: (Under & { from: number; to: number }) | null;
  sight: Sight;
  look?: Look;
  /** Буквы слова, которых нет в наших шрифтах */
  alien?: string;
}

interface Strip {
  track: Track;
  spots: Spot[];
  place: Place;
  /** Все слова этой строки листа: в таблице часть из них стоит в других ячейках */
  row: Spot[];
}

/** Строка, какой мы её увидели на снимке */
interface Seen {
  track: Track;
  spots: Spot[];
  /** Линейки таблицы */
  rules: Rule[];
  /** Они же и надписи поверх снимка: дальше них слова не идут */
  walls: Rule[];
}

interface Area {
  /** Снимок куска. Он большой, и держим его, только пока слова рассматриваем. */
  shot: Shot | null;
  grid: Grid;
  looker: Looker;
  align: Align;
  size: number;
  /** Шаг строк */
  lead: number;
  spare: number;
  strips: Strip[];
  /** Длинные слова рядом, если в самих строках их нет */
  aid: Sight[];
}

/** Прямая, на которой стоит строка. Живёт отдельно от куска листа: иначе вместе с ней в памяти остался бы и он. */
const trackOf = (size: number, slope: number, x: number, y: number): Track => ({ size, slope, base: (at) => y + slope * (at - x) });
/** Она же на изогнутом листе. line — высота строки в каждом столбце куска. */
const bentOf = (size: number, slope: number, line: Float64Array, low: number): Track => ({
  size, slope, bent: true,
  base: (at) => {
    const n = Math.max(0, Math.min(line.length - 2, Math.floor(at)));
    return line[n] + (line[n + 1] - line[n]) * (at - n) + low;
  },
});

/** Как изогнутая строка идёт через весь кусок: ведём её от самого широкого слова в обе стороны. mean — наклон там, где изгиба не видно. */
function curveOf(bend: Bend, mean: number, cells: Cell[], { k, sx, sy, ox, oy }: Grid, width: number): Float64Array {
  const { now: { x, w, by } } = cells.reduce((a, b) => (b.now.w > a.now.w ? b : a));
  const line = new Float64Array(width);
  const at = (n: number) => (n + ox) / sx;
  const column = (x: number) => Math.max(0, Math.min(width - 1, Math.round(x * sx - ox)));
  const start = column(x + w / 2);
  const stride = Math.max(1, Math.round(k * 3));
  line[start] = by;
  for (const side of [-1, 1]) for (let n = start, y = by; side < 0 ? n > 0 : n < width - 1;) {
    const next = Math.max(0, Math.min(width - 1, n + side * stride));
    const slope = bend(at((n + next) / 2), y) ?? mean;
    for (let i = n; i !== next;) line[i += side] = y + slope * (at(i) - at(n));
    [n, y] = [next, line[next]];
  }
  // Высоту и общий наклон уточняем по словам самой строки. Чем она длиннее, тем они надёжнее.
  const feet = cells.map(({ now, row }) => ({ x: now.x + now.w / 2, off: now.by - line[column(now.x + now.w / 2)], w: now.w, far: row.size * 10 }));
  const total = sum(feet.map((f) => f.w));
  const [mx, off] = [sum(feet.map((f) => f.x * f.w)) / total, sum(feet.map((f) => f.off * f.w)) / total];
  const turn = sum(feet.map((f) => (f.x - mx) * f.off * f.w)) / sum(feet.map((f) => ((f.x - mx) ** 2 + f.far ** 2) * f.w));
  return line.map((v, n) => (v + off + turn * (at(n) - mx)) * sy - oy);
}

/** Страница, на которой правят */
interface Desk extends Required<Since> {
  d: PdfiumDoc;
  page: number;
}

/** Место на снимке, которое перестраивается вместе. У строки таблицы их столько, в скольких ячейках слова меняются. */
async function areasOf({ d, page, known, gone, busy }: Desk, group: Group, keys: Word[]): Promise<Area[]> {
  const { scan } = known;
  const keyOf = (c: Cell) => keys.find((x) => same(x, c.was));
  const first = group.lines.findIndex((l) => l.cells.some(keyOf));
  if (first < 0) return [];
  const lines = group.lines.slice(first, first + DEEP);
  const cells = lines.flatMap((l) => l.cells);
  const { width, height } = d.page(page);
  const points = middle(cells.map((c) => c.row.size));
  // Вид короткого слова узнаём по длинному. Если в самих строках длинных нет, спрашиваем ближайшие строки того же размера
  const long = (w: Word) => letters(w.text) >= LONG;
  const { by } = cells[0].was;
  const far = (r: Row) => Math.abs(r.was[0].by - by);
  const aid = cells.some((c) => long(c.was)) ? [] : scan.rows.filter((r) => Math.abs(r.size / points - 1) < 0.08 && far(r) < points * 16 && r.was.some(long)).sort((a, b) => far(a) - far(b)).slice(0, 2);
  const heights = [...cells.map((c) => c.now.by), ...aid.flatMap((r) => r.words.map((w) => w.by))];
  const y = Math.max(0, Math.min(...heights) - points * 1.2 - 24);
  // Снизу берём с запасом: там может появиться ещё одна строка
  const area = { x: 0, y, w: width, h: Math.min(height, Math.max(...heights) + points * 4 + 24) - y };
  const { r, grid } = d.shot(page, area, cells.map((c) => c.now), ENOUGH);
  const { k } = grid;
  const off = gone.filter((p) => meet(p, area));
  if (off.length) relaid(r, off.map((p) => jobOf(p, grid)), k, true);
  // Буквы рассматриваем отдельно от черты под ними, чьей бы она ни была
  const shot = { r, paper: paperOf(r, k, scan.see([...cells.map((c) => c.was), ...aid.flatMap((r) => r.was)], true).patches.map((p) => holeOf(p, grid))), grid };
  const [px, py] = [(x: number) => x * grid.sx - grid.ox, (v: number) => v * grid.sy - grid.oy];
  const whole = { width: r.width, height: r.height, ink: shot.paper.ink };
  const plate = { ...whole, ink: lettersOf(r, shot.paper, cells.map(({ now }) => ({ x: px(now.x), y: py(now.by - points * 0.6), w: now.w * grid.sx, h: points * 0.6 * grid.sy }))) };
  /** Снимок, на котором занятые места закрашены целиком */
  const over = busy.filter((b) => meet(b, area)).map((b) => holeOf(b, grid));
  const full = over.length ? { ...plate, ink: plate.ink.slice() } : plate;
  for (const b of over) for (let v = Math.max(0, b.y); v < Math.min(r.height, b.y + b.h); v++) full.ink.fill(1, v * r.width + Math.max(0, b.x), v * r.width + Math.min(r.width, b.x + b.w));

  /** Линейки таблицы на высоте строки. Бледная линия вплотную к словам не считается: она просвечивает с оборота. */
  const ruled = (track: Track, frames: { from: number; to: number }[]): Rule[] => {
    const { size } = track;
    const apart = (l: Rule, need: number) => frames.every((f, i) => {
      const next = frames[i + 1];
      if (l.from > f.from + size * 0.3 && l.to < f.to - size * 0.3) return false;
      return !next || l.to < (f.from + f.to) / 2 || l.from > (next.from + next.to) / 2 || next.from - f.to > need;
    });
    const dark = rulesOf(plate, track, 0, r.width).filter((l) => apart(l, 0));
    const pale = rulesOf(whole, track, 0, r.width).filter((l) => !dark.some((o) => o.from < l.to && l.from < o.to) && apart(l, size * 0.5));
    return [...dark, ...pale].sort((a, b) => a.from - b.from);
  };

  /** Рассмотреть строку: как она идёт и где по краске стоят её слова */
  const rowOf = (cells: Cell[]): Seen => {
    const size = middle(cells.map((c) => c.row.size)) * k;
    const slope = slopeOf(cells, scan.rows);
    const total = sum(cells.map((c) => c.now.w));
    const [mx, my] = [sum(cells.map((c) => px(c.now.x + c.now.w / 2) * c.now.w)) / total, sum(cells.map((c) => py(c.now.by) * c.now.w)) / total];
    const curve = scan.bend && curveOf(scan.bend, slope, cells, grid, r.width);
    const trackAt = (low: number) => (curve ? bentOf(size, slope, curve, low) : trackOf(size, slope, mx, my + low));
    const guess = trackAt(0);
    const [patches, letters] = [false, true].map((leave) => scan.see(cells.map((c) => c.was), leave).patches);
    const frames = cells.map(({ now, was: { text } }, i): Frame => {
      const { x, y, w, h, under } = patches[i];
      const [from, to] = [px(now.x), px(now.x + now.w)];
      return { from, to, text, ...(under && { line: py(y + h - under.up) + fallOf(guess, px(x + w / 2), (from + to) / 2) }) };
    });
    const { soft } = shot.paper;
    const track = trackAt(groundOf(plate, guess, frames, soft));
    const rules = ruled(track, frames);
    const lids = over.filter((b) => {
      const y = track.base(b.x + b.w / 2);
      return b.y < y - size * 0.1 && b.y + b.h > y - size * 0.6 && frames.every((f) => Math.min(f.to, b.x + b.w) - Math.max(f.from, b.x) < size * 0.3);
    });
    const walls = [...rules, ...lids.map((b) => ({ from: b.x, to: b.x + b.w }))].sort((a, b) => a.from - b.from);
    const spans = spansOf(plate, track, frames, walls, soft);
    const spots = cells.map((c, i): Spot => {
      const span = spans[i];
      const { under: line } = patches[i];
      const mark = line && underOf(r, shot.paper, holeOf(patches[i], grid), line.h * grid.sy, track.base);
      const under = mark && { ...mark, from: px(line.from), to: px(line.to) };
      // Рамка слова: вширь по его краске и подчёркиванию, ввысь до букв соседних строк
      const wide = (p: Patch, a: number, b: number) => {
        const [from, to] = [Math.max(span.left, a - size * 0.15), Math.min(span.right, b + size * 0.15)];
        return across(p, (from + grid.ox) / grid.sx, (to - from) / grid.sx);
      };
      const patch = wide(patches[i], Math.min(span.from, under?.from ?? Infinity), Math.max(span.to, under?.to ?? 0));
      return { ...c, key: keyOf(c), span, patch, under, sight: { text: c.was.text, hole: holeOf(wide(letters[i], span.from, span.to), grid), x: span.from, y: track.base(span.from), w: span.to - span.from, size, angle: Math.atan(track.bent ? fallOf(track, span.from, span.to) / (span.to - span.from) : slope), bold: c.now.bold } };
    });
    return { track, spots, rules, walls };
  };
  /** Ближайшие линейки по обе стороны от этих слов */
  const beside = ({ walls }: Seen, spots: Spot[]) => [walls.findLast((l) => l.to <= spots[0].span.from), walls.find((l) => l.from >= spots.at(-1)!.span.to)];
  const stripOf = (row: Seen, spots: Spot[], edge: [number, number] | null, torn: boolean): Strip => {
    const { track } = row;
    const [from, to] = [spots[0].span.from, spots.at(-1)!.span.to];
    const [l, r] = beside(row, spots);
    const wall: [number, number] = [Math.max(wallOf(full, track, from, -1), l ? l.to + track.size * 0.25 : 0), Math.min(wallOf(full, track, to, 1), r ? r.from - track.size * 0.25 : Infinity)];
    return {
      track, spots, row: row.spots,
      place: {
        from, to, wall, torn, first: spots[0].span.to - from, gaps: spots.slice(1).map((s, i) => s.span.from - spots[i].span.to),
        edge: edge ? [Math.max(wall[0], px(edge[0])), Math.min(wall[1], px(edge[1]))] : wall,
      },
    };
  };
  const rows = lines.map((l) => rowOf(l.cells));
  /** Слова каждой ячейки: между ними линеек нет */
  const split = ({ spots }: Seen, rules: Rule[]) => {
    const mid = ({ span }: Spot) => (span.from + span.to) / 2;
    const out = [[spots[0]]];
    spots.slice(1).forEach((s, i) => (rules.some((l) => l.from > mid(spots[i]) && l.to < mid(s)) ? out.push([s]) : out.at(-1)!.push(s)));
    return out;
  };

  const size = middle(rows.map((s) => s.track.size));
  const common = {
    shot, grid, size, looker: await looker(shot, scan, known),
    aid: aid.flatMap((r) => rowOf(r.was.map((was, i) => ({ was, now: r.words[i], row: r }))).spots.map((s) => s.sight)),
  };
  const asked = (spots: Spot[]) => spots.some((s) => s.key);
  /** Куски строки, которые соседних строк не касаются */
  const apart = (n: number, edge: [number, number] | null) => split(rows[n], rows[n].walls).filter(asked).map((p): Area => {
    const [l, r] = beside(rows[n], p);
    const align = (!edge && l && r && sideIn(p[0].span.from - l.to, r.from - p.at(-1)!.span.to, size)) || (group.align === 'justify' ? 'left' : group.align);
    return { ...common, align, lead: size * 1.2, spare: 0, strips: [stripOf(rows[n], p, edge, false)] };
  });
  if (!group.lines[0].edge || rows.some((r) => split(r, r.rules).length > 1)) return rows.flatMap((_, n) => apart(n, null));

  /** Строки, через которые слова перетекают свободно */
  const flowing = (list: number[]): Area[] => {
    if (!list.some((n) => asked(rows[n].spots))) return [];
    const strips = list.map((n) => stripOf(rows[n], rows[n].spots, lines[n].edge, n + 1 < lines.length && torn(lines[n].cells.at(-1)!.was.text, lines[n + 1].cells[0].was.text)));
    const last = strips.at(-1)!;
    const steps = strips.slice(1).map((s, i) => s.track.base(s.place.from) - strips[i].track.base(s.place.from));
    const lead = steps.length ? middle(steps) : size * 1.2;
    const deep = first + list.at(-1)! === group.lines.length - 1;
    return [{
      ...common, strips, lead, align: group.align,
      spare: deep && group.align !== 'right' && group.align !== 'center' ? spareOf(full, last.track, last.place.edge[0], last.place.edge[1], lead, 2) : 0,
    }];
  };
  // Через строку, посреди которой стоит надпись, слова не перетекают: до неё и после неё текст перестраивается сам по себе
  const out: Area[] = [];
  let run: number[] = [];
  rows.forEach((row, n) => {
    if (split(row, row.walls).length === 1) return void run.push(n);
    out.push(...flowing(run), ...apart(n, lines[n].edge));
    run = [];
  });
  return [...out, ...flowing(run)];
}

/** Соседи по строке, от ближнего к дальнему: по ним узнаём вид короткого слова */
const around = (list: Spot[], at: number): Sight[] => list.map((s, i) => ({ s, far: Math.abs(i - at) })).filter((x) => x.far && x.far < 7).sort((a, b) => a.far - b.far).map((x) => x.s.sight);

/* ------------------------------ Замена ------------------------------ */

/** Место, которое правка перестраивает целиком: абзац, строка таблицы или слово, стоящее боком. От других мест оно не зависит. */
interface Bed {
  /** Какие слова в нём меняются */
  words: Word[];
  /** Какое это место и что на нём стоит сейчас: по этому видно, не рассматривали ли его уже */
  id: string;
  open(): Promise<Retype>;
}

/** Сколько строк перестраиваем за одну замену: дальше сдвиг почти всегда уже погас */
const DEEP = 14;

function bedsOf(desk: Desk, words: Word[]): Bed[] {
  const { d, page, known: { scan }, gone, busy } = desk;
  const beds: Bed[] = [];
  const idOf = (list: Word[], ...state: unknown[]) => JSON.stringify([list.map((w) => [w.x, w.by]), ...state]);
  const taken = new Set<Word>();
  const { width } = d.page(page);
  for (const g of without(groupsOf(scan.rows, width), gone)) {
    const cells = g.lines.flatMap((l) => l.cells);
    const { size } = cells[0].row;
    const [top, low] = [Math.min(...cells.map((c) => c.now.by)) - size * 1.2 - 24, Math.max(...cells.map((c) => c.now.by)) + size * 4 + 24];
    const near = { x: 0, y: top, w: width, h: low - top };
    const edits = g.lines.map((l) => l.cells.flatMap((c) => words.filter((w) => same(w, c.was))));
    // В длинном абзаце правок бывает несколько, и до нижней первая перестройка не достаёт
    for (let from = 0; from < edits.length;) {
      if (!edits[from].length) {
        from++;
        continue;
      }
      const own = edits.slice(from, from + DEEP).flat();
      from += DEEP;
      own.forEach((w) => taken.add(w));
      beds.push({
        words: own, id: idOf(own, cells[0].was.x, cells[0].was.by, cells.length, ...[gone, busy].map((list) => list.filter((b) => meet(b, near)))),
        async open() {
          const seen = async (keys: Word[]) => {
            const areas = await areasOf(desk, g, keys);
            for (const { strips, looker, aid } of areas) for (const { spots, row } of strips) {
              for (const s of spots) if (s.key) s.alien = await unknown(s.was.text);
              const asked = spots.flatMap((s) => (s.key && !s.alien ? [{ s, word: s.sight, near: [...around(row, row.indexOf(s)), ...aid] }] : []));
              (await looker.look(asked)).forEach((look, i) => (asked[i].s.look = look));
            }
            return areas;
          };
          const fill = async (areas: Area[], texts: Map<Word, string>) => {
            const made = await Promise.all(areas.map((a) => settled(a, texts)));
            return { patches: made.flatMap((m) => m.patches), met: made.flatMap((m) => m.met) };
          };
          // Слово, которое придётся резать, рассматриваем уже с новым текстом в руках
          const areas = (await unknown(own.map((w) => w.text).join(''))) ? null : await seen(own);
          for (const a of areas ?? []) {
            a.looker.close();
            a.shot = null;
          }
          return async (texts) => {
            const { patches, met } = await fill(areas ?? (await seen(own)), texts);
            if (!met.length) return patches;
            // Перенос оказался посреди строки: набираем слово целиком
            const whole = met.flatMap(([a, b]): [Word, string][] => [[a, halfOf(a.text, b.text) + b.text], [b, '']]);
            return (await fill(await seen([...own, ...met.flat()]), new Map([...texts, ...whole]))).patches;
          };
        },
      });
    }
  }
  return [...beds, ...words.filter((w) => !taken.has(w)).map((w) => ({ words: [w], id: idOf([w]), open: () => aside(desk, w) }))];
}

export async function retype(d: PdfiumDoc, page: number, words: Word[], { known, gone = [], busy = [] }: Since = {}): Promise<Retype> {
  const beds = bedsOf({ d, page, known: known ?? (await knownOf(d, page)), gone, busy }, words);
  const sets: Retype[] = [];
  for (const b of beds) sets.push(await b.open());
  return async (texts) => {
    const out: Patch[] = [];
    for (const put of sets) out.push(...(await put(texts)));
    return out;
  };
}

/** Надпись, взятая со снимка: её слова, что в ней было написано и что написано теперь */
export interface Rewrite {
  words: Word[];
  was: string;
  now: string;
  /** Где она стоит, если в снимок её не вписать */
  box: Box;
}

/** О чём просят для целого листа */
export interface Ask extends Required<Omit<Since, 'known'>> {
  list: Rewrite[];
}

/** Сколько помним готовых мест и сколько рассмотренных */
const DONE = 400;
const OPEN = 3;

/** Рассмотреть место или вспомнить, каким его видели */
function opened({ open }: Known, { id, words, open: look }: Bed): Promise<Fill> {
  const fill = open.get(id) ?? look().then((put): Fill => (texts) => put(new Map(words.map((w, i) => [w, texts[i]]))));
  open.delete(id);
  open.set(id, fill);
  fill.catch(() => open.delete(id));
  for (const old of [...open.keys()].slice(0, -OPEN)) open.delete(old);
  return fill;
}

/** Последнюю надпись списка ещё набирают: рассмотреть её место, чтобы потом оставалось только вписать */
export async function readied(d: PdfiumDoc, page: number, list: Rewrite[], { known: old, gone = [], busy = [] }: Since = {}): Promise<void> {
  const known = old ?? (await knownOf(d, page));
  // В надписи из одного слова поменяется оно само, а в большой — только то, что уже поменяли
  const words = list.map((e) => (e.words.length === 1 ? e.words : (changes(e.words, e.was, e.now) ?? []).map(([w]) => w)));
  for (const bed of bedsOf({ d, page, known, gone, busy }, words.flat())) if (bed.words.some((w) => words.at(-1)!.includes(w))) await opened(known, bed);
}

/**
 * Вписать в снимок всё, что на странице исправили: места, которых новая правка не касается, остаются с прошлого раза.
 * loose — номера надписей, которым в снимке нет места. Они ложатся поверх него, и слова снимка их обходят.
 */
export async function rewrite(d: PdfiumDoc, page: number, list: Rewrite[], { known: old, gone = [], busy = [] }: Since = {}): Promise<{ patches: Patch[]; loose: number[] }> {
  const known = old ?? (await knownOf(d, page));
  const edits = list.map((e) => changes(e.words, e.was, e.now));
  const loose = new Set(edits.flatMap((e, i) => (e ? [] : [i])));
  for (;;) {
    const over = [...loose].map((i) => list[i]);
    const desk = { d, page, known, gone: [...gone, ...known.scan.see(over.flatMap((e) => e.words)).patches], busy: [...busy, ...over.map((e) => e.box)] };
    const texts = new Map(edits.flatMap((e, i) => (e && !loose.has(i) ? e : [])));
    const patches: Patch[] = [];
    for (const bed of bedsOf(desk, [...texts.keys()])) {
      const now = bed.words.map((w) => texts.get(w)!);
      const id = JSON.stringify([bed.id, now]);
      const made = known.done.get(id) ?? (await (await opened(known, bed))(now));
      known.done.set(id, made);
      patches.push(...made);
    }
    for (const id of [...known.done.keys()].slice(0, -DONE)) known.done.delete(id);
    const tight = patches.flatMap((p) => (p.tight || p.alien ? [p.word] : []));
    const more = list.flatMap((e, i) => (!loose.has(i) && tight.some((b) => e.words.some((w) => meet({ ...b, w: 0.1, h: 0.1 }, w))) ? [i] : []));
    if (!more.length) return { patches, loose: [...loose] };
    more.forEach((i) => loose.add(i));
  }
}

/** Одно слово строки после замены */
interface Made {
  spot: Spot;
  piece: Piece;
  text: string;
  /** Осталось тем же словом, со своими точками */
  own: boolean;
  /** Снимок и так показывает этот текст, его лишь неверно распознали */
  misread?: boolean;
  /** Кусок слова, а не целое. В слой слово ложится одним, поэтому пишет его только тот кусок, который меняется. */
  part?: true;
  whole?: string;
  /** Поле слева от первой буквы, если прежнее слово прочитали с ошибкой и по нему начало нового не найти */
  edge?: number;
}

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60]/;

/**
 * Китайская строка стоит без пробелов и в слое лежит одним словом, а набрать её нам нечем. Но меняют в ней чаще всего
 * число, и тогда перенабираем только его. Возвращает кусок до числа, само число и кусок после. null — так не выйдет.
 */
async function partsOf({ shot, grid, looker }: Area, { track }: Strip, spot: Spot, text: string): Promise<{ spots: Spot[]; at: number; text: string } | null> {
  const [was, now] = [[...spot.was.text], [...text]];
  const alien = new Set(await unknown(spot.was.text + text));
  const known = (c: string) => !alien.has(c);
  let [from, tail] = [0, 0];
  while (from < Math.min(was.length, now.length) && was[from] === now[from]) from++;
  while (tail < Math.min(was.length, now.length) - from && was.at(-1 - tail) === now.at(-1 - tail)) tail++;
  // Знакомые буквы берём подряд все: по целому числу видно, каким шрифтом оно набрано
  while (from && known(was[from - 1])) from--;
  while (tail && known(was[was.length - tail])) tail--;
  const [old, fresh] = [was.slice(from, was.length - tail), now.slice(from, now.length - tail)];
  if (!shot || !old.length || ![...old, ...fresh].every(known) || /\s/.test(fresh.join(''))) return null;

  const { r: { width, height, data }, paper: { shade } } = shot;
  const { span, patch } = spot;
  /** Сколько краски в каждом столбце слова */
  const dark = new Map<number, number>();
  for (let x = Math.max(0, Math.floor(span.from)); x < Math.min(width, span.to); x++) {
    const base = Math.round(track.base(x));
    let n = 0;
    for (let y = Math.max(0, base - Math.round(track.size)); y < Math.min(height, base + track.size * 0.3); y++) n += Math.abs(shade[(y * width + x) * 3 + 1] - data[(y * width + x) * 4 + 1]);
    dark.set(x, n);
  }
  const usual = sum([...dark.values()]) / dark.size;
  const inked = (x: number) => (dark.get(x) ?? 0) > usual * 0.12;
  const face = await (await ruler()).face();
  const wide = was.map((c) => (WIDE.test(c) ? 1 : /\p{M}/u.test(c) ? 0 : known(c) ? textWidth(face, c, 1) : 0.6));
  const em = (span.to - span.from) / sum(wide);
  /**
   * Самые светлые столбцы у места, где по ширине букв должна проходить граница: соседние знаки на снимке бывают и
   * слитными. Такие столбцы есть и внутри знака, поэтому решает примерка.
   */
  const cuts = (n: number) => {
    if (!n || n === was.length) return [n ? span.right : span.left];
    const near = span.from + sum(wide.slice(0, n)) * em;
    const at = (x: number) => dark.get(x) ?? Infinity;
    const out: number[] = [];
    for (let x = Math.round(near - em); x <= near + em; x++) {
      if (at(x) > usual * 0.45 || at(x - 1) <= at(x)) continue;
      let to = x;
      while (at(to + 1) === at(x)) to++;
      if (at(to + 1) > at(x)) out.push((x + to + 1) / 2);
    }
    return out.sort((a, b) => Math.abs(a - near) - Math.abs(b - near)).slice(0, 3);
  };
  const cell = (a: number, b: number): Spot => {
    let [x, to] = [Math.max(Math.round(a), span.from), Math.min(Math.round(b), span.to)];
    while (x < to && a !== span.left && !inked(x)) x++;
    while (to > x && b !== span.right && !inked(to - 1)) to--;
    return { ...spot, span: { from: x, to, left: a, right: b }, patch: across(patch, (a + grid.ox) / grid.sx, (b - a) / grid.sx) };
  };
  let best: { spots: Spot[]; match: number } | null = null;
  for (const a of cuts(from)) for (const b of cuts(was.length - tail)) {
    if (b - a < em * 0.2 || (best && best.match > 0.95)) continue;
    const mid = cell(a, b);
    const word = old.join('');
    const sight = { ...spot.sight, text: word, hole: holeOf(mid.patch, grid), x: mid.span.from, y: track.base(mid.span.from), w: mid.span.to - mid.span.from };
    const [look] = await looker.look([{ word: sight, near: [] }]);
    if (look.match < 0.8 || (best && best.match >= look.match)) continue;
    const middle: Spot = { ...mid, was: { ...spot.was, text: word }, sight, look };
    best = { match: look.match, spots: [...(from ? [cell(span.left, a)] : []), middle, ...(tail ? [cell(b, span.right)] : [])] };
  }
  return best && { spots: best.spots, at: from ? 1 : 0, text: fresh.join('') };
}

/** Перестроить строки одного абзаца. met — половины перенесённых слов, которые теперь стоят на одной строке. */
async function settled(area: Area, texts: Map<Word, string>): Promise<{ patches: Patch[]; met: [Word, Word][] }> {
  const { grid, looker, align, size, lead, spare, strips } = area;
  if (!strips.some((s) => s.spots.some((x) => x.key && texts.has(x.key)))) return { patches: [], met: [] };
  const gaps = strips.flatMap(({ spots }) => spots.slice(1).map((s, i) => s.span.from - spots[i].span.to));
  const usual = gaps.length ? Math.max(size * 0.12, middle(gaps)) : size * 0.3;
  const gone: Spot[] = [];
  const out: Patch[] = [];
  /** Что встанет на место слова. gap — просвет после него. */
  const fresh = async (spot: Spot, text: string, gap: number | undefined): Promise<Made[]> => {
    const list = text.split(/\s+/).filter(Boolean);
    const { was: { text: old }, span } = spot;
    const kept = list.indexOf(old);
    if (kept < 0) gone.push(spot);
    if (!list.length) return [];
    const look = spot.look!;
    const width = span.to - span.from;
    const scale = look.pose.size * look.pose.stretch;
    // Поля крайних букв. У слова, прочитанного с ошибкой, длина не сходится, и поля берём у самого шрифта.
    const flat = { ...look.pose, x: 0, y: 0, angle: 0, grow: 0, sx: 0, sy: 0 };
    const bare = (o: Outline) => (look.doubt ? o.width * scale - reachOf(o, flat).w + 2 : look.outline.width * scale - width);
    // Между новыми словами стоит пробел их шрифта. Если на листе просветы совсем другие, берём их. По одному-двум судим осторожнее:
    // после единицы, например, просвет намного шире обычного.
    const space = list.length > 1 ? traced(await looker.cover(look, ' '), ' ').width * scale + bare(look.outline) : 0;
    const [least, most] = gaps.length > 2 ? [0.7, 1.4] : [0.5, 2];
    const apart = space > usual * least && space < usual * most ? space : usual;
    return Promise.all(list.map(async (word, n): Promise<Made> => {
      const after = n < list.length - 1 ? apart : gap;
      if (n === kept) return { spot, text: word, own: true, piece: { width, gap: after } };
      const outline = traced(await looker.cover(look, word), word, look.kern);
      const near = list.length === 1 && Math.abs(outline.width / look.outline.width - 1) < 0.15;
      // Новый текст почти совпал со снимком, и заметно лучше прежнего: слово просто неверно распознали, и снимок уже правильный.
      // Прежний примеряем так же старательно: общий вид соседей к одному слову подходит чуть хуже его собственного.
      const match = near ? await looker.fits(spot.sight, look, word) : 0;
      const before = match > 0.9 ? Math.max(look.match, await looker.fits(spot.sight, look, old)) : 1;
      if (match > before + 0.006 && 1 - match < (1 - before) * 0.8) return { spot, text: word, own: true, misread: true, piece: { width, gap } };
      return { spot, text: word, own: false, ...(look.doubt && { edge: reachOf(outline, flat).x + 1 }), piece: { width: Math.max(size * 0.05, outline.width * scale - bare(outline)), gap: after, typed: true } };
    }));
  };
  const rows = await Promise.all(strips.map(async (strip) => (await Promise.all(strip.spots.map(async (spot, i): Promise<Made[]> => {
    const next = strip.spots[i + 1];
    const gap = next && next.span.from - spot.span.to;
    const text = spot.key && texts.get(spot.key);
    const { was: { text: old }, look, alien } = spot;
    const same = [{ spot, text: old, own: true, piece: { width: spot.span.to - spot.span.from, gap } }];
    if (text === undefined || text === old || !(look || alien)) return same;
    if (!text || !(alien || (await unknown(text)))) return fresh(spot, text, gap);
    const cut = await partsOf(area, strip, spot, text);
    if (!cut) {
      out.push({ ...spot.patch, w: 0, h: 0, alien: true });
      return same;
    }
    return (await Promise.all(cut.spots.map(async (s, n): Promise<Made[]> => {
      const after = n < cut.spots.length - 1 ? cut.spots[n + 1].span.from - s.span.to : gap;
      if (n !== cut.at) return [{ spot: s, text: '', own: true, part: true, piece: { width: s.span.to - s.span.from, gap: after } }];
      return (await fresh(s, cut.text, after)).map((m) => ({ ...m, whole: text }));
    }))).flat();
  }))).flat()));

  const kept = ({ key, was }: Spot) => (key && texts.get(key)) === undefined || texts.get(key!) === was.text;
  /** Строки, которые и теперь кончаются переносом: обе половины слова прежние */
  const halves = strips.map(({ place, spots }, r) => !!place.torn && kept(spots.at(-1)!) && kept(strips[r + 1].spots[0]));
  // Где перенос исчез, место на строке кончилось: иначе слово бы не делили
  const places = strips.map(({ place }, r) => ({ ...place, torn: halves[r], ...(r && strips[r - 1].place.torn && !halves[r - 1] && { first: Infinity }) }));
  const placed = flowed({ size, align, rows: places, spare }, rows.map((r) => r.map((m) => m.piece)));
  const met = halves.flatMap((h, r): [Word, Word][] => (h && placed[r].at(-1)!.row === placed[r + 1][0].row ? [[strips[r].spots.at(-1)!.was, strips[r + 1].spots[0].was]] : []));
  const end = strips.length - 1;
  /** Базовая линия строки, которой на листе может ещё не быть */
  const base = (row: number, x: number) => strips[Math.min(row, end)].track.base(x) + Math.max(0, row - end) * lead;
  /** Насколько изогнутая строка на новом месте слова круче, чем на прежнем */
  const turned = ({ span }: Spot, r: number, { row, x, width }: { row: number; x: number; width: number }): number => {
    const [old, now] = [strips[r].track, strips[Math.min(row, end)].track];
    if (!old.bent && !now.bent) return 0;
    return Math.atan(fallOf(now, x, x + width) / width) - Math.atan(fallOf(old, span.from, span.to) / (span.to - span.from));
  };
  /** Она же в невидимом слое: снимок и слой чуть расходятся, а слова одной строки должны стоять на одной высоте */
  const under = (row: number, x: number) => {
    const { track, spots } = strips[Math.min(row, end)];
    const near = spots.reduce((a, b) => (Math.abs(b.span.from - x) < Math.abs(a.span.from - x) ? b : a));
    return near.was.by + (base(row, x) - track.base(near.span.from)) / grid.sy;
  };
  // Если строка сжата слишком сильно, виновато в этом слово, которое выросло больше всех
  const typed = rows.flatMap((list, r) => list.flatMap((m, i) => (m.own ? [] : [{ ...m, at: placed[r][i] }])));
  const growth = (s: Spot) => sum(typed.flatMap((m) => (m.spot === s ? [m.piece.width] : []))) - s.span.to + s.span.from;
  const tight = new Map<number, Spot>();
  for (const { spot, piece, at } of typed) if (at.width < piece.width * (LEAST - 0.01) && !(growth(tight.get(at.row) ?? spot) > growth(spot))) tight.set(at.row, spot);
  const first = new Set(gone);

  // Подчёркивание. Слово, которое осталось собой, держит свой кусок черты при себе, а под новыми словами и в просветах, ставших шире, рисуем такую же.
  const puts = rows.flatMap((list, r) => list.map((m, i) => ({ ...m, m, r, at: placed[r][i] })));
  const runs: (typeof puts)[] = [];
  /** Одна ли черта под обоими словами строки */
  const kin = (a?: Spot, b?: Spot) => !!a?.under && a.under.from === b?.under?.from;
  puts.forEach((p, i) => {
    const prev = puts[i - 1];
    if (!p.spot.under) return;
    // Слова, черта под которыми переходила со строки на строку, сошлись на одной
    if (prev?.at.row === p.at.row && prev.spot.under && (prev.r !== p.r || kin(prev.spot, p.spot))) runs.at(-1)!.push(p);
    else runs.push([p]);
  });
  const edited = strips.flatMap((s) => s.spots.filter((x) => x.key && texts.has(x.key)));
  const model = edited.find((s) => s.look);
  /** Столбцы снимка, которые едут вместе со словом, если их меньше обычного */
  const reach = new Map<Made, [number, number]>();
  for (const run of runs) {
    const [a, b] = [run[0], run.at(-1)!];
    const held = ({ span, under }: Spot) => [Math.max(under!.from, span.left), Math.min(under!.to, span.right)];
    // Черта бывает чуть длиннее слов. А если она шла дальше под соседнее слово, теперь кончается вместе с этим.
    const before = strips[a.r].spots.findLast((s) => s.span.to < a.spot.span.from + 1);
    const after = strips[b.r].spots.find((s) => s.span.from > b.spot.span.to - 1);
    const from = a.at.x - (kin(before, a.spot) ? 0 : a.spot.span.from - held(a.spot)[0]);
    const to = b.at.x + b.at.width + (kin(b.spot, after) ? 0 : held(b.spot)[1] - b.spot.span.to);
    const { ink } = run.map((p) => p.spot.under!).reduce((m, u) => (u.seen > m.seen ? u : m));
    // Кусок черты или её остаток — не слово: в слое от него ничего не меняется. Но правка это того же слова.
    const mute = { word: { ...(run.find((p) => !p.own)?.spot ?? edited[0]).patch.word, w: 0, h: 0 } };
    /** На какой высоте черта идёт у левого (0) или у правого (1) края слова. Прежнее слово переезжает на целое число точек, и черта вместе с ним. */
    const level = ({ spot, own, r, at }: (typeof puts)[number], side: 0 | 1) => {
      const [dx, dy] = [at.x - spot.span.from, base(at.row, at.x) - base(r, spot.span.from)].map(Math.round);
      return (x: number) => (own ? base(r, x - dx) + dy : base(at.row, x)) + spot.under!.y[side];
    };
    /** Провести черту от точки до точки. На концах она на той же высоте, что под этими словами: на фото строка чуть гнётся. */
    const paint = (x0: number, x1: number, left: (x: number) => number, right: (x: number) => number) => {
      if (!model?.look || x1 - x0 < 0.75) return;
      const { pose, force, font, grain } = model.look;
      // Мягкий конец куска прячем под соседним
      const lap = pose.sx * 2 + 0.5;
      const [l, r] = [x0 > from ? x0 - lap : x0, x1 < to ? x1 + lap : x1];
      const [y0, y1] = [left(l), right(r)];
      const [most, dark] = [force, ink].map((list) => list.reduce((m, v) => (Math.abs(v) > Math.abs(m) ? v : m), 0));
      const [x, y] = [(l + grid.ox) / grid.sx, (y0 + grid.oy) / grid.sy];
      out.push({
        ...model.patch, ...mute, x, y, w: 0, h: 0,
        as: {
          text: '', font, force: ink.map((v) => (v / dark) * most), grain, x, y, size: 1, stretch: 1, grow: 0, lean: 0, sx: pose.sx / grid.k, sy: pose.sy / grid.k, crisp: pose.crisp,
          angle: (Math.atan2(y1 - y0, r - l) * 180) / Math.PI, rule: [Math.hypot(r - l, y1 - y0) / grid.k, thickOf(dark / most, pose) / grid.k],
        },
      });
    };
    let [done, near] = [from, level(a, 0)];
    for (const p of run) if (p.own) {
      const { m, spot, at } = p;
      const shift = Math.round(at.x - spot.span.from);
      const [l, r] = held(spot);
      paint(done, Math.min(l + shift, to), near, level(p, 0));
      [done, near] = [Math.max(done, Math.min(r + shift, to)), level(p, 1)];
      // Рядом подчёркнутого слова больше нет, а кусок черты до него остался
      const [x0, x1] = [l + shift < from - 1 ? spot.span.from - 1 : -Infinity, r + shift > to + 1 ? spot.span.to + 1 : Infinity];
      reach.set(m, [x0, x1]);
      for (const [u, v] of [[l, x0], [x1, r]]) if (v - u >= 1) out.push({ ...across(spot.patch, (u + grid.ox) / grid.sx, (v - u) / grid.sx), ...mute });
    }
    paint(done, to, near, level(b, 1));
  }

  rows.forEach((list, r) => list.forEach((m, i) => {
    const { spot, piece, text, own, misread, part, whole, edge } = m;
    const { was, patch, span } = spot;
    const at = placed[r][i];
    const shift = at.x - span.from;
    const drop = base(at.row, at.x) - base(r, span.from);
    // Где слово лежит в слое и где на снимке, немного расходится: эту разницу оставляем
    const by = under(at.row, at.x);
    const layer = { text: whole ?? text, x: was.x + shift / grid.sx, y: was.y + by - was.by, w: was.w, h: was.h, by, size: was.size, angle: was.angle, ...(was.bx !== undefined && { bx: was.bx + shift / grid.sx }) };
    if (own) {
      if (misread) first.delete(spot);
      if (!Math.round(shift) && !Math.round(drop)) {
        if (misread) out.push({ ...patch, w: 0, h: 0, layer });
        return;
      }
      // Краска рядом, которую никто не распознал, едет вместе со словом
      const [least, last] = reach.get(m) ?? [-Infinity, Infinity];
      const [left, right] = [Math.max(span.left, span.from - size * 0.6, least), Math.min(span.right, span.to + size * 0.6, last)];
      const turn = turned(spot, r, at);
      const bent = Math.abs(turn) * (span.to - span.from) > 1;
      const to = { dx: Math.round(shift) / grid.sx, dy: (bent ? drop + turn * ((left + right) / 2 - span.from) : Math.round(drop)) / grid.sy, ...(bent && { turn: (turn * grid.sx) / grid.sy }) };
      out.push({ ...across(patch, (left + grid.ox) / grid.sx, (right - left) / grid.sx), to, ...(part ? { word: { ...patch.word, w: 0, h: 0 } } : { layer }) });
      return;
    }
    const { pose, font, bold, italic, kern, force, grain } = spot.look!;
    const narrow = at.width / piece.width;
    const small = smaller(narrow);
    const x = edge === undefined ? pose.x + shift : at.x - edge * narrow;
    const y = pose.y + base(at.row, x) - base(r, pose.x);
    const turn = turned(spot, r, at);
    const as: Typed = {
      text, font, bold, italic, kern, force, grain, x: (x + grid.ox) / grid.sx, y: (y + grid.oy) / grid.sy,
      size: (pose.size * small) / grid.k, stretch: (pose.stretch * narrow) / small, grow: pose.grow / grid.k, lean: pose.lean - turn, sx: pose.sx / grid.k, sy: pose.sy / grid.k, crisp: pose.crisp, angle: ((pose.angle + turn) * 180) / Math.PI,
    };
    const wide = whole ? was.w + (at.width - span.to + span.from) / grid.sx : at.width / grid.sx;
    const made = { ...patch, as, layer: { ...layer, w: wide, ...(was.angle && { length: wide / Math.abs(Math.cos((was.angle * Math.PI) / 180)) }) }, ...(tight.get(at.row) === spot && { tight: true as const }) };
    // Первое из новых слов заодно стирает старое, остальные только пишут
    out.push(first.delete(spot) ? made : { ...made, x: as.x, y: as.y, w: 0, h: 0, word: { ...patch.word, w: 0, h: 0 } });
  }));
  return { patches: [...out, ...[...first].map((s) => s.patch)], met };
}

/** Во сколько раз длиннее может стать слово, стоящее боком: дальше краска или край листа */
function roomOf({ r, paper: { ink } }: Shot, { x, y, w, size, angle }: Sight): number {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  /** Есть ли что-нибудь поперёк строки на таком расстоянии от её начала */
  const busy = (u: number) => {
    for (let v = -size * 0.72; v < size * 0.22; v++) {
      const [px, py] = [Math.round(x + u * cos - v * sin), Math.round(y + u * sin + v * cos)];
      if (px < 0 || py < 0 || px >= r.width || py >= r.height || ink[py * r.width + px]) return true;
    }
    return false;
  };
  let free = 0;
  while (free < w / 2 && !busy(w + size * 0.08 + free)) free++;
  return 1 + Math.max(0, free - size * 0.3) / w;
}

/** Слово, стоящее боком: соседей у него не ищем, поэтому новое укладываем в место старого и в пустоту сразу за ним */
async function aside({ d, page, known }: Desk, word: Word): Promise<Retype> {
  const { words: [seen], patches: [patch] } = known.scan.see([word]);
  const { x, y, w, h, by, bx, size, angle } = word;
  // Слово за краем обрезанного листа: на снимке менять нечего, только в слое
  if (!patch.w) return async (texts) => {
    const text = texts.get(word)?.trim();
    return text === undefined || text === word.text ? [] : [{ ...patch, ...(text && { layer: { text, x, y, w, h, by, bx, size, angle, length: lengthOf(word) } }) }];
  };
  const rim = 24 + lengthOf(word) / 2;
  const area: Box = { x: patch.x - rim, y: patch.y - rim, w: patch.w + rim * 2, h: patch.h + rim * 2 };
  const { r, grid } = d.shot(page, area, [patch], ENOUGH);
  const { k } = grid;
  const shot = { r, paper: paperOf(r, k, [holeOf(patch, grid)]), grid };
  const own = await looker(shot, known.scan, known);
  const sight: Sight = {
    text: word.text, hole: holeOf(patch, grid), x: (word.bx ?? word.x) * grid.sx - grid.ox, y: word.by * grid.sy - grid.oy,
    w: lengthOf(word) * k, size: seen.size * k, angle: (word.angle * Math.PI) / 180, bold: false,
  };
  const look = (await unknown(word.text)) ? null : (await own.look([{ word: sight, near: [] }]))[0];
  const room = roomOf(shot, sight);
  own.close();
  return async (texts) => {
    const text = texts.get(word)?.trim();
    if (text === undefined || text === word.text) return [];
    if (!text) return [patch];
    if (!look || (await unknown(text))) return [{ ...patch, w: 0, h: 0, alien: true }];
    const { pose, font, bold, italic, kern, force, grain } = look;
    const outline = traced(await own.cover(look, text), text, kern);
    const need = (look.outline.width * room) / outline.width;
    const narrow = Math.max(LEAST, Math.min(1, need));
    const small = smaller(narrow);
    const part = (outline.width * narrow) / look.outline.width;
    return [{
      ...patch, ...(need < LEAST && { tight: true as const }),
      as: { text, font, bold, italic, kern, force, grain, x: (pose.x + grid.ox) / grid.sx, y: (pose.y + grid.oy) / grid.sy, size: (pose.size * small) / k, stretch: (pose.stretch * narrow) / small, grow: pose.grow / k, lean: pose.lean, sx: pose.sx / k, sy: pose.sy / k, crisp: pose.crisp, angle: word.angle },
      layer: { text, x, y, w: w * part, h: h * part, by, bx, size, angle, length: lengthOf(word) * part },
    }];
  };
}
