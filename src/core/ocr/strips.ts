/**
 * Полосы для чтения. Каждая строка выпрямлена вдоль своего изгиба, фон под ней белый, буквы чёрные. Ячейки одного ряда
 * таблицы лежат в общей полосе: рядом с соседями видно, строчная буква или заглавная, а чтецу хватает слов для догадки.
 */
import type { Sight } from './ink';
import { middle, spot, turned, type TextLine } from './lines';

/** Снимок в оттенках серого */
export interface Gray {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface Cell {
  line: TextLine;
  /** Место в полосе */
  x: number;
  w: number;
  /** Чему соответствует левый край: место вдоль строки */
  from: number;
  /** Сколько точек снимка в одной точке полосы */
  k: number;
  /** Насколько краска темнее бумаги, 0..1. У текста, который просвечивает с оборота, она бледная */
  force: number;
  /** Продолжает ту же строку, а не начинает новую ячейку */
  joined: boolean;
}

export interface Strip {
  lum: Uint8Array;
  w: number;
  h: number;
  cells: Cell[];
  look: Sight;
}
type Bare = Omit<Strip, 'look'>;
const seen = (s: Bare): Strip => ({ ...s, look: sightOf(s) });

/** Высота полосы. Сама строка занимает в ней середину, TALL точек, остальное запас: на нём видно, где кончаются хвосты */
export const HIGH = 80;
export const TALL = 64;
/** Поля по концам куска и просвет между ячейками, в высотах строки */
const ENDS = 0.2;
const APART = 0.9;
/** Длиннее полосу не делаем, тоже в высотах строки */
const LONG = 45;

/** Точка снимка, которая лежит в этой точке полосы */
export function toPage(s: Strip, x: number, y: number): [number, number] {
  const c = cellAt(s, x);
  return spot(c.line, c.from + (x - c.x) * c.k, (y - s.h / 2) * c.k);
}
export function cellAt(s: Strip, x: number): Cell {
  let i = 0;
  while (i < s.cells.length - 1 && x > (s.cells[i].x + s.cells[i].w + s.cells[i + 1].x) / 2) i++;
  return s.cells[i];
}

export function stripsOf(page: Gray, lines: TextLine[]): Strip[] {
  const next = nextOf(page, lines);
  const seams = seamsOf(page, lines, next);
  return rowsOf(lines, next).map((row) => {
    const same = sameHeight(row.map((i) => lines[i]));
    const parts = row.map((i, j) => {
      const line = same[j];
      const { start, end } = seams[i];
      const from = start ?? line.from - line.tall * ENDS;
      const k = line.tall / TALL;
      const w = Math.max(16, Math.round(((end ?? line.to + line.tall * ENDS) - from) / k));
      return { line, from, k, joined: j > 0 && start !== undefined, w, ...evened(cut(page, line, from, k, w), w, HIGH) };
    });
    const apart = Math.round(TALL * APART);
    const w = parts.reduce((s, p, j) => s + p.w + (j && !p.joined ? apart : 0), 0);
    const lum = new Uint8Array(w * HIGH).fill(255);
    let x = 0;
    const cells = parts.map(({ lum: part, ...c }, j) => {
      if (j && !c.joined) x += apart;
      for (let y = 0; y < HIGH; y++) lum.set(part.subarray(y * c.w, (y + 1) * c.w), y * w + x);
      const cell = { ...c, x };
      x += c.w;
      return cell;
    });
    return seen({ lum, w, h: HIGH, cells });
  });
}

/** Та же полоса, если читать её с другого конца */
export function flipped(s: Strip): Strip {
  const cells = s.cells.map((c, i) => ({ ...c, line: turned(c.line), x: s.w - c.x - c.w, from: -(c.from + c.w * c.k), joined: s.cells[i + 1]?.joined ?? false }));
  return seen({ lum: Uint8Array.from(s.lum).reverse(), w: s.w, h: s.h, cells: cells.reverse() });
}

/** Та же полоса, но в этих местах, от и до, чистая бумага */
export function wiped(s: Strip, spans: [number, number][]): Strip {
  const lum = Uint8Array.from(s.lum);
  for (const [a, b] of spans) for (let y = 0; y < s.h; y++) lum.fill(255, y * s.w + Math.max(0, Math.floor(a) - 1), y * s.w + Math.min(s.w, Math.ceil(b) + 1));
  return seen({ ...s, lum });
}
/** Та же полоса с новыми точками. Свет меряем заново: самое тёмное место могло уйти */
export const relit = (s: Strip, lum: Uint8Array): Strip => seen({ ...s, lum: evened(lum, s.w, s.h).lum });
export const inky = (s: Strip): boolean => s.look.top.some((v) => v !== 255);
/** По стольким строкам судим о листе: с какого конца его читать и есть ли на нём иероглифы */
const PROBE = 4;
export const longest = (list: Strip[]): Strip[] => [...list].sort((a, b) => b.w - a.w).slice(0, PROBE);

/** Кусок полосы во всю её высоту */
export function piece({ lum, w, h }: Strip, from: number, to: number): Gray {
  const data = new Uint8Array((to - from) * h);
  for (let y = 0; y < h; y++) data.set(lum.subarray(y * w + from, y * w + to), y * (to - from));
  return { data, width: to - from, height: h };
}

/** Те же полосы на листе, который повернули на turn градусов по часовой стрелке: 90, 180 или 270 */
export function onTurned(strips: Strip[], turn: number, { width, height }: Pick<Gray, 'width' | 'height'>): Strip[] {
  const [cos, sin, dx, dy] = turn === 90 ? [0, 1, height, 0] : turn === 180 ? [-1, 0, width, height] : [0, -1, 0, width];
  return strips.map((s) => ({
    ...s,
    cells: s.cells.map((c) => {
      const { line: l } = c;
      const [ux, uy] = [l.ux * cos - l.uy * sin, l.ux * sin + l.uy * cos];
      const along = dx * ux + dy * uy;
      return { ...c, from: c.from + along, line: { ...l, ux, uy, from: l.from + along, to: l.to + along, bend: [l.bend[0] + dy * ux - dx * uy, ...l.bend.slice(1)] } };
    }),
  }));
}

/**
 * Насколько ниже середины строки стоят её буквы, в точках снимка: там краски резко становится меньше. Середину модель ставит
 * по рамке букв, и у «на» она ниже, чем у «ИНН» в той же строке. null — ни букв, ни строки не видно
 */
function footOf({ data, width, height }: Gray, l: TextLine): number | null {
  const reach = Math.ceil(l.tall * 0.75);
  const rows = new Float64Array(reach * 2);
  const [step, block] = [Math.max(1, l.tall / 24), l.tall * 2];
  for (let from = l.from; from < l.to; from += block) {
    const n = Math.ceil((Math.min(l.to, from + block) - from) / step);
    const lum = new Uint8Array(n * reach * 2);
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) {
      const u = from + (i + 0.5) * step;
      const mid = middle(l, u);
      for (let j = 0; j < reach * 2; j++) {
        const v = mid + j - reach + 0.5;
        const [x, y] = [Math.floor(u * l.ux - v * l.uy), Math.floor(u * l.uy + v * l.ux)];
        hist[lum[j * n + i] = data[Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))]]++;
      }
    }
    const paper = level(hist, 0.5);
    for (let j = 0; j < reach * 2; j++) for (let i = 0; i < n; i++) rows[j] += Math.max(0, Math.abs(lum[j * n + i] - paper) - 24);
  }
  const w = Math.max(1, Math.round(l.tall * 0.05));
  let [best, foot] = [0, 0];
  for (let j = reach; j <= reach * 2 - w; j++) {
    let drop = 0;
    for (let i = 0; i < w; i++) drop += rows[j - 1 - i] - rows[j + i];
    if (drop > best) [best, foot] = [drop, j - reach];
  }
  return best > Math.max(...rows) * w * 0.35 ? foot : null;
}

/** Сосед справа, номер или −1. Кто сосед, решает продолжение строки: на перекошенном снимке ряды идут не по горизонтали */
function nextOf(page: Gray, lines: TextLine[]): number[] {
  const at = lines.map((l) => spot(l, (l.from + l.to) / 2));
  const feet = lines.map((l) => footOf(page, l));
  // Соседняя колонка текста бывает ниже на полстроки, а ячейки одной таблицы стоят на одной линии. По запятой рядом со словом этого не понять
  const inLine = (i: number, j: number, off: number, gap: number, tall: number) => {
    const [a, b] = [feet[i], feet[j]];
    const bit = gap < tall * APART && [i, j].some((n) => lines[n].to - lines[n].from < tall * 3);
    return a === null || b === null || bit || Math.abs(off + b - a) < tall * 0.15 + gap * 0.01;
  };
  const next = lines.map((l, i) => {
    let best = -1;
    let near = l.tall * 25;
    const size = l.to - l.from;
    const half = (l.from + l.to) / 2;
    // Куда смотрит конец строки. У короткого куска наклон случайный
    const slope = size > l.tall * 6 ? (middle(l, l.to) - middle(l, half)) / (size / 2) : 0;
    lines.forEach((o, j) => {
      if (i === j || Math.abs(o.ux * l.uy - o.uy * l.ux) > 0.06 || o.ux * l.ux + o.uy * l.uy < 0) return;
      const u = at[j][0] * l.ux + at[j][1] * l.uy;
      const gap = u - (o.to - o.from) / 2 - l.to;
      if (u <= half || gap >= near || gap < -0.6 * Math.min(l.tall, o.tall) || o.tall > l.tall * 1.9 || l.tall > o.tall * 1.9) return;
      const off = at[j][1] * l.ux - at[j][0] * l.uy - middle(l, l.to) - slope * Math.max(0, u - l.to);
      const tall = Math.min(l.tall, o.tall);
      if (Math.abs(off) < 0.42 * tall + gap * 0.01 && inLine(i, j, off, gap, tall)) [near, best] = [gap, j];
    });
    return best;
  });
  // На одного соседа могут претендовать двое: он достаётся тому, кто ближе
  const before = lines.map(() => -1);
  next.forEach((j, i) => {
    if (j < 0) return;
    const rival = before[j];
    if (rival >= 0 && lines[rival].to >= lines[i].to) next[i] = -1;
    else {
      if (rival >= 0) next[rival] = -1;
      before[j] = i;
    }
  });
  return next;
}

/** Соседи по ряду, слева направо */
function rowsOf(lines: TextLine[], next: number[]): number[][] {
  const rows: number[][] = [];
  lines.forEach((_, i) => {
    if (next.includes(i)) return;
    let row: number[] = [];
    let wide = 0;
    for (let j = i; j >= 0; j = next[j]) {
      const w = (lines[j].to - lines[j].from) / lines[j].tall + 1;
      if (row.length && wide + w > LONG) {
        rows.push(row);
        row = [];
        wide = 0;
      }
      row.push(j);
      wide += w;
    }
    rows.push(row);
  });
  return rows;
}

/**
 * Модель иногда режет одну строку на куски, и края кусков заходят друг на друга. Такие куски сшиваем по самому светлому
 * столбцу рядом со стыком, иначе буква у стыка прочтётся дважды. start и end — места вдоль своей строки
 */
function seamsOf(page: Gray, lines: TextLine[], next: number[]): { start?: number; end?: number }[] {
  const seams: { start?: number; end?: number }[] = lines.map(() => ({}));
  next.forEach((j, i) => {
    if (j < 0) return;
    const [a, b] = [lines[i], lines[j]];
    const tall = Math.min(a.tall, b.tall);
    const along = (l: TextLine, [x, y]: [number, number]) => x * l.ux + y * l.uy;
    const gap = along(a, spot(b, b.from)) - a.to;
    if (gap >= tall * APART) return;
    let [light, far, at] = [-1, 0, 0];
    const reach = Math.max(tall * 0.35, Math.abs(gap) / 2);
    for (let d = -reach; d <= reach; d++) {
      const u = a.to + gap / 2 + d;
      let dark = 255;
      for (let v = -tall * 0.36; v <= tall * 0.36; v++) {
        const [x, y] = spot(a, u, v);
        const [px, py] = [Math.round(x - 0.5), Math.round(y - 0.5)];
        if (px >= 0 && py >= 0 && px < page.width && py < page.height) dark = Math.min(dark, page.data[py * page.width + px]);
      }
      // Чуть более светлый столбец вдали от стыка не лучше соседнего
      if (dark > light + 6 || (dark > light - 6 && Math.abs(d) < far)) [light, far, at] = [Math.max(light, dark), Math.abs(d), u];
    }
    seams[i].end = at;
    seams[j].start = along(b, spot(a, at));
  });
  return seams;
}

/** Общая высота и общая середина ряда. Кусок «на» сам по себе ниже строки, в которой стоит */
function sameHeight(row: TextLine[]): TextLine[] {
  if (row.length < 2) return row;
  const main = row.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a));
  const slope = (middle(main, main.to) - middle(main, main.from)) / (main.to - main.from);
  const off = row.map((l) => {
    const [x, y] = spot(l, (l.from + l.to) / 2);
    const u = x * main.ux + y * main.uy;
    const inside = Math.max(main.from, Math.min(main.to, u));
    return l === main ? 0 : y * main.ux - x * main.uy - middle(main, inside) - slope * (u - inside);
  });
  const same = off.map((d) => Math.abs(d) < main.tall * 0.6);
  let lo = Math.min(...row.map((l, i) => (same[i] ? off[i] - l.tall / 2 : 0)));
  let hi = Math.max(...row.map((l, i) => (same[i] ? off[i] + l.tall / 2 : 0)));
  const over = (main.tall * 1.5) / (hi - lo);
  if (over < 1) [lo, hi] = [lo * over, hi * over];
  return row.map((l, i) => ({ ...l, bend: [l.bend[0] + (same[i] ? (lo + hi) / 2 - off[i] : 0), ...l.bend.slice(1)], tall: hi - lo }));
}

/** Вырезать строку вдоль её изгиба */
function cut(page: Gray, line: TextLine, from: number, k: number, w: number): Uint8Array {
  const { data, width, height } = page;
  const out = new Uint8Array(w * HIGH);
  // Уменьшая вдвое и больше, усредняем соседей, иначе тонкие штрихи пропадают
  const n = Math.max(1, Math.min(4, Math.round(k)));
  const share = 1 / (n * n);
  const sum = new Float32Array(HIGH);
  for (let x = 0; x < w; x++) {
    sum.fill(0);
    for (let a = 0; a < n; a++) {
      const u = from + (x + (a + 0.5) / n) * k;
      const mid = middle(line, u);
      for (let y = 0; y < HIGH; y++) for (let b = 0; b < n; b++) {
        const v = mid + (y + (b + 0.5) / n - HIGH / 2) * k;
        const px = Math.max(0, Math.min(width - 1.001, u * line.ux - v * line.uy - 0.5));
        const py = Math.max(0, Math.min(height - 1.001, u * line.uy + v * line.ux - 0.5));
        const [x0, y0] = [px | 0, py | 0];
        const [tx, ty] = [px - x0, py - y0];
        const i = y0 * width + x0;
        sum[y] += (data[i] * (1 - tx) + data[i + 1] * tx) * (1 - ty) + (data[i + width] * (1 - tx) + data[i + width + 1] * tx) * ty;
      }
    }
    for (let y = 0; y < HIGH; y++) out[y * w + x] = sum[y] * share + 0.5;
  }
  return out;
}

/** Ровный белый фон и чёрные буквы. Яркость бумаги и краски меряем вокруг каждого места: на снимках бывают тени */
function evened(lum: Uint8Array, w: number, h: number): { lum: Uint8Array; force: number } {
  const STEP = 8;
  const n = Math.ceil(w / STEP);
  const reach = Math.max(1, Math.round((h * 0.6) / STEP));
  const hist = Array.from({ length: n }, () => new Uint32Array(256));
  const all = new Uint32Array(256);
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const v = lum[y * w + x];
    hist[(x / STEP) | 0][v]++;
    all[v]++;
  }
  const dark = level(all, 0.02);
  const light = level(all, 0.98);
  const half = level(all, 0.5);
  const inverse = half - dark < light - half;
  const around = new Uint32Array(256);
  const add = (b: number, sign: number) => {
    if (hist[b]) for (let i = 0; i < 256; i++) around[i] += sign * hist[b][i];
  };
  for (let b = 0; b < reach; b++) add(b, 1);
  const paper = new Float32Array(n);
  const ink = new Float32Array(n);
  for (let b = 0; b < n; b++) {
    add(b + reach, 1);
    if (b > reach) add(b - reach - 1, -1);
    [paper[b], ink[b]] = inverse ? [level(around, 0.5), level(around, 0.97)] : [level(around, 0.8), level(around, 0.03)];
  }
  const out = new Uint8Array(lum.length);
  for (let x = 0; x < w; x++) {
    const f = Math.max(0, Math.min(n - 1, (x - STEP / 2) / STEP));
    const a = f | 0;
    const b = Math.min(n - 1, a + 1);
    const p = paper[a] + (paper[b] - paper[a]) * (f - a);
    let i = ink[a] + (ink[b] - ink[a]) * (f - a);
    // Где букв рядом нет, краску берём у всей строки, иначе зерно бумаги стало бы чёрным. В тени темнее и бумага, и краска
    if (!inverse) i = Math.min(i, (dark * p) / Math.max(1, light));
    const range = inverse ? Math.max(24, i - p) : Math.max(24, p - i);
    for (let y = 0; y < h; y++) {
      const v = lum[y * w + x];
      out[y * w + x] = Math.max(0, Math.min(255, (inverse ? (i - v) / range : 1 - (p - v) / range) * 255));
    }
  }
  return { lum: out, force: (light - dark) / Math.max(1, light) };
}

/** Яркость, темнее которой доля share всех точек */
function level(hist: Uint32Array, share: number): number {
  let total = 0;
  for (let i = 0; i < 256; i++) total += hist[i];
  let left = total * share;
  for (let i = 0; i < 256; i++) if ((left -= hist[i]) < 0) return i;
  return 255;
}

/** Что видно на полосе без чтецов: где краска, где просветы, где кончается одна ячейка и начинается другая */
export function sightOf(s: Bare): Sight {
  const top = new Uint8Array(s.w).fill(255);
  const bottom = new Uint8Array(s.w);
  const [above, below] = [ruleAt(s, 1), ruleAt(s, -1)];
  for (let x = 0; x < s.w; x++) {
    const dark = (y: number) => s.lum[y * s.w + x] < 128;
    // Краска, которая входит с самого края и до середины не достаёт, — это хвосты соседних строк
    let [a, b] = [above[x], s.h - below[x]];
    if (!a) while (a < s.h && dark(a)) a++;
    if (a > s.h * 0.3) a = 0;
    if (b === s.h) while (b > a && dark(b - 1)) b--;
    if (b < s.h * 0.7) b = s.h;
    while (a < b && !dark(a)) a++;
    while (b > a && !dark(b - 1)) b--;
    if (a < b) [top[x], bottom[x]] = [a, b];
  }
  return { gaps: inkGaps(s), top, bottom, walls: s.cells.flatMap((c, i) => (i && !c.joined ? [(s.cells[i - 1].x + s.cells[i - 1].w + c.x) / 2] : [])) };
}

/**
 * Линейка таблицы вдоль верхнего края полосы (side 1) или нижнего (side −1): сколько строк точек от края она занимает в каждом
 * столбце, 0 — её там нет. От запятых и хвостов букв её отличает то, что она тянется под всеми столбцами подряд.
 */
function ruleAt({ lum, w, h }: Bare, side: 1 | -1): Uint8Array {
  const ends = new Uint8Array(w);
  for (let x = 0; x < w; x++) {
    const dark = (d: number) => lum[(side > 0 ? d : h - 1 - d) * w + x] < 128;
    let d = 0;
    while (d < h * 0.2 && !dark(d)) d++;
    const from = d;
    while (d < h * 0.3 && dark(d)) d++;
    if (d > from && d < h * 0.3 && d - from < h * 0.12) ends[x] = d;
  }
  const near = Math.round(TALL * 0.6);
  let n = 0;
  const out = new Uint8Array(w);
  for (let x = -near; x < w; x++) {
    if (x + near < w) n += +(ends[x + near] > 0);
    if (x - near - 1 >= 0) n -= +(ends[x - near - 1] > 0);
    if (x >= 0 && n > (Math.min(w - 1, x + near) - Math.max(0, x - near) + 1) * 0.75) out[x] = ends[x];
  }
  return out;
}

/** Просветы между буквами: столбцы без краски, от и до */
export function inkGaps({ lum, w, h }: Bare): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let x = 0; x <= w; x++) {
    let empty = x < w;
    for (let y = Math.floor(h * 0.14); empty && y < h * 0.86; y++) if (lum[y * w + x] < 130) empty = false;
    if (empty && start < 0) start = x;
    if (!empty && start >= 0) {
      if (start > 0 && x < w && x - start > 1) out.push([start, x]);
      start = -1;
    }
  }
  return out;
}

/** Уменьшить или увеличить, усредняя всё, что попало в новую точку */
export function shrink({ data, width, height }: Gray, w: number, h: number): Float32Array {
  const parts = (from: number, to: number) => Array.from({ length: to }, (_, i) => {
    const size = Math.max(1, from / to);
    const a = Math.max(0, Math.min(from - size, ((i + 0.5) * from) / to - size / 2));
    const list: [number, number][] = [];
    for (let j = Math.floor(a); j < Math.min(from, Math.ceil(a + size)); j++) list.push([j, (Math.min(j + 1, a + size) - Math.max(j, a)) / size]);
    return list;
  });
  const cols = parts(width, w);
  const rows = parts(height, h);
  const line = new Float32Array(width);
  const out = new Float32Array(w * h);
  rows.forEach((list, y) => {
    line.fill(0);
    for (const [j, share] of list) for (let x = 0, p = j * width; x < width; x++, p++) line[x] += data[p] * share;
    cols.forEach((some, x) => {
      let s = 0;
      for (const [j, share] of some) s += line[j] * share;
      out[y * w + x] = s;
    });
  });
  return out;
}
