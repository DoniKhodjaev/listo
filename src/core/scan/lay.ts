import type { Raster } from '../env';
import type { Box, Patch } from '../pdfium';
import { clear, flatOf, paperOf, stainOf, type Hole, type Stain } from './paper';
import { DIM, laid } from './stamp';
import { drawn, outlineOf, reachOf, type Outline, type Pose } from './type';

/**
 * Правка слов прямо на куске снимка: старое слово уходит вместе с краской, соседние переезжают вместе со своими точками,
 * а новое темнит лист так же, как темнило прежнее. Всё, чего правка не коснулась, остаётся точка в точку.
 */

/** Слово и то, что с ним сделать. Если только рамка, слово просто уходит с листа. */
export interface Job extends Hole {
  /** На сколько точек вправо и вниз слово переезжает */
  move?: [number, number];
  /** На изогнутом листе строка на новом месте идёт с другим уклоном: на сколько он больше. move — это сдвиг середины рамки. */
  turn?: number;
  /** Что написано вместо него */
  type?: {
    outline: Outline;
    pose: Pose;
    /** Какую долю света забирает краска в каждом цвете. У светлых букв на тёмном листе число отрицательное. */
    force: number[];
    /** Какая часть зерна бумаги видна сквозь краску */
    grain?: number;
    /** Это черта под словами: она продолжает прежнюю и проходит под хвостами букв, и темнее они от этого не становятся */
    rule?: boolean;
  };
}

/** Точки снимка на листе: сколько их на пункт вширь и ввысь и где стоит угол одной из них */
export interface Lattice {
  sx: number;
  sy: number;
  x: number;
  y: number;
  /** Сколько их в самом снимке. Нет — рисунка под словами нет или он стоит наискось, и решётка своя. */
  cols?: number;
  rows?: number;
}

/** Та же решётка на куске листа: его начало и размеры в точках */
export interface Grid extends Lattice {
  k: number;
  ox: number;
  oy: number;
  w: number;
  h: number;
}

/** Кусок листа, края которого проходят ровно между точками снимка */
export function gridOn(l: Lattice, area: Box): Grid {
  const { sx, sy } = l;
  const [i, j] = [Math.floor((area.x - l.x) * sx + 0.01), Math.floor((area.y - l.y) * sy + 0.01)];
  return { ...l, k: (sx + sy) / 2, ox: l.x * sx + i, oy: l.y * sy + j, w: Math.ceil((area.x + area.w - l.x) * sx - 0.01) - i, h: Math.ceil((area.y + area.h - l.y) * sy - 0.01) - j };
}

const colorOf = (c: string): number[] => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));

/** Рамка слова в точках снимка. Пустая рамка пустой и остаётся: под ней ничего не стирают. */
export function holeOf(p: Box & Pick<Patch, 'ink' | 'lean' | 'under'>, { sx, sy, ox, oy }: Grid): Hole {
  const [x, y] = [Math.floor(p.x * sx - ox), Math.floor(p.y * sy - oy)];
  return { x, y, w: p.w && Math.ceil((p.x + p.w) * sx - ox) - x, h: p.h && Math.ceil((p.y + p.h) * sy - oy) - y, ...(p.ink && { ink: colorOf(p.ink) }), ...(p.lean && { lean: (p.lean * sy) / sx }), ...(p.under && { under: Math.ceil(p.under.up * sy) }) };
}

/** То же слово в точках снимка */
export function jobOf(p: Patch, g: Grid): Job {
  const { k, sx, sy, ox, oy } = g;
  const { to, as } = p;
  return {
    ...holeOf(p, g),
    ...(to && { move: [Math.round(to.dx * sx), to.dy * sy] as [number, number], ...(to.turn && { turn: (to.turn * sy) / sx }) }),
    ...(as && { type: { outline: outlineOf(as), force: as.force, grain: as.grain, rule: !!as.rule, pose: { ...as, x: as.x * sx - ox, y: as.y * sy - oy, size: as.size * k, grow: as.grow * k, sx: as.sx * k, sy: as.sy * k, angle: (as.angle * Math.PI) / 180 } } }),
  };
}

/** Место на листе, которого коснётся правка: и откуда слово уходит, и куда ложится */
export function spanOf(p: Patch): Box {
  const slide = (Math.abs(p.lean ?? 0) * p.w) / 2;
  const own = { x: p.x, y: p.y - slide, w: p.w, h: p.h + slide * 2 };
  const list: Box[] = [own];
  if (p.to) {
    const slope = (Math.abs(p.to.turn ?? 0) * p.w) / 2;
    list.push({ ...own, x: own.x + p.to.dx, y: own.y + p.to.dy - slope, h: own.h + slope * 2 });
  }
  if (p.as) list.push(reachOf(outlineOf(p.as), { ...p.as, angle: (p.as.angle * Math.PI) / 180 }));
  const [x, y] = [Math.min(...list.map((b) => b.x)), Math.min(...list.map((b) => b.y))];
  return { x, y, w: Math.max(...list.map((b) => b.x + b.w)) - x, h: Math.max(...list.map((b) => b.y + b.h)) - y };
}

/** Если на снимке только два цвета, как у факса, вернёт их */
function twoOf({ data }: Raster): number[][] | null {
  const seen = new Map<number, number[]>();
  for (let i = 0; i < data.length; i += 4) {
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    if (seen.has(key)) continue;
    if (seen.size === 2) return null;
    seen.set(key, [data[i], data[i + 1], data[i + 2]]);
  }
  return seen.size === 2 ? [...seen.values()] : null;
}

/** Соседние слова строки закрывает одна полоса, а разные строки — разные: то, что стоит между ними, остаётся самим снимком */
function bands(list: Box[]): Box[] {
  const frame = (a: Box, b: Box): Box => {
    const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
  };
  const area = (b: Box) => b.w * b.h;
  const joined = (out: Box[], close: (a: Box, b: Box) => boolean): Box[] => {
    let all: Box[] = [];
    for (let now of out) {
      for (;;) {
        const near = all.find((b) => close(b, now));
        if (!near) break;
        all = all.filter((b) => b !== near);
        now = frame(near, now);
      }
      all.push(now);
    }
    return all;
  };
  const lines = joined([...list].sort((a, b) => a.y - b.y || a.x - b.x), (a, b) => {
    const low = Math.min(a.h, b.h);
    const common = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    const gap = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
    return common > low * 0.6 && gap < low && area(frame(a, b)) < (area(a) + area(b)) * 1.6;
  });
  return joined(lines, (a, b) => area(frame(a, b)) < (area(a) + area(b)) * 1.1);
}

/**
 * На сколько точек вниз переезжает каждый столбец слова. На изогнутом листе уклон строки на новом месте другой, но само слово не поворачиваем:
 * от поворота буквы размылись бы. Каждая целиком встаёт на свою высоту, а ступенька приходится на просвет между ними.
 */
function dropsOf({ w, h, own }: Stain, depth: (x: number, y: number) => number, dy: number, turn = 0): Int32Array {
  const drops = new Int32Array(w).fill(Math.round(dy));
  if (!turn) return drops;
  /** Самая тёмная точка столбца. На нерезком снимке в просвете между буквами чисто не бывает. */
  const deep = Array.from({ length: w }, (_, x) => {
    let top = 0;
    for (let y = 0; y < h; y++) if (own[y * w + x]) top = Math.max(top, depth(x, y));
    return top;
  });
  const half = [...deep].sort((a, b) => a - b)[Math.floor(w * 0.9)] / 2;
  const open = (x: number) => deep[x] < half;
  const cuts = [0];
  for (let x = 0; x < w; x++) {
    const from = x;
    while (x < w && open(x)) x++;
    if (x > from) cuts.push((from + x) >> 1);
  }
  cuts.push(w);
  for (let i = 1; i < cuts.length; i++) drops.fill(Math.round(dy + turn * ((cuts[i - 1] + cuts[i] - w) / 2)), cuts[i - 1], cuts[i]);
  return drops;
}

/** Чем закрыть слова: цветом бумаги, по одному на рамку, или переделанным снимком. Во втором случае за рамками он прежний до точки. */
export type Relaid = { flat: number[][]; boxes?: undefined } | { flat?: undefined; boxes: Box[] };

/** Переделать кусок снимка. Если слова просто стёрты с ровного листа, снимок остаётся как был, а в ответе только цвета. dots — нужны точки, а не цвета. */
export function relaid(r: Raster, jobs: Job[], k: number, dots = false): Relaid {
  const { width: W, height: H, data } = r;
  const paper = paperOf(r, k, jobs);
  const stains = jobs.map((j) => stainOf(r, paper, j));
  if (!dots && jobs.every((j) => !j.move && !j.type)) {
    const flat = stains.map((s) => flatOf(r, paper, s));
    if (flat.every((c) => c)) return { flat: flat as number[][] };
  }
  const two = twoOf(r);
  const was = data.slice();
  const { shade, bare, cover, ink } = paper;
  const marks: Box[] = [];
  /** Сделать дело и запомнить рамку точек, которых оно коснулось */
  const noted = (work: (touch: (x: number, y: number) => void) => void) => {
    let [x0, y0, x1, y1] = [W, H, 0, 0];
    work((x, y) => { [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + 1), Math.max(y1, y + 1)]; });
    if (x1 > x0) marks.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  };

  clear(r, paper, stains);
  const cleared = new Uint8Array(W * H);
  for (const s of stains) noted((touch) => {
    for (let y = 0, i = 0; y < s.h; y++) for (let x = 0; x < s.w; x++, i++) if (s.part[i]) {
      touch(s.x + x, s.y + y);
      cleared[(s.y + y) * W + s.x + x] = 1;
    }
  });

  for (const [n, { move, turn, ink: color }] of jobs.entries()) if (move) noted((touch) => {
    const s = stains[n];
    const drops = dropsOf(s, (x, y) => {
      const p = (s.y + y) * W + s.x + x;
      return Math.abs(was[p * 4 + 1] - shade[p * 3 + 1]);
    }, move[1], turn);
    for (let y = 0, i = 0; y < s.h; y++) for (let x = 0; x < s.w; x++, i++) {
      const [u, v] = [s.x + x + move[0], s.y + y + drops[x]];
      if (!s.own[i] || u < 0 || v < 0 || u >= W || v >= H) continue;
      const [from, to] = [(s.y + y) * W + s.x + x, v * W + u];
      touch(u, v);
      for (let c = 0; c < 3; c++) {
        const [here, there] = [shade[from * 3 + c], shade[to * 3 + c]];
        let trace: number;
        if (color && cover && (cover[from] >= 0 || there !== bare[to * 3 + c])) {
          // Печать остаётся на месте, едет только буква
          const full = 1 - color[c] / Math.max(1, bare[from * 3 + c]);
          trace = laid(there, bare[to * 3 + c], cover[from] >= 0 ? cover[from] * full : 1 - was[from * 4 + c] / Math.max(1, here), full);
        } else {
          // Краска ложится на тень того места, куда слово приехало
          trace = ((was[from * 4 + c] - here) * Math.max(DIM, there)) / Math.max(DIM, here);
        }
        // Под словом оказалась линейка: краски складываются
        const under = ink[to] && !cleared[to] ? data[to * 4 + c] : there;
        data[to * 4 + c] = data[to * 4 + c] * (1 - s.own[i]) + (under + trace) * s.own[i];
      }
    }
  });

  // Черта ложится после слов: их хвосты уже на месте
  for (const { type } of [false, true].flatMap((rule) => jobs.filter((j) => !!j.type?.rule === rule))) if (type) noted((touch) => {
    const { outline, pose, force, grain = 1, rule } = type;
    const b = reachOf(outline, pose);
    const [x, y] = [Math.max(0, Math.floor(b.x)), Math.max(0, Math.floor(b.y))];
    const [w, h] = [Math.min(W, Math.ceil(b.x + b.w)) - x, Math.min(H, Math.ceil(b.y + b.h)) - y];
    if (w <= 0 || h <= 0) return;
    const own = drawn(outline, { ...pose, x: pose.x - x, y: pose.y - y }, w, h);
    for (let v = 0, i = 0; v < h; v++) for (let u = 0; u < w; u++, i++) {
      if (own[i] < 0.004) continue;
      const p = (y + v) * W + x + u;
      touch(x + u, y + v);
      // Линейка или чужая буква под словом — не зерно, её краска не прячет
      const hides = ink[p] && !cleared[p] ? 0 : own[i] * (1 - grain);
      for (let c = 0; c < 3; c++) {
        const [at, under] = [data[p * 4 + c], shade[p * 3 + c]];
        const fresh = laid(under, bare[p * 3 + c], force[c] * own[i], force[c]);
        data[p * 4 + c] = !rule || Math.abs(at - under) < Math.abs(fresh) / 2 ? at - (at - under) * hides + fresh : under + (Math.abs(at - under) > Math.abs(fresh) ? at - under : fresh);
      }
    }
  });

  if (two) for (const b of marks) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
    const p = (y * W + x) * 4;
    const [a, b] = two.map((t) => Math.abs(t[0] - data[p]) + Math.abs(t[1] - data[p + 1]) + Math.abs(t[2] - data[p + 2]));
    data.set(a <= b ? two[0] : two[1], p);
  }
  return { boxes: bands(marks) };
}
