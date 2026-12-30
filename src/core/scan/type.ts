import { outlines, ruler, type Face } from '../doc';
import type { Box } from '../pdfium';

/**
 * Буквы точками снимка. Новое слово должно выглядеть как его соседи: тот же шрифт, наклон, толщина штриха и такие же
 * мягкие края. Эти числа берём у слова, которое стояло здесь раньше: его текст известен, поэтому рисуем его сами
 * и подбираем числа, пока рисунок не совпадёт со снимком.
 */

/** Контур слова: ломаные в долях кегля, начало на базовой линии, ось y смотрит вниз */
export interface Outline {
  loops: Float64Array[];
  /** Знак площади внешних контуров: по нему видно, с какой стороны от линии краска */
  side: number;
  width: number;
}

/** Как слово стоит на снимке. Все длины в точках снимка. */
export interface Pose {
  /** Начало базовой линии */
  x: number;
  y: number;
  size: number;
  /** Во сколько раз буквы шире, чем в шрифте */
  stretch: number;
  /** На сколько штрих толще с каждой стороны */
  grow: number;
  /** На сколько буквы завалены вправо на каждую точку вверх: так бывает, если лист сняли чуть сбоку */
  lean: number;
  /** Мягкость краёв вширь и ввысь */
  sx: number;
  sy: number;
  /** Во сколько раз края потом сделали круче: копир и сканер добавляют снимку контраст. 1 — как есть. */
  crisp: number;
  /** Наклон строки по часовой стрелке, в радианах */
  angle: number;
}

export interface Likeness {
  pose: Pose;
  /** Похожесть от 0 до 1 */
  match: number;
  /** Насколько краска закрывает бумагу: 1 — совсем чёрная */
  force: number;
}

/** Слово, набранное в виде снимка. Длины в пунктах, угол в градусах, место — начало базовой линии. */
export interface Typed extends Pose {
  text: string;
  font: string;
  bold?: boolean;
  italic?: boolean;
  /** Пары вроде «РА» и «То» сдвинуты друг к другу */
  kern?: boolean;
  /** Какую долю света забирает краска в каждом цвете */
  force: number[];
  /** Какая часть зерна бумаги видна сквозь краску. Не сказано — всё. */
  grain?: number;
  /** Не слово, а кусок черты под словами: его длина и толщина. Место — его начало, посередине толщины. */
  rule?: [length: number, thickness: number];
}

const cases = new Map<string, Face>();
const caseOf = (t: Typed) => `${t.font}|${+!!t.bold}${+!!t.italic}`;

/** Загрузить шрифты этих слов: рисует движок, и ждать посреди страницы ему нельзя */
export async function ready(words: (Typed | undefined)[]): Promise<void> {
  for (const t of words) if (t && !t.rule) {
    const book = await ruler();
    const face = cases.get(caseOf(t)) ?? (await book.face(t.font, t));
    cases.set(caseOf(t), await book.cover(face, t.text));
  }
}

/** Прямоугольник в долях кегля. Середина его левого края стоит в начале. */
const slab = (length: number, thickness: number): Outline => ({ loops: [Float64Array.of(0, -thickness / 2, length, -thickness / 2, length, thickness / 2, 0, thickness / 2)], side: 1, width: length });

/** Контур черты или слова, шрифт которого уже загружен */
export const outlineOf = (t: Typed): Outline => (t.rule ? slab(...t.rule) : traced(cases.get(caseOf(t))!, t.text, t.kern));

/** Какой толщины черта, если краски в каждом её столбце столько: мягкие края и контраст снимка меняют её вид, как и вид букв */
export function thickOf(ink: number, { sy, crisp }: Pick<Pose, 'sy' | 'crisp'>): number {
  const most = ink * 3 + 3;
  const h = Math.ceil(most + sy * 8 + 4);
  const pose: Pose = { x: 0, y: h / 2, size: 1, stretch: 1, grow: 0, lean: 0, sx: 0, sy, crisp, angle: 0 };
  let [from, to] = [0, most];
  for (let n = 0; n < 20; n++) {
    const mid = (from + to) / 2;
    if (drawn(slab(1, mid), pose, 1, h).reduce((s, v) => s + v, 0) < ink) from = mid;
    else to = mid;
  }
  return (from + to) / 2;
}

/** Кривую меняем на ломаную так, чтобы отличие не было видно и на 600 точках на дюйм */
const FLAT = 0.0012;

/** Контуры букв, поставленных друг за другом. kern — пары вроде «РА» и «То» сдвинуты. */
export function traced(face: Face, text: string, kern?: boolean): Outline {
  const loops: Float64Array[] = [];
  let [width, area] = [0, 0];
  for (const { em, advance, commands } of outlines(face, text, kern)) {
    let loop: number[] = [];
    const at = (x: number, y: number): [number, number] => [width + x / em, -y / em];
    const close = () => {
      if (loop.length > 4) {
        loops.push(Float64Array.from(loop));
        for (let i = 0, n = loop.length; i < n; i += 2) area += loop[i] * loop[(i + 3) % n] - loop[(i + 2) % n] * loop[i + 1];
      }
      loop = [];
    };
    for (const { command, args: a } of commands) {
      if (command === 'moveTo') close();
      if (command === 'closePath') close();
      else if (command === 'moveTo' || command === 'lineTo') loop.push(...at(a[0], a[1]));
      else {
        const p = [loop.slice(-2) as [number, number], ...Array.from({ length: a.length / 2 }, (_, i) => at(a[i * 2], a[i * 2 + 1]))];
        // Чем сильнее изгиб, тем больше отрезков
        const bend = Math.max(...p.slice(2).map((_, i) => Math.hypot(p[i][0] - 2 * p[i + 1][0] + p[i + 2][0], p[i][1] - 2 * p[i + 1][1] + p[i + 2][1])));
        const steps = Math.max(1, Math.ceil(Math.sqrt((bend * (p.length === 4 ? 0.75 : 0.25)) / FLAT)));
        for (let s = 1; s <= steps; s++) loop.push(...curve(p, s / steps));
      }
    }
    close();
    width += advance / em;
  }
  return { loops, side: Math.sign(area) || 1, width };
}

/** Точка кривой Безье */
function curve(p: [number, number][], t: number): [number, number] {
  let list = p;
  while (list.length > 1) list = list.slice(1).map((b, i): [number, number] => [list[i][0] + (b[0] - list[i][0]) * t, list[i][1] + (b[1] - list[i][1]) * t]);
  return list[0];
}

/** Место, которое слово займёт на снимке вместе с мягкими краями */
export function reachOf({ loops }: Outline, p: Pose): Box {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const [cos, sin] = [Math.cos(p.angle), Math.sin(p.angle)];
  for (const loop of loops) for (let i = 0; i < loop.length; i += 2) {
    const v = loop[i + 1] * p.size;
    const u = loop[i] * p.size * p.stretch - v * p.lean;
    const [x, y] = [p.x + u * cos - v * sin, p.y + u * sin + v * cos];
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  if (x1 < x0) return { x: p.x, y: p.y, w: 0, h: 0 };
  const [mx, my] = [p.sx, p.sy].map((s) => Math.max(0, p.grow) * 2.5 + s * 3 + 1);
  return { x: x0 - mx, y: y0 - my, w: x1 - x0 + mx * 2, h: y1 - y0 + my * 2 };
}

/** Нарисовать слово: в каждой точке доля краски от 0 до 1 */
export function drawn({ loops, side }: Outline, p: Pose, w: number, h: number): Float32Array<ArrayBuffer> {
  const row = w + 2;
  const acc = new Float32Array(row * h);
  const [cos, sin] = [Math.cos(p.angle), Math.sin(p.angle)];
  for (const loop of loops) {
    const n = loop.length / 2;
    let [xs, ys] = [new Float64Array(n), new Float64Array(n)];
    for (let i = 0; i < n; i++) {
      const v = loop[i * 2 + 1] * p.size;
      const u = loop[i * 2] * p.size * p.stretch - v * p.lean;
      xs[i] = p.x + u * cos - v * sin;
      ys[i] = p.y + u * sin + v * cos;
    }
    if (p.grow) [xs, ys] = widened(xs, ys, p.grow * side);
    for (let i = 0; i < n; i++) line(acc, row, h, xs[i], ys[i], xs[(i + 1) % n], ys[(i + 1) % n]);
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let i = y * row, o = y * w, end = o + w; o < end; i++, o++) {
      sum -= acc[i] * side;
      out[o] = sum > 0.0001 ? (sum < 1 ? sum : 1) : 0;
    }
  }
  const soft = blurred(out, w, h, p.sx, p.sy);
  const { crisp } = p;
  if (crisp > 1) for (let i = 0; i < soft.length; i++) {
    const v = (soft[i] - 0.5) * crisp + 0.5;
    soft[i] = v > 0 ? (v < 1 ? v : 1) : 0;
  }
  return soft;
}

/** Сдвинуть каждую вершину наружу: штрих становится толще, а просветы уже */
function widened(xs: Float64Array, ys: Float64Array, by: number): [Float64Array<ArrayBuffer>, Float64Array<ArrayBuffer>] {
  const n = xs.length;
  const [ox, oy] = [new Float64Array(n), new Float64Array(n)];
  /** Куда смотрит наружная сторона отрезка, который выходит из каждой вершины. У повторяющихся точек он нулевой, и направление берём у следующего. */
  const [nx, ny] = [new Float64Array(n), new Float64Array(n)];
  for (let i = n * 2 - 1; i >= 0; i--) {
    const [a, b] = [i % n, (i + 1) % n];
    const dx = xs[b] - xs[a];
    const dy = ys[b] - ys[a];
    const len = Math.sqrt(dx * dx + dy * dy);
    nx[a] = len > 1e-6 ? dy / len : nx[b];
    ny[a] = len > 1e-6 ? -dx / len : ny[b];
  }
  // Отрезок, который в вершину приходит: последний настоящий перед ней
  let [px, py] = [0, 0];
  for (let i = 0; i < n * 2; i++) {
    const [a, b] = [i % n, (i + 1) % n];
    if (i >= n) {
      // На остром углу вершина ушла бы слишком далеко
      const k = by / Math.max(0.4, 1 + px * nx[a] + py * ny[a]);
      ox[a] = xs[a] + (px + nx[a]) * k;
      oy[a] = ys[a] + (py + ny[a]) * k;
    }
    if (Math.abs(xs[b] - xs[a]) + Math.abs(ys[b] - ys[a]) > 1e-6) [px, py] = [nx[a], ny[a]];
  }
  return [ox, oy];
}

/** Прибавить к строкам долю, которую закрывает фигура справа от отрезка. Потом строки складываются слева направо. */
function line(acc: Float32Array, row: number, h: number, xa: number, ya: number, xb: number, yb: number): void {
  if (ya === yb) return;
  const down = ya < yb;
  const [x0, y0, x1, y1] = down ? [xa, ya, xb, yb] : [xb, yb, xa, ya];
  const slope = (x1 - x0) / (y1 - y0);
  const right = row - 1.001;
  let x = x0 + Math.max(0, -y0) * slope;
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y1)); y++) {
    const part = Math.min(y + 1, y1) - Math.max(y, y0);
    const next = x + slope * part;
    const d = down ? part : -part;
    const [l, r] = [Math.min(right, Math.max(0, Math.min(x, next))), Math.min(right, Math.max(0, Math.max(x, next)))];
    x = next;
    const [a, b] = [Math.floor(l), Math.ceil(r)];
    const at = y * row + a;
    if (b <= a + 1) {
      const mid = (l + r) / 2 - a;
      acc[at] += d * (1 - mid);
      acc[at + 1] += d * mid;
      continue;
    }
    const s = 1 / (r - l);
    const first = 0.5 * s * (a + 1 - l) ** 2;
    const last = 0.5 * s * (r - b + 1) ** 2;
    acc[at] += d * first;
    if (b === a + 2) acc[at + 1] += d * (1 - first - last);
    else {
      const second = s * (a + 1.5 - l);
      acc[at + 1] += d * (second - first);
      for (let i = 2; i < b - a - 1; i++) acc[at + i] += d * s;
      acc[at + b - a - 1] += d * (1 - second - (b - a - 3) * s - last);
    }
    acc[at + b - a] += d * last;
  }
}

/** Размыть рисунок: по ширине и по высоте отдельно, у факса они разные */
export function blurred(a: Float32Array<ArrayBuffer>, w: number, h: number, sx: number, sy: number): Float32Array<ArrayBuffer> {
  const across = smooth(a, w, h, 1, w, sx);
  return smooth(across, h, w, w, 1, sy);
}

/** Размыть вдоль линий длиной n: точки линии идут через step, а линии через gap */
function smooth(a: Float32Array<ArrayBuffer>, n: number, lines: number, step: number, gap: number, s: number): Float32Array<ArrayBuffer> {
  if (s < 0.15) return a;
  const reach = Math.ceil(s * 3);
  const g = Float32Array.from({ length: reach + 1 }, (_, i) => Math.exp((-i * i) / (2 * s * s)));
  const total = g.reduce((m, v, i) => m + v * (i ? 2 : 1), 0);
  for (let i = 0; i <= reach; i++) g[i] /= total;
  const out = new Float32Array(a.length);
  for (let l = 0; l < lines; l++) for (let i = 0; i < n; i++) {
    const at = l * gap + i * step;
    const v = a[at];
    if (!v) continue;
    out[at] += v * g[0];
    for (let d = 1; d <= reach; d++) {
      const part = v * g[d];
      if (i >= d) out[at - d * step] += part;
      if (i + d < n) out[at + d * step] += part;
    }
  }
  return out;
}

type Key = Exclude<keyof Pose, 'angle'>;
/** Шаг подбора: насколько размыть оба рисунка и какие числа менять */
type Step = [haze: number, keys: Key[]];

const ALL: Step = [0, ['x', 'y', 'size', 'stretch', 'grow', 'lean', 'sx', 'sy', 'crisp']];
/** С чего начать: о слове ничего не известно, вид почти верный или верно всё, кроме места */
export const STEPS: Record<'anew' | 'finer' | 'place', Step[]> = {
  anew: [[0.16, ['x', 'y', 'size']], [0.07, ['x', 'y', 'size', 'stretch']], ALL],
  finer: [ALL],
  place: [[0.1, ['x', 'y']], [0, ['x', 'y']]],
};

export interface Search {
  steps?: Step[];
  /** Во сколько раз крепче обычного держаться начальных чисел: короткое слово само мало о чём говорит */
  hold?: number;
  /** Темнее этого краска не бывает */
  most?: number;
}

/** Размер, в точках, которого хватает, чтобы узнать форму букв. У крупных слов лишние точки только тянут время. */
const PLENTY = 45;
/** Что на уменьшенном снимке видно хуже: край буквы там уже одной точки */
const EDGES: Key[] = ['x', 'y', 'grow', 'sx', 'sy', 'crisp'];

/** То же слово на снимке, у которого точек в n раз меньше */
const resized = (p: Pose, n: number): Pose => ({ ...p, x: p.x * n, y: p.y * n, size: p.size * n, grow: p.grow * n, sx: p.sx * n, sy: p.sy * n });
function shrunk(a: Float32Array, w: number, h: number, n: number): Float32Array<ArrayBuffer> {
  const across = Math.ceil(w / n);
  const out = new Float32Array(across * Math.ceil(h / n));
  for (let y = 0, i = 0; y < h; y++) for (let x = 0, row = ((y / n) | 0) * across; x < w; x++, i++) out[row + ((x / n) | 0)] += a[i];
  for (let i = 0; i < out.length; i++) out[i] /= n * n;
  return out;
}

/**
 * Подобрать место, размер, толщину и мягкость, при которых слово больше всего похоже на снимок. target — доля краски в
 * каждой точке. Сначала сравниваем размытые рисунки, чтобы буквы не зацепились за соседние, потом настоящие. Крупное слово
 * ищем на уменьшенном снимке, а на настоящем уточняем только края.
 */
export function alike(target: Float32Array<ArrayBuffer>, w: number, h: number, outline: Outline, start: Pose, search: Search = {}): Likeness {
  const { steps = STEPS.anew, hold = 1, most = Infinity } = search;
  const less = Math.floor(start.size / PLENTY);
  let pose = { ...start };
  let force = 1;
  if (less > 1 && steps.length) {
    pose = resized(alike(shrunk(target, w, h, less), Math.ceil(w / less), Math.ceil(h / less), outline, resized(start, 1 / less), search).pose, less);
    const last = steps[steps.length - 1][1];
    ({ pose, force } = nearest(target, w, h, outline, pose, EDGES.filter((k) => last.includes(k)), 0, hold, most, 6));
  } else for (const [haze, keys] of steps) {
    const extra = haze * start.size;
    const goal = extra ? blurred(target, w, h, extra, extra) : target;
    ({ pose, force } = nearest(goal, w, h, outline, pose, keys, extra, hold, most));
  }
  const own = drawn(outline, pose, w, h);
  return { pose, force, match: Math.max(0, dot(target, own) / (Math.sqrt(dot(target, target) * dot(own, own)) || 1)) };
}

const dot = (a: Float32Array, b: Float32Array): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/** Шаг, на котором видно, куда меняется рисунок, и то, насколько число обычно отходит от начального */
const REACH: Record<Key, { step: (size: number) => number; loose: (size: number) => number }> = {
  x: { step: () => 0.25, loose: (s) => s * 0.2 },
  y: { step: () => 0.25, loose: (s) => s * 0.2 },
  size: { step: (s) => s * 0.008, loose: (s) => s * 0.08 },
  stretch: { step: () => 0.008, loose: () => 0.05 },
  grow: { step: () => 0.1, loose: (s) => 0.1 + s * 0.012 },
  lean: { step: () => 0.01, loose: () => 0.04 },
  sx: { step: () => 0.12, loose: (s) => 0.3 + s * 0.02 },
  sy: { step: () => 0.12, loose: (s) => 0.3 + s * 0.02 },
  crisp: { step: () => 0.1, loose: () => 0.6 },
};

/** Метод наименьших квадратов с осторожным шагом (Левенберг — Марквардт) */
function nearest(goal: Float32Array, w: number, h: number, outline: Outline, from: Pose, keys: Key[], extra: number, hold: number, most: number, rounds = 14): { pose: Pose; force: number } {
  const draw = (p: Pose) => drawn(outline, extra ? { ...p, sx: Math.hypot(p.sx, extra), sy: Math.hypot(p.sy, extra), crisp: 1 } : p, w, h);
  const energy = dot(goal, goal) || 1;
  /** Числа, которых снимок почти не показывает, держим у начальных значений. Место держать незачем: его видно всегда. */
  const firm = energy * 0.0004;
  const grip = (k: Key) => (k === 'x' || k === 'y' ? firm : firm * hold) / REACH[k].loose(from.size) ** 2;
  const tie = (p: Pose) => keys.reduce((s, k) => s + (p[k] - from[k]) ** 2 * grip(k), 0);
  const weigh = (p: Pose, m = draw(p)) => {
    const [both, own] = [dot(goal, m), dot(m, m) || 1];
    const force = Math.min(most, both / own);
    return { p, m, force, off: energy - 2 * force * both + force * force * own + tie(p) };
  };
  let best = weigh(from);
  let damp = 0.01;
  for (let round = 0; round < rounds; round++) {
    const { p, m, force } = best;
    const cols = keys.map((k) => {
      const step = REACH[k].step(from.size);
      const other = draw({ ...p, [k]: p[k] + step });
      for (let i = 0; i < other.length; i++) other[i] = ((other[i] - m[i]) * force) / step;
      return other;
    });
    // Краска уже темнее не станет: подбираем остальное
    if (force < most) cols.push(m);
    const rest = new Float32Array(goal.length);
    for (let i = 0; i < rest.length; i++) rest[i] = goal[i] - force * m[i];
    const n = cols.length;
    const square = cols.map(() => new Array<number>(n));
    for (let a = 0; a < n; a++) for (let b = a; b < n; b++) square[a][b] = square[b][a] = dot(cols[a], cols[b]);
    const pull = cols.map((a) => dot(a, rest));
    keys.forEach((k, i) => {
      square[i][i] += grip(k);
      pull[i] -= grip(k) * (p[k] - from[k]);
    });
    let moved = 0;
    for (let tries = 0; tries < 5; tries++) {
      const d = solved(square.map((r, i) => r.map((v, j) => (i === j ? v * (1 + damp) + 1e-9 : v))), pull, n);
      const next = { ...p };
      keys.forEach((k, i) => (next[k] = kept(k, p[k] + d[i], from.size)));
      const got = weigh(next);
      if (got.off < best.off) {
        moved = best.off - got.off;
        best = got;
        damp = Math.max(1e-4, damp / 4);
        break;
      }
      damp *= 6;
    }
    if (moved < energy * 1e-5) break;
  }
  return { pose: best.p, force: best.force };
}

/** Число остаётся в пределах, которые бывают у букв */
function kept(k: Key, v: number, size: number): number {
  if (k === 'sx' || k === 'sy') return Math.min(size * 0.2, Math.max(0, v));
  if (k === 'grow') return Math.min(size * 0.05, Math.max(-size * 0.04, v));
  if (k === 'stretch') return Math.min(1.35, Math.max(0.72, v));
  if (k === 'lean') return Math.min(0.16, Math.max(-0.16, v));
  if (k === 'size') return Math.max(3, v);
  if (k === 'crisp') return Math.min(6, Math.max(1, v));
  return v;
}

/** Решить систему уравнений методом Гаусса */
function solved(a: number[][], b: number[], n: number): number[] {
  const m = a.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let top = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[top][c])) top = r;
    [m[c], m[top]] = [m[top], m[c]];
    if (Math.abs(m[c][c]) < 1e-12) continue;
    for (let r = 0; r < n; r++) if (r !== c) {
      const f = m[r][c] / m[c][c];
      if (f) for (let k = c; k <= n; k++) m[r][k] -= m[c][k] * f;
    }
  }
  return m.map((r, i) => (Math.abs(r[i]) < 1e-12 ? 0 : r[n] / r[i]));
}
