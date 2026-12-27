import { t } from '@/i18n';
import { env, UserError, type Raster } from '../env';
import { sniffImage } from '../light';
import { binarize, fromGray, toGray, whiten } from '../pixels';
import { withDpi } from '../shot';

/** Скан с камеры: найти лист на фото, выпрямить его и привести в порядок */

export type Point = [number, number];
/** Углы по часовой стрелке от левого верхнего, доли ширины и высоты фото */
export type Quad = [Point, Point, Point, Point];

export async function scanFind(bytes: Uint8Array): Promise<{ width: number; height: number; quad: Quad; sure: boolean; jpeg?: Uint8Array }> {
  const full = await env().decodeImage(bytes);
  // HEIC и TIFF браузер не покажет: дальше работаем с JPEG
  const jpeg = ['jpg', 'png', 'webp', 'gif', 'bmp', 'avif'].includes(sniffImage(bytes) ?? '') ? undefined : await env().encodeImage(full, 'image/jpeg', 0.94);
  const k = Math.min(1, 480 / Math.max(full.width, full.height));
  const r = k < 1 ? await env().resizeImage(full, Math.round(full.width * k), Math.round(full.height * k)) : full;
  const found = findSheet(r);
  return { width: full.width, height: full.height, quad: found ?? [[0.04, 0.04], [0.96, 0.04], [0.96, 0.96], [0.04, 0.96]], sure: !!found, jpeg };
}

/** Лист — самое большое светлое и почти бесцветное пятно. Его оболочку сводим к четырём сторонам. */
export function findSheet(r: Raster): Quad | null {
  const { width: w, height: h, data } = r;
  const n = w * h;
  const gray = blur(toGray(r), w, h, 2);
  const light = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const max = Math.max(data[p], data[p + 1], data[p + 2]);
    const min = Math.min(data[p], data[p + 1], data[p + 2]);
    // Насыщенный цвет стола штрафуем: бумага серая даже в тени
    light[i] = Math.max(0, gray[i] - (max - min) * 0.7);
  }
  const level = otsu(light);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = light[i] > level ? 1 : 0;
  const blob = biggest(close(mask, w, h, 4), w, h);
  if (!blob || blob.size < n * 0.12) return null;
  const hull = convexHull(blob.border);
  if (hull.length < 4) return null;
  const quad = toQuad(hull);
  if (!quad) return null;
  const area = polygon(quad);
  // Не лист: пятно сильно не похоже на четырёхугольник или занимает весь кадр
  if (area < n * 0.12 || polygon(hull) / area < 0.82 || blob.size / area < 0.6 || area > n * 0.985) return null;
  const sorted = order(quad);
  return sorted.map(([x, y]) => [Math.min(1, Math.max(0, x / w)), Math.min(1, Math.max(0, y / h))]) as Quad;
}

function blur(g: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Float32Array(g.length);
  const out = new Uint8Array(g.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let c = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++, c++) s += g[y * w + k];
      tmp[y * w + x] = s / c;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let c = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++, c++) s += tmp[k * w + x];
      out[y * w + x] = s / c;
    }
  }
  return out;
}

function otsu(g: Uint8Array): number {
  const hist = new Float64Array(256);
  for (const v of g) hist[v]++;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wb = 0;
  let sb = 0;
  let best = 0;
  let at = 127;
  for (let i = 0; i < 256; i++) {
    wb += hist[i];
    if (!wb) continue;
    const wf = g.length - wb;
    if (!wf) break;
    sb += i * hist[i];
    const d = sb / wb - (sum - sb) / wf;
    const v = wb * wf * d * d;
    if (v > best) [best, at] = [v, i];
  }
  return at;
}

/** Залатать дыры от текста: расширяем и сужаем обратно */
function close(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const spread = (src: Uint8Array, on: number) => {
    const tmp = new Uint8Array(src);
    const out = new Uint8Array(src);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) if (src[y * w + k] === on) { tmp[y * w + x] = on; break; }
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      out[y * w + x] = tmp[y * w + x];
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) if (tmp[k * w + x] === on) { out[y * w + x] = on; break; }
    }
    return out;
  };
  return spread(spread(m, 1), 0);
}

function biggest(m: Uint8Array, w: number, h: number): { size: number; border: Point[] } | null {
  const seen = new Uint8Array(m.length);
  let best: number[] = [];
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || seen[s]) continue;
    const stack = [s];
    const list: number[] = [];
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      list.push(i);
      const x = i % w;
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= m.length || seen[j] || !m[j]) continue;
        seen[j] = 1;
        stack.push(j);
      }
    }
    if (list.length > best.length) best = list;
  }
  if (!best.length) return null;
  // Для оболочки хватает крайних точек каждой строки
  const lo = new Int32Array(h).fill(w);
  const hi = new Int32Array(h).fill(-1);
  for (const i of best) {
    const y = (i / w) | 0;
    const x = i % w;
    if (x < lo[y]) lo[y] = x;
    if (x > hi[y]) hi[y] = x;
  }
  const border: Point[] = [];
  for (let y = 0; y < h; y++) if (hi[y] >= 0) border.push([lo[y], y], [hi[y] + 1, y], [lo[y], y + 1], [hi[y] + 1, y + 1]);
  return { size: best.length, border };
}

const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

function convexHull(pts: Point[]): Point[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const q of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half(p.reverse())];
}

export function polygon(p: Point[]): number {
  let s = 0;
  p.forEach(([x, y], i) => {
    const [a, b] = p[(i + 1) % p.length];
    s += x * b - a * y;
  });
  return Math.abs(s) / 2;
}

/**
 * Убираем по одной стороне, продлевая соседние до встречи. Каждый раз выбираем ту,
 * без которой фигура вырастет меньше всего: срезанный или загнутый угол восстановится сам.
 */
function toQuad(hull: Point[]): Point[] | null {
  let p = hull;
  while (p.length > 4) {
    let best: { cost: number; i: number; at: Point } | null = null;
    for (let i = 0; i < p.length; i++) {
      const [a, b, c, d] = [p[(i + p.length - 1) % p.length], p[i], p[(i + 1) % p.length], p[(i + 2) % p.length]];
      const at = meet(a, b, d, c);
      if (!at) continue;
      const cost = polygon([b, at, c]);
      if (!best || cost < best.cost) best = { cost, i, at };
    }
    if (!best) return null;
    const j = (best.i + 1) % p.length;
    p = p.map((q, k) => (k === best.i ? best.at : q)).filter((_, k) => k !== j);
  }
  return p.length === 4 ? p : null;
}

/** Где встретятся лучи a→b и c→d за точками b и d */
function meet(a: Point, b: Point, c: Point, d: Point): Point | null {
  const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
  const det = rx * sy - ry * sx;
  if (Math.abs(det) < 1e-9) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / det;
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / det;
  if (t < 1 - 1e-6 || u < 1 - 1e-6) return null;
  return [a[0] + rx * t, a[1] + ry * t];
}

/** Левый верхний угол первым, дальше по часовой стрелке */
function order(q: Point[]): Quad {
  const cx = q.reduce((s, p) => s + p[0], 0) / 4;
  const cy = q.reduce((s, p) => s + p[1], 0) / 4;
  const sorted = [...q].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let first = 0;
  sorted.forEach((p, i) => {
    if (p[0] + p[1] < sorted[first][0] + sorted[first][1]) first = i;
  });
  return [0, 1, 2, 3].map((i) => sorted[(first + i) % 4]) as Quad;
}

/* ---------------------------- Выпрямление ---------------------------- */

export interface FlatOptions {
  quad: Quad;
  look: 'none' | 'clean' | 'gray' | 'bw';
  /** Поворот готового листа */
  turn?: number;
  max?: number;
  /** Разрешение снимка со сканера. Такой лист уже ровный: пропорции не подправляем, точки бережём, размер запишем в файл */
  dpi?: number;
}

/** Весь снимок целиком */
export const WHOLE: Quad = [[0, 0], [1, 0], [1, 1], [0, 1]];

export async function scanFlat(bytes: Uint8Array, o: FlatOptions): Promise<{ bytes: Uint8Array; mime: string; width: number; height: number }> {
  const src = await env().decodeImage(bytes);
  const whole = String(o.quad) === String(WHOLE);
  let r = o.dpi && whole && !o.max ? src : flat(src, o.quad, o.max ?? (o.dpi ? Infinity : 3508), !!o.dpi);
  for (let k = ((((o.turn ?? 0) / 90) % 4) + 4) % 4; k > 0; k--) r = quarter(r);
  if (o.look === 'clean') r = whiten(r);
  else if (o.look === 'gray') r = fromGray(toGray(whiten(r, 0.6)), r.width, r.height);
  else if (o.look === 'bw') r = binarize(r);
  const mime = o.look === 'bw' ? 'image/png' : 'image/jpeg';
  const made = await env().encodeImage(r, mime, 0.88);
  return { bytes: o.dpi && !o.max ? withDpi(made, o.dpi) : made, mime, width: r.width, height: r.height };
}

function quarter(r: Raster): Raster {
  const out = new Uint8ClampedArray(r.data.length);
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
    const s = (y * r.width + x) * 4;
    const d = (x * r.height + (r.height - 1 - y)) * 4;
    out[d] = r.data[s];
    out[d + 1] = r.data[s + 1];
    out[d + 2] = r.data[s + 2];
    out[d + 3] = 255;
  }
  return { width: r.height, height: r.width, data: out };
}

/** Перспектива: каждой точке ровного листа находим место на фото */
export function flat(src: Raster, quad: Quad, max: number, exact = false): Raster {
  const q = quad.map(([x, y]) => [x * src.width, y * src.height] as Point);
  if (polygon(q) < 400) throw new UserError(t('Углы листа сошлись в одну точку. Растяните рамку по краям листа.'));
  const side = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let w = Math.max(side(q[0], q[1]), side(q[3], q[2]));
  let h = Math.max(side(q[0], q[3]), side(q[1], q[2]));
  // Съёмка под углом искажает пропорции: если почти А4, делаем ровно А4
  const ratio = Math.max(w, h) / Math.min(w, h);
  if (!exact && Math.abs(ratio / Math.SQRT2 - 1) < 0.14) {
    if (h > w) h = w * Math.SQRT2;
    else w = h * Math.SQRT2;
  }
  const k = Math.min(1, max / Math.max(w, h));
  const W = Math.max(8, Math.round(w * k));
  const H = Math.max(8, Math.round(h * k));
  const m = homography([[0, 0], [W, 0], [W, H], [0, H]], q);
  const out = new Uint8ClampedArray(W * H * 4);
  const s = src.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const z = m[6] * px + m[7] * py + 1;
      const fx = Math.min(src.width - 1.001, Math.max(0, (m[0] * px + m[1] * py + m[2]) / z - 0.5));
      const fy = Math.min(src.height - 1.001, Math.max(0, (m[3] * px + m[4] * py + m[5]) / z - 0.5));
      const x0 = fx | 0;
      const y0 = fy | 0;
      const ax = fx - x0;
      const ay = fy - y0;
      const i = (y0 * src.width + x0) * 4;
      const right = src.width > 1 ? 4 : 0;
      const down = src.height > 1 ? src.width * 4 : 0;
      const d = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = s[i + c] * (1 - ax) + s[i + right + c] * ax;
        const bottom = s[i + down + c] * (1 - ax) + s[i + down + right + c] * ax;
        out[d + c] = top * (1 - ay) + bottom * ay;
      }
      out[d + 3] = 255;
    }
  }
  return { width: W, height: H, data: out };
}

function homography(from: Point[], to: Point[]): number[] {
  const a: number[][] = [];
  from.forEach(([x, y], i) => {
    const [u, v] = to[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = a[r][c] / a[c][c];
      for (let k = c; k < 9; k++) a[r][k] -= f * a[c][k];
    }
  }
  return a.map((row, i) => row[8] / row[i]);
}
