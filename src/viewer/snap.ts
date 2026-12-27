import type { Point } from '@/core/measure';

/** Прилипание к чертежу: углы, пересечения и сами линии под рукой */

export interface Catch {
  at: Point;
  /** Конец линии, пересечение двух, перпендикуляр от первой точки, место на линии или ничего рядом */
  how: 'end' | 'cross' | 'foot' | 'line' | 'free';
}

const CELL = 24;
/** Штриховка бывает очень частой: пересечения ищем среди ближайших линий */
const CROWD = 48;

const dist = (a: Point, x: number, y: number) => Math.hypot(a[0] - x, a[1] - y);
/** Ровно по горизонтали, вертикали или под 45 градусов */
export function straightTo([ax, ay]: Point, [x, y]: Point): Point {
  const turn = (Math.round(Math.atan2(y - ay, x - ax) / (Math.PI / 4)) * Math.PI) / 4;
  const [c, s] = [Math.round(Math.cos(turn) * 1e12) / 1e12, Math.round(Math.sin(turn) * 1e12) / 1e12];
  const len = (x - ax) * c + (y - ay) * s;
  return [ax + c * len, ay + s * len];
}

/** Линии листа, разложенные по клеткам: рядом с курсором их немного, сколько бы ни было всего */
export class Net {
  private cols = 0;
  private rows = 0;
  private x0 = 0;
  private y0 = 0;
  private from = new Uint32Array(1);
  private list = new Uint32Array(0);
  private seen: Uint32Array;
  private mark = 0;

  constructor(private readonly segs: Float32Array) {
    const n = segs.length >> 2;
    this.seen = new Uint32Array(n);
    if (!n) return;
    let [x1, y1] = [-Infinity, -Infinity];
    [this.x0, this.y0] = [Infinity, Infinity];
    for (let i = 0; i < segs.length; i += 2) {
      this.x0 = Math.min(this.x0, segs[i]);
      x1 = Math.max(x1, segs[i]);
      this.y0 = Math.min(this.y0, segs[i + 1]);
      y1 = Math.max(y1, segs[i + 1]);
    }
    this.cols = Math.floor((x1 - this.x0) / CELL) + 1;
    this.rows = Math.floor((y1 - this.y0) / CELL) + 1;
    // Сначала считаем, сколько линий в каждой клетке, потом раскладываем
    const count = new Uint32Array(this.cols * this.rows + 1);
    for (let i = 0; i < n; i++) this.cells(i, (c) => count[c + 1]++);
    for (let i = 1; i < count.length; i++) count[i] += count[i - 1];
    this.from = count;
    this.list = new Uint32Array(count[count.length - 1]);
    const next = count.slice();
    for (let i = 0; i < n; i++) this.cells(i, (c) => { this.list[next[c]++] = i; });
  }

  /** Клетки, через которые проходит линия */
  private cells(i: number, put: (cell: number) => void): void {
    const s = this.segs;
    let [ax, ay, bx, by] = [s[i * 4] - this.x0, s[i * 4 + 1] - this.y0, s[i * 4 + 2] - this.x0, s[i * 4 + 3] - this.y0];
    if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay];
    const col = (x: number) => Math.min(this.cols - 1, Math.max(0, Math.floor(x / CELL)));
    const last = Math.min(this.rows - 1, Math.floor(by / CELL));
    for (let r = Math.floor(ay / CELL); r <= last; r++) {
      const at = (y: number) => (by - ay < 1e-6 ? null : ax + ((bx - ax) * (Math.min(by, Math.max(ay, y)) - ay)) / (by - ay));
      const [p, q] = [at(r * CELL) ?? ax, at((r + 1) * CELL) ?? bx];
      for (let c = col(Math.min(p, q)), end = col(Math.max(p, q)); c <= end; c++) put(r * this.cols + c);
    }
  }

  /** Ближайшие к точке линии, от самой близкой */
  private around(p: Point, reach: number): { i: number; d: number; foot: Point }[] {
    const out: { i: number; d: number; foot: Point }[] = [];
    if (!this.list.length) return out;
    this.mark++;
    const [c0, c1] = [p[0] - reach, p[0] + reach].map((x) => Math.floor((x - this.x0) / CELL));
    const [r0, r1] = [p[1] - reach, p[1] + reach].map((y) => Math.floor((y - this.y0) / CELL));
    for (let r = Math.max(0, r0); r <= Math.min(this.rows - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(this.cols - 1, c1); c++) {
      const cell = r * this.cols + c;
      for (let k = this.from[cell]; k < this.from[cell + 1]; k++) {
        const i = this.list[k];
        if (this.seen[i] === this.mark) continue;
        this.seen[i] = this.mark;
        const foot = this.foot(i, p, true);
        const d = dist(p, foot[0], foot[1]);
        if (d <= reach) out.push({ i, d, foot });
      }
    }
    return out.sort((a, b) => a.d - b.d);
  }

  /** Основание перпендикуляра. within — не дальше концов линии. */
  private foot(i: number, [x, y]: Point, within: boolean): Point {
    const s = this.segs;
    const [ax, ay, bx, by] = [s[i * 4], s[i * 4 + 1], s[i * 4 + 2], s[i * 4 + 3]];
    const len = (bx - ax) ** 2 + (by - ay) ** 2;
    const k = len ? ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len : 0;
    const t = within ? Math.min(1, Math.max(0, k)) : k;
    return [ax + t * (bx - ax), ay + t * (by - ay)];
  }

  /** Где линия встречает прямую через две точки. long — прямая длится дальше обеих. */
  private meet(i: number, [cx, cy]: Point, [dx, dy]: Point, long: boolean): Point | null {
    const s = this.segs;
    const [ax, ay, bx, by] = [s[i * 4], s[i * 4 + 1], s[i * 4 + 2], s[i * 4 + 3]];
    const det = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
    // Почти параллельные встречаются где попало
    if (Math.abs(det) < 1e-3 * Math.hypot(bx - ax, by - ay) * Math.hypot(dx - cx, dy - cy)) return null;
    const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / det;
    const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / det;
    const ok = (v: number) => v >= -1e-6 && v <= 1 + 1e-6;
    return ok(t) && (long || ok(u)) ? [ax + t * (bx - ax), ay + t * (by - ay)] : null;
  }

  catch(p: Point, reach: number, o: { from?: Point; more?: Point[]; straight?: boolean } = {}): Catch {
    let best: Catch = { at: p, how: 'free' };
    let left = reach;
    const s = this.segs;
    const take = (at: Point | null, how: Catch['how']) => {
      const d = at ? dist(p, at[0], at[1]) : Infinity;
      if (d <= left) [best, left] = [{ at: at!, how }, d];
    };
    if (o.straight && o.from) {
      const { from } = o;
      p = straightTo(from, p);
      best = { at: p, how: 'free' };
      if (dist(p, from[0], from[1]) > 1e-6) for (const { i } of this.around(p, reach).slice(0, CROWD)) take(this.meet(i, from, p, true), 'cross');
      return best;
    }
    const near = this.around(p, reach).slice(0, CROWD);
    for (const at of o.more ?? []) take(at, 'end');
    for (const { i } of near) {
      take([s[i * 4], s[i * 4 + 1]], 'end');
      take([s[i * 4 + 2], s[i * 4 + 3]], 'end');
    }
    for (let a = 0; a < near.length; a++) for (let b = a + 1; b < near.length; b++) {
      const k = near[b].i * 4;
      const at = this.meet(near[a].i, [s[k], s[k + 1]], [s[k + 2], s[k + 3]], false);
      // Угол — тоже пересечение, но он уже пойман
      if (at && dist(p, at[0], at[1]) < left - 1e-6) take(at, 'cross');
    }
    if (best.how !== 'free') return best;
    if (o.from) for (const { i } of near) {
      const at = this.foot(i, o.from, false);
      const on = this.foot(i, at, true);
      if (dist(at, on[0], on[1]) < 1e-6 && dist(o.from, at[0], at[1]) > 1) take(at, 'foot');
    }
    if (best.how === 'free' && near.length) take(near[0].foot, 'line');
    return best;
  }
}
