import { DATE_WORDS, SEAL_MARKS, SEAL_WORDS, SIGN_LABELS, SIGN_WORDS } from './lexicon';
import { pageWords, type Word } from './layout';
import type { Raster } from './env';
import { skewAngle, tiltedGray } from './pixels';
import type { Box, Glyph } from './pdfium';

/**
 * Места, которые в бланке заполняют от руки: пустые строки, клетки таблицы, рамки, квадратики и кружки.
 * Линии и рамки видны на снимке страницы без текста, подчёркивания и квадратики-символы — среди букв.
 */

export type BlankType = 'text' | 'multiline' | 'check' | 'radio' | 'date' | 'signature';

export interface Blank extends Box {
  type: BlankType;
  name: string;
  /** Чья подпись: имя напечатано рядом с чертой */
  person?: string;
  /** Одна буква в клетке: сколько клеток */
  comb?: number;
  /** Что означает кружок */
  option?: string;
  /** Кружки одного вопроса: выбрать можно только один */
  group?: number;
}

interface Cell extends Box {
  round: boolean;
  text: Word[];
  /** В клетке уже что-то есть */
  used: boolean;
}

interface Row extends Box {
  /** Как нашли: линия, подчёркивания, рамка */
  from: 'rule' | 'marks' | 'cell';
  by: number;
  comb?: number;
  cell?: Cell;
}

const CHECKS = /[☐□❏❐❑❒▢◻⬜\uf06f\uf0a8\uf071\uf072\uf0a3]/;
const ROUNDS = /[○◯⚪⭘\uf0a1\uf06d]/;
const DINGS = /wingding|dingbat|symbol/i;

export interface BlankOptions {
  lines: boolean;
  cells: boolean;
  checks: boolean;
}

/** Скан почти всегда лежит чуть криво: выпрямляем снимок и буквы, ищем, потом возвращаем рамки на место */
export function findOnScan(shot: Raster, k: number, glyphs: Glyph[], taken: Box[], o: BlankOptions): Blank[] {
  const angle = skewAngle(shot, 3);
  if (Math.abs(angle) < 0.04) return findBlanks(shot, k, glyphs, taken, o, true);
  const [cx, cy] = [shot.width / k / 2, shot.height / k / 2];
  const spin = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return (x: number, y: number): [number, number] => [(x - cx) * Math.cos(rad) - (y - cy) * Math.sin(rad) + cx, (x - cx) * Math.sin(rad) + (y - cy) * Math.cos(rad) + cy];
  };
  const move = <T extends Box>(b: T, by: (x: number, y: number) => [number, number]): T => {
    const [x, y] = by(b.x + b.w / 2, b.y + b.h / 2);
    return { ...b, x: x - b.w / 2, y: y - b.h / 2 };
  };
  const there = spin(-angle);
  const back = spin(angle);
  const letters = glyphs.map((g) => {
    const [bx, by] = there(g.bx, g.by);
    return { ...move(g, there), bx, by, angle: Math.abs(g.angle - ((angle + 360) % 360)) < 1 || g.angle > 357 || g.angle < 3 ? 0 : g.angle };
  });
  return findBlanks(tiltedGray(shot, -angle), k, letters, taken.map((b) => move(b, there)), o, true).map((b) => move(b, back));
}

export function findBlanks(shot: Raster, k: number, glyphs: Glyph[], taken: Box[], o: BlankOptions, scan = false): Blank[] {
  const straight = glyphs.filter((g) => g.angle < 1 || g.angle > 359);
  const { runs, boxes, leaders, rest } = markGlyphs(straight);
  const sight = new Sight(shot, k, scan);
  const words = scan ? cleanScan(sight, pageWords(rest), leaders) : pageWords(rest);
  const lines = sight.lines();
  const cells = sight.cells().map((c): Cell => {
    const text = words.filter((w) => inside(c, w.x + w.w / 2, w.by - w.size * 0.3));
    // Рукописный или непрочитанный текст распознавание пропускает, но на снимке он виден
    return { ...c, text, used: text.length > 0 || (scan && c.w > 19 && sight.ink({ x: c.x + 2, y: c.y + 2, w: c.w - 4, h: c.h - 4 }) > 1.5) };
  });

  const rows: Row[] = [];
  const ticks: (Box & { round: boolean })[] = [...boxes];
  // Квадратики и кружки: рядом стоит подпись, сами пустые
  const small = cells.filter((c) => tickSized(c) && !c.used);
  const combs = combine(cells);
  const inComb = new Set(combs.flatMap((x) => x.cells));
  for (const c of small) {
    if (inComb.has(c)) continue;
    const mate = words.some((w) => sameRow(c, w) && ((w.x >= c.x + c.w - 1 && w.x - c.x - c.w < 22) || (w.x + w.w <= c.x + 1 && c.x - w.x - w.w < 12)));
    if (mate && !ticks.some((x) => overlap(x, c) > 0.4)) ticks.push(c);
  }
  const isTick = new Set<Box>(ticks);
  if (o.cells) {
    for (const x of combs) rows.push({ ...x.box, from: 'cell', by: x.box.y + x.box.h - 3, comb: x.cells.length });
    for (const c of cells) if (!c.round && !inComb.has(c) && !isTick.has(c)) rows.push(...freeIn(c, cells, words));
  }
  if (o.lines) {
    for (const r of runs) rows.push({ ...above(r.x, r.x + r.w, r.by + 1, r.size, words), from: 'marks', by: r.by });
    for (const l of lines) {
      const free = writable(l, words, lines);
      if (!free || (scan && sight.ink({ x: free.x + 1, y: l.y - 9, w: free.w - 2, h: 7 }) > 2.5)) continue;
      // Под одной длинной чертой бывает несколько подписей: «(должность)  (подпись)  (фамилия)»
      const marks = groupsUnder(l, words);
      const cuts = marks.length > 1 && marks.length < 4 ? marks.slice(1).map((g, i) => (marks[i].right + g.left) / 2) : [];
      const edges = [free.x, ...cuts.filter((c) => c > free.x + 20), free.x + free.w];
      edges.slice(1).forEach((right, i) => rows.push({ ...above(edges[i] + (i ? 4 : 0), right - (i < edges.length - 2 ? 4 : 0), l.y, 11, words), from: 'rule', by: l.y }));
    }
  }
  const busy = (b: Box) => taken.some((x) => overlap(b, x) > 0.25);
  const kept: Row[] = [];
  for (const r of rows.sort((a, b) => order[a.from] - order[b.from])) if (r.w > 12 && r.h > 7 && !busy(r) && !kept.some((x) => overlap(r, x) > 0.35)) kept.push(r);
  kept.sort(reading);
  const marks = o.checks ? ticks.filter((b) => !busy(b)).sort(reading) : [];

  const all: Box[] = [...kept, ...marks];
  let last = '';
  const blanks: Blank[] = kept.map((r, i) => {
    const part = datePart(r, kept[i - 1], words);
    const sign = part ? null : signLine(r, words, kept);
    if (sign?.person) {
      last = '';
      return { x: r.x, y: r.y, w: r.w, h: r.h, type: 'signature', name: SIGN, person: sign.person };
    }
    // Безымянная строка сразу под другой продолжает её: «Причина» на трёх строках
    const name = part || (sign?.role === 'name' ? NAME : nameOf(r, words, all, cells) || (sign ? SIGN : i && follows(kept[i - 1], r, words) ? last : ''));
    last = part ? '' : name;
    const type = r.comb ? 'text' : sign ? (sign.role === 'sign' ? 'signature' : 'text') : SIGN_WORDS.test(name) || SIGN_LABELS.test(name) ? 'signature' : !part && DATE_WORDS.test(name) && r.w < 190 && r.h < 34 ? 'date' : r.h > 34 ? 'multiline' : 'text';
    return { x: r.x, y: r.y, w: r.w, h: r.h, type, name, ...(r.comb ? { comb: r.comb } : {}) };
  });
  const groups = rounds(marks.filter((m) => m.round));
  const sets = [...new Set(groups.values())];
  for (const m of marks) {
    const name = beside(m, words, all);
    const g = groups.get(m);
    blanks.push({ x: m.x, y: m.y, w: m.w, h: m.h, type: m.round ? 'radio' : 'check', name: g ? nameOfGroup(g, words) : name, ...(g ? { option: name, group: sets.indexOf(g) } : {}) });
  }
  return blanks.sort(reading);
}

/**
 * Распознавание читает квадратики как «О» или «[]», а линии таблиц — как случайные буквы. Такие слова убираем,
 * а настоящие стираем со снимка, чтобы от страницы остались линии и рамки.
 */
function cleanScan(sight: Sight, words: Word[], leaders: Box[]): Word[] {
  const small = sight.cells().filter(tickSized);
  // Один кружок — скорее буква «О». Кружки для ответа стоят группой и одного размера.
  const rings = rounds(small.filter((c) => c.round));
  const marks = small.filter((c) => !c.round || rings.get(c)!.filter((x) => Math.abs(x.w - c.w) < 1.2).length > 1);
  const body = (w: Word): Box => ({ x: w.x - 0.6, y: w.by - w.size * 0.73, w: w.w + 1.2, h: w.size * 0.95 });
  const usual = [...words].sort((a, b) => a.size - b.size)[words.length >> 1]?.size ?? 12;
  const kept = words.filter((w) => {
    const b = body(w);
    if (w.size > usual * 3.5) return false;
    const wide: Box = { x: b.x - 2, y: b.y - 2, w: b.w + 4, h: b.h + 4 };
    if (w.text.length < 4 && marks.some((c) => b.w < c.w + 9 && inside(wide, c.x + c.w / 2, c.y + c.h / 2))) return false;
    return sight.ink(b) > 0.04 * b.w * b.h;
  });
  for (const w of kept) if (/[\p{L}\d]/u.test(w.text)) sight.wipe(body(w));
  leaders.forEach((b) => sight.wipe(b));
  return kept;
}

/** Размер галочки или кружка */
const tickSized = (c: Box) => c.w >= 5 && c.w <= 19 && Math.abs(c.w - c.h) <= Math.max(1.4, c.w * 0.14);

const order = { marks: 0, cell: 1, rule: 2 };
const reading = (a: Box, b: Box) => (Math.abs(a.y + a.h - b.y - b.h) < 6 ? a.x - b.x : a.y + a.h - b.y - b.h);
const inside = (b: Box, x: number, y: number) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h;
const overlap = (a: Box, b: Box) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / Math.min(a.w * a.h, b.w * b.h) : 0;
};
const sameRow = (b: Box, w: Word) => w.by > b.y + b.h * 0.3 && w.by < b.y + b.h + 4.5;

/* ------------------------------ Среди букв ------------------------------ */

interface Run extends Box {
  by: number;
  size: number;
}

/** Подчёркивания, отточия, квадратики-символы и пары скобок «[ ]». Остальные буквы отдаём отдельно. */
function markGlyphs(list: Glyph[]): { runs: Run[]; boxes: (Box & { round: boolean })[]; leaders: Box[]; rest: Glyph[] } {
  const runs: Run[] = [];
  const leaders: Box[] = [];
  const boxes: (Box & { round: boolean })[] = [];
  const used = new Set<Glyph>();
  const solid = list.filter((g) => g.c.trim());
  for (let i = 0; i < solid.length; i++) {
    const g = solid[i];
    if (g.c === '_' || g.c === '.' || g.c === '…') {
      let j = i;
      while (solid[j + 1]?.c === g.c && Math.abs(solid[j + 1].by - g.by) < 1.5 && solid[j + 1].bx - solid[j].bx < g.size * 1.1 && solid[j + 1].bx > solid[j].bx) j++;
      const n = j - i + 1;
      const last = solid[j];
      const next = solid[j + 1];
      // Точки в оглавлении ведут к номеру страницы: заполнять их не нужно
      const contents = g.c !== '_' && next && (/\d/.test(next.c) || (/[SOIlBZ]/.test(next.c) && solid[j + 2]?.by !== next.by)) && Math.abs(next.by - g.by) < 1.5;
      if (n >= (g.c === '_' ? 3 : g.c === '…' ? 3 : 9)) {
        const row = { x: g.x, y: g.y, w: last.x + Math.max(last.w, last.adv ?? 0) - g.x, h: g.h, by: g.by, size: g.size };
        if (contents) leaders.push({ x: row.x - 1, y: g.by - g.size * 0.5, w: row.w + 2, h: g.size * 0.8 });
        else runs.push(row);
        for (; i <= j; i++) used.add(solid[i]);
        i = j;
        continue;
      }
    }
    const ding = DINGS.test(g.font);
    if (CHECKS.test(g.c) || (ding && /[oq¨]/.test(g.c))) {
      boxes.push({ ...square(g), round: false });
      used.add(g);
      continue;
    }
    if (ROUNDS.test(g.c) || (ding && /[m¡]/.test(g.c))) {
      boxes.push({ ...square(g), round: true });
      used.add(g);
      continue;
    }
    const pair = g.c === '[' ? ']' : g.c === '(' ? ')' : '';
    const next = solid[i + 1];
    if (pair && next?.c === pair && Math.abs(next.by - g.by) < 1 && next.x - g.x - g.w > g.size * 0.2 && next.x - g.x - g.w < g.size * 2.4) {
      const side = Math.min(g.size * 0.95, next.x - g.x - g.w + 3);
      boxes.push({ x: (g.x + g.w + next.x) / 2 - side / 2, y: g.by - side * 0.86, w: side, h: side, round: pair === ')' });
      used.add(g).add(next);
      i++;
    }
  }
  // На месте убранных знаков остаётся пробел, иначе соседние слова слипнутся
  return { runs, boxes, leaders, rest: list.map((g) => (used.has(g) ? { ...g, c: ' ' } : g)) };
}

const square = (g: Glyph): Box => {
  const side = Math.min(15, Math.max(8, Math.max(g.w, g.h * 0.8)));
  return { x: g.x + g.w / 2 - side / 2, y: g.y + g.h / 2 - side / 2, w: side, h: side };
};

/* ------------------------------ На снимке ------------------------------ */

/** Группы, которые сливаются по ходу дела */
class Union {
  readonly up: number[] = [];
  add(): number {
    return this.up.push(this.up.length) - 1;
  }
  root(i: number): number {
    while (this.up[i] !== i) i = this.up[i] = this.up[this.up[i]];
    return i;
  }
  join(a: number, b: number): void {
    this.up[this.root(b)] = this.root(a);
  }
}

/** Снимок страницы: тёмные точки, клетки и линии на нём */
class Sight {
  private readonly dark: Uint8Array;
  /** Точки длинных линий и рамок: буквами они быть не могут */
  private readonly frame: Uint8Array | null = null;
  private readonly W: number;
  private readonly H: number;

  constructor(private readonly shot: Raster, private readonly k: number, private readonly scan: boolean) {
    const { width: W, height: H, data } = shot;
    [this.W, this.H] = [W, H];
    this.dark = new Uint8Array(W * H);
    for (let i = 0, p = 0; i < this.dark.length; i++, p += 4) if (data[p] * 0.3 + data[p + 1] * 0.59 + data[p + 2] * 0.11 < 214 && data[p + 3] > 60) this.dark[i] = 1;
    if (scan) this.frame = this.longRuns(16 * k);
  }

  /** Прямые от этой длины, по горизонтали и по вертикали */
  private longRuns(min: number): Uint8Array {
    const { W, H, dark } = this;
    const out = new Uint8Array(W * H);
    const scan = (outer: number, inner: number, at: (a: number, b: number) => number) => {
      for (let a = 0; a < outer; a++) {
        let from = -1;
        for (let b = 0; b <= inner; b++) {
          if (b < inner && dark[at(a, b)]) {
            if (from < 0) from = b;
          } else if (from >= 0) {
            if (b - from >= min) for (let q = from; q < b; q++) out[at(a, q)] = 1;
            from = -1;
          }
        }
      }
    };
    scan(H, W, (y, x) => y * W + x);
    scan(W, H, (x, y) => y * W + x);
    return out;
  }

  private span(b: Box): [number, number, number, number] {
    const { k, W, H } = this;
    return [Math.max(0, Math.round(b.x * k)), Math.max(0, Math.round(b.y * k)), Math.min(W, Math.round((b.x + b.w) * k)), Math.min(H, Math.round((b.y + b.h) * k))];
  }

  /** Сколько в рамке написано, в квадратных пунктах. Линии и отдельные точки шума не считаем. */
  ink(b: Box): number {
    const [x0, y0, x1, y1] = this.span(b);
    const { W, dark, frame } = this;
    const on = (i: number) => dark[i] && !frame?.[i];
    let n = 0;
    for (let y = y0; y < y1 - 1; y++) for (let x = x0; x < x1 - 1; x++) if (on(y * W + x) && on(y * W + x + 1) && on((y + 1) * W + x) && on((y + 1) * W + x + 1)) n++;
    return n / (this.k * this.k);
  }

  /** Стереть буквы, не задев линий */
  wipe(b: Box): void {
    const [x0, y0, x1, y1] = this.span(b);
    for (let y = y0; y < y1; y++) for (let i = y * this.W + x0; i < y * this.W + x1; i++) if (!this.frame?.[i]) this.dark[i] = 0;
  }

  /** Светлые области, со всех сторон обведённые линиями или отличающиеся от листа цветом */
  cells(): (Box & { round: boolean })[] {
    const { W, H, k, dark, scan } = this;
    const { data } = this.shot;
    const sets = new Union();
    const x0: number[] = [], x1: number[] = [], y0: number[] = [], y1: number[] = [], area: number[] = [];
    // Соседние точки одного светлого цвета. Поле без рамки отличается от листа только подложкой. На сканах цвет бумаги плывёт, там его не сравниваем.
    const tint = (i: number) => (scan ? 0 : (data[i * 4] << 16) | (data[i * 4 + 1] << 8) | data[i * 4 + 2]);
    const alike = (a: number, b: number) => a === b || (Math.abs((a >> 16) - (b >> 16)) < 5 && Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) < 5 && Math.abs((a & 255) - (b & 255)) < 5);
    let prev: [number, number, number, number][] = [];
    for (let y = 0; y < H; y++) {
      const cur: [number, number, number, number][] = [];
      let at = 0;
      for (let x = 0; x < W; ) {
        if (dark[y * W + x]) {
          x++;
          continue;
        }
        const from = x;
        const c = tint(y * W + x);
        while (x < W && !dark[y * W + x] && alike(tint(y * W + x), c)) x++;
        const id = sets.add();
        x0.push(from); x1.push(x); y0.push(y); y1.push(y + 1); area.push(x - from);
        while (at < prev.length && prev[at][1] <= from) at++;
        for (let q = at; q < prev.length && prev[q][0] < x; q++) if (alike(prev[q][3], c)) sets.join(prev[q][2], id);
        cur.push([from, x, id, c]);
      }
      prev = cur;
    }
    // Размеры копим у каждой полоски, а складываем в конце, когда известно, что с чем слилось
    x0.forEach((_, i) => {
      const r = sets.root(i);
      if (r === i) return;
      x0[r] = Math.min(x0[r], x0[i]);
      x1[r] = Math.max(x1[r], x1[i]);
      y0[r] = Math.min(y0[r], y0[i]);
      y1[r] = Math.max(y1[r], y1[i]);
      area[r] += area[i];
    });
    const out: (Box & { round: boolean })[] = [];
    x0.forEach((_, i) => {
      if (sets.root(i) !== i || x0[i] === 0 || y0[i] === 0 || x1[i] === W || y1[i] === H) return;
      const w = x1[i] - x0[i];
      const h = y1[i] - y0[i];
      if (w < 5 * k || h < 5 * k) return;
      const full = area[i] / (w * h);
      const round = full > 0.72 && full < 0.86 && Math.abs(w - h) <= 1.6 * k && w < 19 * k;
      // На скане в клетке может остаться непрочитанный текст: клеткой она от этого быть не перестаёт
      if (full > (scan && w > 19 * k ? 0.8 : 0.93) || round) out.push({ x: x0[i] / k, y: y0[i] / k, w: w / k, h: h / k, round });
    });
    return out;
  }

  /** Горизонтальные линии, сплошные и пунктирные, которые не служат стороной рамки */
  lines(): Box[] {
    const { W, H, k, dark } = this;
    const gap = Math.round(4.2 * k);
    const min = Math.round(7 * k);
    // Куски линии в каждом ряду точек. Чуть наклонная линия спускается ступеньками, поэтому соседние ряды сцепляем.
    const sets = new Union();
    const runs: { y: number; from: number; to: number; on: number }[] = [];
    let prev: number[] = [];
    let before: number[] = [];
    for (let y = 0; y < H; y++) {
      const cur: number[] = [];
      let from = -1;
      let to = 0;
      let on = 0;
      const flush = () => {
        if (from >= 0 && to - from >= min && on >= (to - from) * 0.4) {
          const id = sets.add();
          runs.push({ y, from, to, on });
          cur.push(id);
          for (const q of [...prev, ...before]) if (runs[q].from <= to + gap && runs[q].to >= from - gap) sets.join(q, id);
        }
        from = -1;
      };
      for (let x = 0; x < W; x++) {
        if (!dark[y * W + x]) {
          if (from >= 0 && x - to > gap) flush();
          continue;
        }
        if (from < 0) [from, on] = [x, 0];
        on++;
        to = x + 1;
      }
      flush();
      [before, prev] = [prev, cur];
    }
    const found = new Map<number, Box>();
    runs.forEach((r, i) => {
      const at = sets.root(i);
      const l = found.get(at);
      if (!l) return void found.set(at, { x: r.from, y: r.y, w: r.to - r.from, h: 1 });
      const right = Math.max(l.x + l.w, r.to);
      l.x = Math.min(l.x, r.from);
      l.w = right - l.x;
      l.h = r.y + 1 - l.y;
    });
    const out = [...found.values()].filter((l) => l.w >= 14 * k);
    const near = Math.round(3 * k);
    /** У конца линии вверх или вниз идёт другая линия: значит, это угол рамки */
    const corner = (l: Box, x: number) => {
      for (const way of [-1, 1]) {
        let n = 0;
        for (let d = 2; d <= near + 2; d++) {
          const y = Math.round(way < 0 ? l.y - d : l.y + l.h - 1 + d);
          if (y < 0 || y >= H) break;
          for (let q = -2; q <= 2; q++) if (dark[y * W + Math.min(W - 1, Math.max(0, Math.round(x + q)))]) { n++; break; }
        }
        if (n >= near - 1) return true;
      }
      return false;
    };
    return out.filter((l) => l.h <= 2.6 * k && !(corner(l, l.x) && corner(l, l.x + l.w - 1))).map((l) => ({ x: l.x / k, y: l.y / k, w: l.w / k, h: l.h / k }));
  }
}

/* ------------------------------ Клетки ------------------------------ */

/** Ряды одинаковых клеток «по букве в клетку» */
function combine(cells: Cell[]): { cells: Cell[]; box: Box }[] {
  const list = cells.filter((c) => !c.round && !c.used && c.w >= 7 && c.w <= 27 && c.h >= 9 && c.h <= 34).sort(reading);
  const strings: Cell[][] = [];
  for (const c of list) {
    const row = strings.find((s) => {
      const l = s.at(-1)!;
      return Math.abs(l.y - c.y) < 1.2 && Math.abs(l.h - c.h) < 1.2 && Math.abs(l.w - c.w) < 1.6 && c.x - l.x - l.w > -0.5 && c.x - l.x - l.w < 3.2;
    });
    if (row) row.push(c);
    else strings.push([c]);
  }
  const long = strings.filter((s) => s.length >= 4);
  // Дата по клеткам: «дд», «мм», «гггг» стоят в одном ряду
  const short = strings.filter((s) => s.length >= 2 && s.length < 4 && (long.some((l) => Math.abs(l[0].y - s[0].y) < 2) || strings.some((x) => x !== s && x.length >= 2 && Math.abs(x[0].y - s[0].y) < 2)));
  // Пустая таблица из одинаковых клеток — не анкета: в ней ряды стоят друг под другом вплотную
  const grid = (s: Cell[]) => strings.some((x) => x !== s && x.length === s.length && Math.abs(x[0].x - s[0].x) < 1 && Math.abs(Math.abs(x[0].y - s[0].y) - s[0].h) < 3);
  return [...long, ...short].filter((s) => !grid(s)).map((s) => ({ cells: s, box: { x: s[0].x, y: s[0].y, w: s.at(-1)!.x + s.at(-1)!.w - s[0].x, h: s[0].h } }));
}

const mates = (c: Cell, all: Cell[], way: 'x' | 'y') => {
  const size = way === 'x' ? 'w' : 'h';
  return all.filter((o) => !o.round && Math.abs(o[way] - c[way]) < 1.8 && Math.abs(o[size] - c[size]) < 2.4);
};

/** Где в этой клетке писать. Таблицу с готовыми данными не трогаем. */
function freeIn(c: Cell, all: Cell[], words: Word[]): Row[] {
  if (c.w < 22 || c.h < 10 || c.h > 260) return [];
  const pad = Math.min(1.5, c.h * 0.08);
  const box = (b: Box): Row => ({ x: b.x + pad, y: b.y + pad, w: b.w - pad * 2, h: b.h - pad * 2, from: 'cell', by: b.y + b.h - 3, cell: c });
  if (c.used && !c.text.length) return [];
  if (c.text.length) {
    // Подпись внутри клетки: «Фамилия:» слева или мелкая надпись сверху
    const right = Math.max(...c.text.map((w) => w.x + w.w));
    const bottom = Math.max(...c.text.map((w) => w.by + w.size * 0.25));
    const rows = new Set(c.text.map((w) => Math.round(w.by / 3))).size;
    const size = c.text[0].size;
    if (rows === 1 && /[:：]$/.test(c.text.at(-1)!.text) && c.x + c.w - right > 46) return [box({ x: right + 3, y: c.y, w: c.x + c.w - right - 3, h: c.h })];
    if (rows <= 2 && size <= 8.6 && c.y + c.h - bottom > Math.max(12, size * 1.6) && c.w > 40) return [box({ x: c.x, y: bottom + 1, w: c.w, h: c.y + c.h - bottom - 1 })];
    return [];
  }
  const col = mates(c, all, 'x').sort((a, b) => a.y - b.y);
  const row = mates(c, all, 'y');
  // Сетка без единой надписи — рисунок или график, а не таблица
  if ([...col, ...row].some((x) => (x.used && !x.text.length) || x.text.some((w) => !NUMBER.test(w.text)))) {
    const below = col.slice(col[0].used ? 1 : 0);
    const filled = below.filter((x) => x.used).length;
    if (filled > 0 && filled >= below.length * 0.5) return [];
    // Пустой угол таблицы и строка «Итого» с готовой суммой
    if (row.some((x) => x.x > c.x && x.used) && !row.some((x) => x.x < c.x && x.used)) return [];
    return [box(c)];
  }
  // Одинокая рамка: нужна подпись рядом, иначе это украшение
  const label = words.some((w) => !NUMBER.test(w.text) && ((sameRow(c, w) && w.x + w.w <= c.x + 2 && c.x - w.x - w.w < 160)
    || (w.x < c.x + c.w && w.x + w.w > c.x && c.y - w.by > 0 && c.y - w.by < 28)
    || (w.x + w.w / 2 > c.x && w.x + w.w / 2 < c.x + c.w && w.y - c.y - c.h > -1 && w.y - c.y - c.h < 12)));
  return label ? [box(c)] : [];
}

/* ------------------------------ Линии ------------------------------ */

/** Поле стоит на линии и не заходит на текст над ней */
function above(x: number, right: number, line: number, size: number, words: Word[]): Box {
  let top = line - Math.min(18, Math.max(13, size * 1.45));
  for (const w of words) if (w.x < right - 2 && w.x + w.w > x + 2 && w.by < line - 3 && w.by + w.size * 0.22 > top) top = w.by + w.size * 0.22;
  return { x, y: top, w: right - x, h: line - top };
}

/** Мелкая надпись сразу под чертой */
const caption = (w: Word, line: number) => w.size <= 9.2 && w.by - line > 4 && w.by - line < 9 + w.size * 0.8;

/** Мелкие подписи под чертой, по группам */
function groupsUnder(l: Box, words: Word[]): { left: number; right: number; text: string }[] {
  const near = words.filter((w) => caption(w, l.y) && w.x < l.x + l.w && w.x + w.w > l.x);
  if (!near.length) return [];
  const by = Math.min(...near.map((w) => w.by));
  // Строка целиком: у сноски она длиннее черты, у подписи короче
  const row = words.filter((w) => Math.abs(w.by - by) < 2.5 && w.x + w.w > l.x - 30 && w.x < l.x + l.w + 60).sort((a, b) => a.x - b.x);
  const out: { left: number; right: number; text: string }[] = [];
  for (const w of row) {
    const g = out.at(-1);
    if (g && w.x - g.right < w.size * 1.6) {
      g.right = Math.max(g.right, w.x + w.w);
      g.text += ` ${w.text}`;
    } else out.push({ left: w.x, right: w.x + w.w, text: w.text });
  }
  return out.filter((g) => g.right > l.x && g.left < l.x + l.w);
}

/** Короткая черта годится, только если вокруг неё дата: «__» или 20__ */
function dated(l: Box, words: Word[]): boolean {
  const row = words.filter((w) => Math.abs(w.by - l.y) < 6).sort((a, b) => a.x - b.x);
  const left = row.filter((w) => w.x + w.w <= l.x + 3).at(-1);
  const right = row.find((w) => w.x >= l.x + l.w - 3);
  return !!left && l.x - left.x - left.w < 8 && ((/[«"“]$/.test(left.text) && !!right && /^[»"”]/.test(right.text)) || /^(?:19|20|201|202|203)$/.test(left.text));
}

const NUMBER = /^[\d\s.,%°$€£₽+\-–−]+$/;

/** Часть линии, на которой можно писать. Подчёркнутый текст, разделители, сноски и сетка графиков отпадают. */
function writable(l: Box, words: Word[], all: Box[]): { x: number; w: number } | null {
  const over = words.filter((w) => w.x < l.x + l.w - 1 && w.x + w.w > l.x + 1);
  // Черта поперёк букв — зачёркнутый текст
  if (over.filter((w) => w.by > l.y + l.h + 1 && w.by - w.size * 0.62 < l.y).reduce((n, w) => n + w.w, 0) > l.w * 0.4) return null;
  const on = over.filter((w) => w.by > l.y - 5.5 && w.by < l.y + l.h + 1);
  const from = on.length ? Math.max(...on.map((w) => w.x + w.w)) + 3 : l.x;
  const w = l.x + l.w - from;
  if ((w < 26 && !dated(l, words)) || (on.length && w < l.w * 0.4)) return null;
  const colon = on.length > 0 && /[:：]$/.test([...on].sort((a, b) => a.x - b.x).at(-1)!.text);
  // Заголовок раздела с чертой под ним: жирный или крупный
  if (on.length && !colon && on.every((x) => x.bold || x.size > 13)) return null;
  const under = groupsUnder(l, words);
  if (under.some((g) => g.right > l.x + l.w + 12 || g.left < l.x - 12)) return null;
  // Числа под чертой или слева от неё — ось или сетка графика
  if (under.length > 3 || (under.length && under.every((g) => NUMBER.test(g.text)))) return null;
  const left = words.filter((x) => Math.abs(x.by - l.y) < 6.5 && x.x + x.w <= l.x + 3 && l.x - x.x - x.w < 220).sort((a, b) => b.x - a.x);
  if (left.length && l.x - left[0].x - left[0].w < 14 && left.every((x) => NUMBER.test(x.text)) && !on.length) return null;
  const right = words.some((x) => Math.abs(x.by - l.y) < 6.5 && x.x >= l.x + l.w - 3 && x.x - l.x - l.w < 60);
  const text = { left: Math.min(...words.map((x) => x.x), l.x), right: Math.max(...words.map((x) => x.x + x.w), l.x + l.w) };
  const series = all.some((x) => x !== l && Math.abs(x.x - l.x) < 4 && Math.abs(x.w - l.w) < 8 && Math.abs(x.y - l.y) > 11 && Math.abs(x.y - l.y) < 42 && !words.some((q) => q.by > Math.min(x.y, l.y) + 1 && q.by < Math.max(x.y, l.y) - 1 && q.x > l.x + 3 && q.x < l.x + l.w));
  return left.length || on.length || right || under.length || series || l.w < (text.right - text.left) * 0.5 ? { x: from, w } : null;
}

/* ------------------------------ Имена ------------------------------ */

const clean = (s: string): string => {
  const x = s.replace(/[_.…]{3,}/g, ' ').replace(/^[\s:;,.–—\-/|«»"“”„‚'`’()[\]*•]+|[\s:;,–—\-/|«"“([*]+$/g, '').replace(/\s+/g, ' ').trim();
  const y = x.length > 60 ? x.slice(0, 60).replace(/\s\S*$/, '') : x;
  return y.replace(/^\(?(.*?)\)?$/, '$1').replace(/^\p{Ll}/u, (c) => c.toUpperCase());
};
const said = (list: Word[]) => list.map((w) => w.text).join(' ');

/** Слова слева от поля до предыдущего поля или большого промежутка */
function leftOf(b: Box, words: Word[], blanks: Box[]): Word[] {
  const wall = Math.max(-1, ...blanks.filter((x) => x !== b && Math.abs(x.y + x.h - b.y - b.h) < 7 && x.x + x.w <= b.x + 1).map((x) => x.x + x.w));
  const row = words.filter((w) => w.by > b.y + b.h - 13 && w.by < b.y + b.h + 5 && w.x + w.w <= b.x + 3 && w.x >= wall - 1).sort((a, c) => c.x - a.x);
  const out: Word[] = [];
  let edge = b.x;
  for (const w of row) {
    if (edge - w.x - w.w > (out.length ? w.size * 1.6 : 220)) break;
    // Дальше левой границы предложения не идём
    if (out.length && /[.;!?]$/.test(w.text) && w.text.length > 3) break;
    out.unshift(w);
    edge = w.x;
  }
  return out;
}

/** Хвост строки, которая стоит выше: подпись осталась там, а место для ответа перенеслось */
function tail(b: Box, words: Word[], blanks: Box[], far: number): Word[] {
  const line = b.y + b.h;
  const rows = words.filter((w) => line - w.by > 8 && line - w.by < far + b.h);
  if (!rows.length) return [];
  const by = Math.max(...rows.map((w) => w.by));
  const row = rows.filter((w) => Math.abs(w.by - by) < 2.5);
  const wall = Math.max(-1, ...blanks.filter((x) => x !== b && Math.abs(x.y + x.h - by) < 7).map((x) => x.x + x.w));
  const free = row.filter((w) => w.x >= wall - 1).sort((a, c) => a.x - c.x);
  const cut = free.findLastIndex((w, i) => i < free.length - 1 && /[.;!?]$/.test(w.text) && w.text.length > 3);
  return free.slice(cut + 1);
}

/** Пустая строка сразу под другой, той же ширины и без текста между ними, или следующая группа клеток в ряду */
function follows(a: Row, b: Row, words: Word[]): boolean {
  if (a.comb && b.comb) return Math.abs(a.y - b.y) < 2 && b.x - a.x - a.w < 30;
  return !b.comb && Math.abs(a.x - b.x) < 6 && b.by - a.by > 8 && b.by - a.by < 46 && !words.some((w) => w.by > a.by + 2 && w.by < b.by - 1 && w.x < b.x + b.w && w.x + w.w > b.x);
}

function nameOf(r: Row, words: Word[], blanks: Box[], cells: Cell[]): string {
  if (r.cell) {
    if (r.cell.text.length) return clean(said(r.cell.text));
    const row = mates(r.cell, cells, 'y').filter((x) => x.x < r.cell!.x && x.text.length).sort((a, b) => b.x - a.x)[0];
    const col = mates(r.cell, cells, 'x').filter((x) => x.y < r.cell!.y && x.text.length).sort((a, b) => a.y - b.y)[0];
    const both = [row && clean(said(row.text)), col && clean(said(col.text))].filter(Boolean);
    if (both.length) return both.join(', ').slice(0, 80);
    // Подпись к строке есть, но прочитать её не удалось: чужое название хуже, чем никакого
    if (mates(r.cell, cells, 'y').some((x) => x.x < r.cell!.x && x.used)) return '';
  }
  const under = words.filter((w) => caption(w, r.y + r.h) && w.x + w.w / 2 > r.x - 2 && w.x + w.w / 2 < r.x + r.w + 2).sort((a, b) => a.x - b.x);
  const line = under.filter((w) => Math.abs(w.by - under[0].by) < 2);
  if (line.length) return clean(said(line));
  const before = said(leftOf(r, words, blanks));
  const left = clean(before);
  const after = said(rightOf(r, words, blanks));
  // Слово с двоеточием справа — подпись уже к следующему полю
  const right = /[:：]$/.test(after) ? '' : clean(after);
  // «на ____ календарных дней»: слева только предлог, смысл стоит справа
  if (left && !/[:：]\s*$/.test(before) && left.replace(/[^\p{L}\d]/gu, '').length < 5 && /^\p{Ll}{4}/u.test(after) && right) return right;
  if (left) return left;
  if (r.comb) return '';
  const top = clean(said(tail(r, words, blanks, r.from === 'cell' ? 30 : 26)));
  return top || right;
}

/** Слова сразу за полем, до следующего поля, знака конца предложения или большого промежутка */
function rightOf(b: Box, words: Word[], blanks: Box[]): Word[] {
  const wall = Math.min(1e9, ...blanks.filter((x) => x !== b && Math.abs(x.y + x.h - b.y - b.h) < 7 && x.x > b.x + b.w).map((x) => x.x));
  const row = words.filter((w) => w.by > b.y + b.h - 13 && w.by < b.y + b.h + 5 && w.x >= b.x + b.w - 3 && w.x + w.w <= wall + 1).sort((a, c) => a.x - c.x);
  const out: Word[] = [];
  let edge = b.x + b.w;
  for (const w of row) {
    if (w.x - edge > w.size * 1.6 || out.length === 4) break;
    out.push(w);
    edge = w.x + w.w;
    if (/[.;,:!?]$/.test(w.text)) break;
  }
  return out;
}

/** Подпись у квадратика: обычно справа, до следующего квадратика */
function beside(b: Box, words: Word[], blanks: Box[]): string {
  const wall = Math.min(1e9, ...blanks.filter((x) => x !== b && Math.abs(x.y + x.h / 2 - b.y - b.h / 2) < 7 && x.x > b.x + b.w).map((x) => x.x));
  const row = words.filter((w) => sameRow(b, w) && w.x >= b.x + b.w - 2 && w.x < wall).sort((a, c) => a.x - c.x);
  const out: Word[] = [];
  let edge = b.x + b.w;
  for (const w of row) {
    if (w.x - edge > w.size * (out.length ? 1.8 : 2.4)) break;
    out.push(w);
    edge = w.x + w.w;
  }
  return clean(said(out)) || clean(said(leftOf(b, words, blanks)));
}

/** Кружки в одном ряду или столбце — один вопрос */
function rounds<T extends Box>(list: T[]): Map<T, T[]> {
  const out = new Map<T, T[]>();
  for (const m of list) {
    const near = [...new Set(out.values())].find((g) => g.some((x) => (Math.abs(x.y - m.y) < 4 && Math.abs(x.x - m.x) < 260) || (Math.abs(x.x - m.x) < 4 && Math.abs(x.y - m.y) < 36)));
    if (near) near.push(m);
    out.set(m, near ?? [m]);
  }
  return out;
}

function nameOfGroup(g: Box[], words: Word[]): string {
  const first = [...g].sort(reading)[0];
  const left = clean(said(leftOf(first, words, [])));
  if (left) return left;
  const over = words.filter((w) => first.y - w.by > -2 && first.y - w.by < 26 && w.x < first.x + 240 && w.x + w.w > first.x - 40).sort((a, b) => a.x - b.x);
  return clean(said(over.filter((w) => Math.abs(w.by - Math.max(...over.map((x) => x.by))) < 2)));
}

const INITIALS = '(?:\\p{Lu}\\.\\s?){1,3}';
const SURNAME = "\\p{Lu}[\\p{Ll}’'‑-]+(?:-\\p{Lu}\\p{Ll}+)?";
const SIGNER = new RegExp(`^[/|(]?\\s*(${INITIALS}\\s?${SURNAME}|${SURNAME}\\s${INITIALS})`, 'u');
/** Имя целиком без инициалов узнаём только за косой чертой или в скобках, иначе это может быть что угодно */
const FULL = /^[/|(]\s*(\p{Lu}[\p{Ll}’'-]+(?:[ -]\p{Lu}[\p{Ll}.’'-]*){1,3})/u;

/** «______ / А. С. Петрова» и «______ (__________)»: это черта для подписи, хотя слова «подпись» рядом нет */
function signLine(r: Row, words: Word[], rows: Row[]): { role: 'sign' | 'name'; person?: string } | null {
  if (r.cell || r.comb) return null;
  const line = rows.filter((x) => x !== r && !x.cell && Math.abs(x.by - r.by) < 4).sort((a, b) => a.x - b.x);
  const text = words.filter((w) => Math.abs(w.by - r.by) < 6).sort((a, b) => a.x - b.x);
  const between = (a: number, b: number) => said(text.filter((w) => w.x > a - 3 && w.x + w.w < b + 3));
  const next = line.find((x) => x.x > r.x + r.w - 2);
  const prev = line.findLast((x) => x.x + x.w < r.x + 2);
  const after = (x: Row) => between(x.x + x.w, Math.min(line.find((q) => q.x > x.x + x.w - 2)?.x ?? 1e9, x.x + x.w + 260));
  const pair = (a: Row, b: Row) => a.w > 40 && b.w > 40 && /^[/|(]$/.test(between(a.x + a.w, b.x)) && /^[/|)]/.test(after(b));
  if (next && pair(r, next)) return { role: 'sign' };
  if (prev && pair(prev, r)) return { role: 'name' };
  if (r.w < 40 || (next && next.x - r.x - r.w < 30)) return null;
  const first = text.find((w) => w.x > r.x + r.w - 3);
  if (!first || first.x - r.x - r.w > 60) return null;
  const person = (after(r).match(SIGNER) ?? after(r).match(FULL))?.[1].trim();
  return person ? { role: 'sign', person } : null;
}

/** Отметки «М.П.» и Seal: сюда ставят печать */
export function sealMarks(glyphs: Glyph[]): Box[] {
  const words = pageWords(glyphs.filter((g) => g.angle < 1 || g.angle > 359));
  return words.flatMap((w): Box[] => {
    const near = words.filter((q) => q !== w && Math.abs(q.by - w.by) < 2.5);
    const next = near.find((q) => q.x > w.x && q.x - w.x - w.w < w.size * 0.9);
    const two = next ? `${w.text} ${next.text}` : '';
    const alone = (a: Word, b: Word) => !near.some((q) => q !== a && q !== b && q.x < b.x + b.w + b.size * 1.6 && q.x + q.w > a.x - a.size * 1.6);
    const box = (b: Word) => ({ x: w.x, y: w.by - w.size * 0.75, w: b.x + b.w - w.x, h: w.size });
    if (SEAL_MARKS.test(w.text) || (SEAL_WORDS.test(w.text) && alone(w, w))) return [box(w)];
    return next && (SEAL_MARKS.test(two) || (SEAL_WORDS.test(two) && alone(w, next))) ? [box(next)] : [];
  });
}

/** «___» __________ 20__ г.: число, месяц и год стоят подряд */
function datePart(r: Row, prev: Row | undefined, words: Word[]): string {
  if (r.cell || r.comb) return '';
  const next = words.filter((w) => sameRow(r, w) && w.x >= r.x + r.w - 2).sort((a, b) => a.x - b.x)[0];
  const last = words.filter((w) => sameRow(r, w) && w.x + w.w <= r.x + 2).sort((a, b) => b.x - a.x)[0];
  const row = prev && Math.abs(prev.by - r.by) < 4 && r.x - prev.x - prev.w < 24;
  if (r.w < 46 && last && /[«"“]$/.test(last.text) && next && /^[»"”]/.test(next.text)) return DAY;
  if (row && last && /^(?:[»"”]|.*[»"”])$/.test(last.text) && r.w < 150) return MONTH_NAME;
  if (r.w < 46 && last && /^(?:19|20|201|202|203)$/.test(last.text) && next && /^г|^,|^\.|^$/i.test(next.text)) return YEAR;
  return r.w < 46 && last && /^(?:20|202|203)$/.test(last.text) ? YEAR : '';
}

/** Имена частей даты: на язык программы их переводит тот, кто ставит поля */
export const DAY = 'day';
export const MONTH_NAME = 'month';
export const YEAR = 'year';
/** Черта для подписи без названия и место для имени за ней */
export const SIGN = 'sign';
export const NAME = 'name';
