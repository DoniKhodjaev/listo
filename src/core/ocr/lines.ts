/**
 * Строки на снимке. Модель поиска рисует карту «здесь текст», а здесь пятна этой карты становятся строками:
 * где каждая лежит, куда наклонена, как изогнута и какой она высоты. Координаты — точки снимка, y вниз.
 */

export interface TextMap {
  data: ArrayLike<number>;
  width: number;
  height: number;
  /** Сколько точек снимка в одной точке карты */
  kx: number;
  ky: number;
}

export interface TextLine {
  /** Куда идёт строка: вектор длины 1 */
  ux: number;
  uy: number;
  /** Где она начинается и кончается вдоль этого направления */
  from: number;
  to: number;
  /** Насколько середина строки отходит в сторону: многочлен, переменная растёт от −1 в начале строки до 1 в конце */
  bend: number[];
  /** Высота вместе с выносными и небольшим запасом */
  tall: number;
}

type Point = [number, number];
/** Прямоугольник вдоль направления (ux, uy) */
interface Frame { ux: number; uy: number; u0: number; u1: number; v0: number; v1: number }
interface Spot { cells: number[]; edge: Point[]; frame: Frame; trust: number; peak: number }

/** Пороги моделей PP-OCR: с какой вероятности точка принадлежит строке, какой уверенности достаточно пятну и насколько оно уже самой строки */
const POINT = 0.2;
const TRUST = 0.4;
const SPREAD = 1.4;

export function middle(l: TextLine, u: number): number {
  const t = Math.max(-1.05, Math.min(1.05, (2 * u - l.from - l.to) / (l.to - l.from)));
  return l.bend.reduceRight((s, c) => s * t + c, 0);
}

/** Точка снимка: на u вдоль строки и на v в сторону от её середины */
export function spot(l: TextLine, u: number, v = 0): Point {
  const q = middle(l, u) + v;
  return [u * l.ux - q * l.uy, u * l.uy + q * l.ux];
}

/** Та же строка, если читать её с другого конца */
export const turned = (l: TextLine): TextLine => ({ ...l, ux: -l.ux, uy: -l.uy, from: -l.to, to: -l.from, bend: l.bend.map((c, i) => (i % 2 ? c : -c)) });

export function linesOf(map: TextMap): TextLine[] {
  const spots = spotsOf(map, POINT).filter((s) => s.trust >= TRUST);
  const long = spots.filter(({ frame: f }) => f.u1 - f.u0 > (f.v1 - f.v0) * 4);
  const usual = median(long.map(({ frame: f }) => f.v1 - f.v0)) || Infinity;
  const main = mainWay(long);
  // Короткий кусок своего направления не знает: цифра «1» в ячейке выше своей ширины. Спрашиваем у ближайшей длинной строки
  const lines = spots.map((s) => (s.frame.u1 - s.frame.u0 < usual * 2.2 ? piece(s, wayNear(s.frame, long, main, usual)) : curved(s, map)));
  return [...lines, ...faintOf(map, lines)];
}

/** Одинокую «1» в клетке таблицы модель видит слабо. Такому пятну верим, только если оно стоит точно в ряду найденной строки и ростом с её буквы */
function faintOf(map: TextMap, lines: TextLine[]): TextLine[] {
  return spotsOf(map, POINT / 2).flatMap((s) => {
    if (s.peak < 0.25 || s.peak > 0.9) return [];
    let [row, far]: [TextLine | null, number] = [null, Infinity];
    for (const l of lines) {
      const f = frameAlong(s.edge, l.ux, l.uy);
      const u = (f.u0 + f.u1) / 2;
      const [off, away, tall, wide] = [Math.abs((f.v0 + f.v1) / 2 - middle(l, u)) / l.tall, Math.max(l.from - u, u - l.to) / l.tall, (f.v1 - f.v0) / l.tall, (f.u1 - f.u0) / l.tall];
      // Это клочок самой строки: хвост буквы или знак над ней
      if (off < 0.9 && away < 0.4) return [];
      if (off < 0.2 && tall > 0.2 && tall < 1 && wide < 0.8 && away < far) [row, far] = [l, away];
    }
    if (!row) return [];
    const f = frameAlong(s.edge, row.ux, row.uy);
    const grow = row.tall * 0.25;
    return [{ ux: row.ux, uy: row.uy, from: f.u0 - grow, to: f.u1 + grow, bend: [middle(row, (f.u0 + f.u1) / 2)], tall: row.tall }];
  });
}

/** Связные пятна карты */
function spotsOf({ data, width: w, height: h, kx, ky }: TextMap, point: number): Spot[] {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const out: Spot[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || data[start] <= point) continue;
    let top = 0;
    let sum = 0;
    let peak = 0;
    const cells: number[] = [];
    const go = (i: number) => {
      if (seen[i] || data[i] <= point) return;
      seen[i] = 1;
      stack[top++] = i;
    };
    go(start);
    while (top) {
      const i = stack[--top];
      const x = i % w;
      cells.push(i);
      sum += data[i];
      peak = Math.max(peak, data[i]);
      if (x > 0) go(i - 1);
      if (x < w - 1) go(i + 1);
      if (i >= w) go(i - w);
      if (i < w * (h - 1)) go(i + w);
    }
    if (cells.length < 6) continue;
    const ends = new Map<number, [number, number]>();
    for (const i of cells) {
      const x = i % w;
      const y = (i - x) / w;
      const e = ends.get(y);
      if (!e) ends.set(y, [x, x]);
      else if (x < e[0]) e[0] = x;
      else if (x > e[1]) e[1] = x;
    }
    const edge = [...ends].flatMap(([y, [a, b]]): Point[] => [[a * kx, y * ky], [(b + 1) * kx, y * ky], [a * kx, (y + 1) * ky], [(b + 1) * kx, (y + 1) * ky]]);
    out.push({ cells, edge, frame: tightest(edge), trust: sum / cells.length, peak });
  }
  return out;
}

function frameAlong(points: Point[], ux: number, uy: number): Frame {
  const f = { ux, uy, u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity };
  for (const [x, y] of points) {
    const u = x * ux + y * uy;
    const v = y * ux - x * uy;
    f.u0 = Math.min(f.u0, u);
    f.u1 = Math.max(f.u1, u);
    f.v0 = Math.min(f.v0, v);
    f.v1 = Math.max(f.v1, v);
  }
  return f;
}

/** Самый тесный прямоугольник вокруг пятна, вытянутый слева направо или сверху вниз: одна его сторона всегда лежит на стороне выпуклой оболочки */
function tightest(points: Point[]): Frame {
  const hull = hullOf(points);
  let best: Frame | null = null;
  const area = (f: Frame) => (f.u1 - f.u0) * (f.v1 - f.v0);
  hull.forEach(([x, y], i) => {
    const [nx, ny] = hull[(i + 1) % hull.length];
    const d = Math.hypot(nx - x, ny - y);
    if (!d) return;
    const f = frameAlong(hull, (nx - x) / d, (ny - y) / d);
    if (!best || area(f) < area(best)) best = f;
  });
  let { ux, uy, u0, u1, v0, v1 } = best ?? frameAlong(points, 1, 0);
  if (u1 - u0 < v1 - v0) [ux, uy, u0, u1, v0, v1] = [-uy, ux, v0, v1, -u1, -u0];
  if (Math.abs(ux) >= Math.abs(uy) ? ux < 0 : uy < 0) [ux, uy, u0, u1, v0, v1] = [-ux, -uy, -u1, -u0, -v1, -v0];
  return { ux, uy, u0, u1, v0, v1 };
}

function hullOf(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Point[]) => {
    const h: Point[] = [];
    for (const p of list) {
      while (h.length > 1) {
        const [[ax, ay], [bx, by]] = [h[h.length - 2], h[h.length - 1]];
        if ((bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax) > 0) break;
        h.pop();
      }
      h.push(p);
    }
    return h.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

const median = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;
type Way = Pick<Frame, 'ux' | 'uy'>;

/** Куда идёт большая часть текста: направление, до которого и после которого длины строк поровну */
function mainWay(long: Spot[]): Way {
  const sorted = long.map((s) => s.frame).sort((a, b) => Math.atan2(a.uy, a.ux) - Math.atan2(b.uy, b.ux));
  let left = sorted.reduce((s, f) => s + f.u1 - f.u0, 0) / 2;
  return sorted.find((f) => (left -= f.u1 - f.u0) <= 0) ?? { ux: 1, uy: 0 };
}

function wayNear(f: Frame, long: Spot[], main: Way, usual: number): Way {
  const [u, v] = [(f.u0 + f.u1) / 2, (f.v0 + f.v1) / 2];
  const [x, y] = [u * f.ux - v * f.uy, u * f.uy + v * f.ux];
  let best: Way = main;
  let near = usual * 4;
  for (const { frame: o } of long) {
    const d = Math.abs((o.v0 + o.v1) / 2 - (y * o.ux - x * o.uy));
    if (d < near && Math.abs(o.ux * main.uy - o.uy * main.ux) < 0.2) [near, best] = [d, o];
  }
  return best;
}

/** Модель рисует только середину строки. Насколько расширить пятно, чтобы буквы попали в строку целиком */
const spread = (size: number, tall: number) => (size * tall * SPREAD) / (2 * (size + tall));

function piece(s: Spot, way: Way): TextLine {
  const f = frameAlong(s.edge, way.ux, way.uy);
  const grow = spread(f.u1 - f.u0, f.v1 - f.v0);
  return { ux: f.ux, uy: f.uy, from: f.u0 - grow, to: f.u1 + grow, bend: [(f.v0 + f.v1) / 2], tall: f.v1 - f.v0 + grow * 2 };
}

function curved({ cells, frame: f }: Spot, { width: w, kx, ky }: TextMap): TextLine {
  const size = f.u1 - f.u0;
  const n = Math.max(1, Math.round(size / Math.max(kx, ky) / 2));
  const lo = new Float64Array(n).fill(Infinity);
  const hi = new Float64Array(n).fill(-Infinity);
  for (const i of cells) {
    const cx = i % w;
    const x = (cx + 0.5) * kx;
    const y = ((i - cx) / w + 0.5) * ky;
    const b = Math.min(n - 1, Math.max(0, Math.floor(((x * f.ux + y * f.uy - f.u0) / size) * n)));
    const v = y * f.ux - x * f.uy;
    lo[b] = Math.min(lo[b], v);
    hi[b] = Math.max(hi[b], v);
  }
  const known = [...lo.keys()].filter((b) => hi[b] > lo[b]);
  const tall = median(known.map((b) => hi[b] - lo[b] + ky)) || f.v1 - f.v0;
  const grow = spread(size, tall);
  const [from, to] = [f.u0 - grow, f.u1 + grow];
  // Переменную считаем уже по расширенной строке
  const points = known.map((b): Point => [(((b + 0.5) / n) * size + f.u0 - from) / (to - from) * 2 - 1, (lo[b] + hi[b]) / 2]);
  const bend = fit(points, size > tall * 12 ? 3 : size > tall * 5 ? 2 : size > tall * 2 ? 1 : 0, tall * 0.35);
  return { ux: f.ux, uy: f.uy, from, to, bend: bend ?? [(f.v0 + f.v1) / 2], tall: tall + grow * 2 };
}

/** Многочлен через точки. То, что от него далеко, скажем хвост «у» или слипшаяся клякса, в счёт не идёт */
function fit(points: Point[], degree: number, far: number): number[] | null {
  if (!points.length) return null;
  let best = [points.reduce((s, p) => s + p[1], 0) / points.length];
  let kept = points;
  for (let round = 0; round < 3; round++) {
    const c = leastSquares(kept, Math.min(degree, kept.length - 1) + 1);
    if (!c) break;
    best = c;
    kept = points.filter(([t, v]) => Math.abs(c.reduceRight((s, x) => s * t + x, 0) - v) < far);
    if (kept.length < degree + 2) break;
  }
  return best;
}

function leastSquares(points: Point[], n: number): number[] | null {
  const m = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (const [t, v] of points) for (let r = 0; r < n; r++) {
    for (let q = 0; q < n; q++) m[r][q] += t ** (r + q);
    m[r][n] += t ** r * v;
  }
  for (let a = 0; a < n; a++) {
    let p = a;
    for (let r = a; r < n; r++) if (Math.abs(m[r][a]) > Math.abs(m[p][a])) p = r;
    [m[a], m[p]] = [m[p], m[a]];
    if (Math.abs(m[a][a]) < 1e-9) return null;
    for (let r = 0; r < n; r++) if (r !== a) {
      const k = m[r][a] / m[a][a];
      for (let q = a; q <= n; q++) m[r][q] -= k * m[a][q];
    }
  }
  return m.map((r, i) => r[n] / r[i]);
}
