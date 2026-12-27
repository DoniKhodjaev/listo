import type { Obj } from '@/core/ops/bake';
import type { Box } from '@/core/pdfium';
import { isMeasure } from '@/core/shapes';

export { absolute } from '@/core/shapes';

/** Все расчёты в пунктах страницы: ноль слева сверху, y вниз, углы по часовой стрелке */

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export type Point = [x: number, y: number];

const DIR: Record<Handle, Point> = { nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0] };

export function spin(x: number, y: number, deg = 0): Point {
  const a = (deg * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
}

type Placed = Box & { angle?: number };

/** Рамка, в которую объект помещается вместе с поворотом */
export function outer(o: Placed): Box {
  if (!o.angle) return { x: o.x, y: o.y, w: o.w, h: o.h };
  const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => spin((a * o.w) / 2, (b * o.h) / 2, o.angle));
  const [w, h] = [Math.max(...pts.map((p) => p[0])) * 2, Math.max(...pts.map((p) => p[1])) * 2];
  return { x: o.x + o.w / 2 - w / 2, y: o.y + o.h / 2 - h / 2, w, h };
}

export function around(list: Placed[]): Box {
  const b = list.map(outer);
  const x = Math.min(...b.map((r) => r.x));
  const y = Math.min(...b.map((r) => r.y));
  return { x, y, w: Math.max(...b.map((r) => r.x + r.w)) - x, h: Math.max(...b.map((r) => r.y + r.h)) - y };
}

export const boxOf = (a: Point, b: Point): Box => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) });
export const inside = (b: Box, [x, y]: Point, pad = 0) => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;
export const meet = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Новый размер с неподвижным углом (0, 0 — левый верхний, 1, 1 — правый нижний) */
export function sizeFrom(o: Placed, w: number, h: number, fx = 0, fy = 0): Box {
  const [dx, dy] = spin((fx - 0.5) * (o.w - w), (fy - 0.5) * (o.h - h), o.angle);
  const [cx, cy] = [o.x + o.w / 2 + dx, o.y + o.h / 2 + dy];
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** Потянули за ручку: противоположная сторона остаётся на месте, даже если объект повёрнут */
export function stretch(o: Placed, handle: Handle, dx: number, dy: number, { keep = false, center = false, min = 4 } = {}): Box {
  const [hx, hy] = DIR[handle];
  const [lx, ly] = spin(dx, dy, -(o.angle ?? 0));
  const k = center ? 2 : 1;
  let w = Math.max(min, o.w + hx * lx * k);
  let h = Math.max(min, o.h + hy * ly * k);
  if (keep && o.w && o.h) {
    // Угол тянем по диагонали, сторону — по ней самой
    const s = Math.max(min / Math.min(o.w, o.h), hx && hy ? (Math.abs(w / o.w - 1) > Math.abs(h / o.h - 1) ? w / o.w : h / o.h) : hx ? w / o.w : h / o.h);
    [w, h] = [o.w * s, o.h * s];
  }
  return sizeFrom(o, w, h, center ? 0.5 : (1 - hx) / 2, center ? 0.5 : (1 - hy) / 2);
}

/** Угол от центра объекта к точке; ручка поворота стоит сверху */
export function angleTo(o: Placed, [x, y]: Point, step = 0): number {
  const a = (Math.atan2(x - (o.x + o.w / 2), -(y - (o.y + o.h / 2))) * 180) / Math.PI;
  const near = Math.round(a / 90) * 90;
  const r = step ? Math.round(a / step) * step : Math.abs(a - near) < 2.5 ? near : Math.round(a * 10) / 10;
  return (r + 360) % 360;
}

/** Рамка и доли по точкам в пунктах */
export function fromPoints(pts: Point[]): Box & { points: Point[] } {
  const x = Math.min(...pts.map((p) => p[0]));
  const y = Math.min(...pts.map((p) => p[1]));
  const w = Math.max(...pts.map((p) => p[0])) - x;
  const h = Math.max(...pts.map((p) => p[1])) - y;
  return { x, y, w, h, points: pts.map(([a, b]) => [w ? (a - x) / w : 0, h ? (b - y) / h : 0]) };
}

/** Штрихи: точки идут подряд x, y, нажим */
export function fromStrokes(strokes: number[][]): Box & { strokes: number[][] } {
  const xs = strokes.flatMap((s) => s.filter((_, i) => i % 3 === 0));
  const ys = strokes.flatMap((s) => s.filter((_, i) => i % 3 === 1));
  const range = (v: number[]) => v.reduce(([a, b], n) => [Math.min(a, n), Math.max(b, n)], [Infinity, -Infinity]);
  const [x0, x1] = range(xs);
  const [y0, y1] = range(ys);
  const [w, h] = [Math.max(0.1, x1 - x0), Math.max(0.1, y1 - y0)];
  return { x: x0, y: y0, w, h, strokes: strokes.map((s) => s.map((v, i) => (i % 3 === 0 ? (v - x0) / w : i % 3 === 1 ? (v - y0) / h : v))) };
}

export function shift<T extends Obj>(o: T, dx: number, dy: number): T {
  const moved = { ...o, x: o.x + dx, y: o.y + dy };
  return o.kind === 'mark' ? { ...moved, boxes: o.boxes.map((b) => ({ ...b, x: b.x + dx, y: b.y + dy })) } : moved;
}

/** Лист повернули на 90° по часовой: всё, что на нём лежит, едет вместе с ним. tall — прежняя высота листа. */
export function turnWith<T extends Obj>(o: T, tall: number): T {
  const swap = (b: Box): Box => ({ x: tall - b.y - b.h, y: b.x, w: b.h, h: b.w });
  switch (o.kind) {
    case 'mark': return { ...o, ...swap(o), boxes: o.boxes.map(swap) };
    case 'redact': case 'link': case 'field': return { ...o, ...swap(o) };
    case 'note': return { ...o, x: tall - o.y - o.h, y: o.x };
    default:
      // У измерения поворачиваются точки: подпись каждый раз встаёт прямо
      if (isMeasure(o)) return { ...o, ...swap(o), points: o.points?.map(([x, y]) => [1 - y, x]) };
      return { ...o, x: tall - (o.y + o.h / 2) - o.w / 2, y: o.x + o.w / 2 - o.h / 2, angle: ((o.angle ?? 0) + 90) % 360 };
  }
}

export interface Snapped {
  dx: number;
  dy: number;
  /** Где показать направляющие */
  gx?: number;
  gy?: number;
}

/** Притянуть края и середину рамки к ближайшим линиям */
export function snap(b: Box, xs: number[], ys: number[], near: number): Snapped {
  const best = (own: number[], lines: number[]) => {
    let r: { d: number; at: number } | null = null;
    for (const o of own) for (const l of lines) if (Math.abs(l - o) <= near && (!r || Math.abs(l - o) < Math.abs(r.d))) r = { d: l - o, at: l };
    return r;
  };
  const x = best([b.x, b.x + b.w / 2, b.x + b.w], xs);
  const y = best([b.y, b.y + b.h / 2, b.y + b.h], ys);
  return { dx: x?.d ?? 0, dy: y?.d ?? 0, gx: x?.at, gy: y?.at };
}

/** Лишние точки контура убираем: лассо из тысячи точек режется дольше и не точнее */
export function thin(pts: Point[], step: number): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const q = out.at(-1);
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) >= step) out.push(p);
  }
  return out;
}
