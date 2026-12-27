import { getStroke } from 'perfect-freehand';
import type { MeasureObj, Obj, ShapeObj } from './ops/bake';

/** Контуры фигур и штрихов. Одни и те же попадают в PDF и рисуются редактором на экране. */

export const DASHES = { solid: undefined, dash: [4, 3], dot: [0.01, 2.2] } as const;

/** Измерение — тоже фигура, только с масштабом */
export const isMeasure = (o: Obj): o is MeasureObj => o.kind === 'shape' && !!o.measure;

/** Точки линии в пунктах страницы */
export const absolute = (o: Pick<ShapeObj, 'x' | 'y' | 'w' | 'h' | 'points'>): [number, number][] => (o.points ?? [[0, 0], [1, 1]]).map(([x, y]) => [o.x + x * o.w, o.y + y * o.h]);

export interface ShapePath {
  d: string;
  filled: boolean;
  /** Наконечник стрелки закрашивается цветом линии */
  solid?: boolean;
}

/** Контур фигуры в записи SVG (только M L C Q Z), рамка w×h */
export function shapePaths(o: Pick<ShapeObj, 'shape' | 'w' | 'h' | 'radius' | 'points' | 'width'>): ShapePath[] {
  const { w, h } = o;
  const at = (p: [number, number]) => [p[0] * w, p[1] * h] as const;
  const poly = (pts: (readonly [number, number])[], close = true) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('') + (close ? 'Z' : '');
  switch (o.shape) {
    case 'rect': {
      const r = Math.min(o.radius ?? 0, w / 2, h / 2);
      if (!r) return [{ d: `M0 0L${w} 0L${w} ${h}L0 ${h}Z`, filled: true }];
      const k = r * 0.44772;
      return [{ filled: true, d: `M${r} 0L${w - r} 0C${w - k} 0 ${w} ${k} ${w} ${r}L${w} ${h - r}C${w} ${h - k} ${w - k} ${h} ${w - r} ${h}L${r} ${h}C${k} ${h} 0 ${h - k} 0 ${h - r}L0 ${r}C0 ${k} ${k} 0 ${r} 0Z` }];
    }
    case 'ellipse': {
      const [rx, ry] = [w / 2, h / 2];
      const [kx, ky] = [rx * 0.55228, ry * 0.55228];
      return [{ filled: true, d: `M0 ${ry}C0 ${ry - ky} ${rx - kx} 0 ${rx} 0C${rx + kx} 0 ${w} ${ry - ky} ${w} ${ry}C${w} ${ry + ky} ${rx + kx} ${h} ${rx} ${h}C${rx - kx} ${h} 0 ${ry + ky} 0 ${ry}Z` }];
    }
    case 'triangle': return [{ filled: true, d: poly([[w / 2, 0], [w, h], [0, h]]) }];
    case 'star': {
      const pts = Array.from({ length: 10 }, (_, i) => {
        const a = (-90 + i * 36) * (Math.PI / 180);
        const r = i % 2 ? 0.4 : 1;
        return [w / 2 + (w / 2) * r * Math.cos(a), h / 2 + (h / 2) * r * Math.sin(a)] as const;
      });
      return [{ filled: true, d: poly(pts) }];
    }
    case 'check': return [{ filled: false, d: poly([[0, h * 0.55], [w * 0.36, h], [w, 0]], false) }];
    case 'cross': return [{ filled: false, d: `M0 0L${w} ${h}M${w} 0L0 ${h}` }];
    case 'poly': return [{ filled: true, d: poly((o.points ?? []).map(at)) }];
    default: {
      const pts = (o.points ?? [[0, 0], [1, 1]]).map(at);
      const out: ShapePath[] = [];
      const head = (from: readonly [number, number], to: readonly [number, number]): readonly [number, number] => {
        const len = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
        const size = Math.min(len * 0.9, Math.max(7, o.width * 4.2));
        const [ux, uy] = [(to[0] - from[0]) / len, (to[1] - from[1]) / len];
        const base = [to[0] - ux * size, to[1] - uy * size] as const;
        const half = size * 0.4;
        out.push({ d: poly([to, [base[0] - uy * half, base[1] + ux * half], [base[0] + uy * half, base[1] - ux * half]]), filled: true, solid: true });
        return [to[0] - ux * size * 0.8, to[1] - uy * size * 0.8];
      };
      const body = [...pts];
      if (o.shape !== 'line') body[body.length - 1] = head(pts[pts.length - 2], pts[pts.length - 1]);
      if (o.shape === 'double-arrow') body[0] = head(pts[1], pts[0]);
      return [{ d: poly(body, false), filled: false }, ...out];
    }
  }
}

/** Штрих пером: контур с живой толщиной. Маркер — ровная широкая полоса. */
export function inkPath(flat: number[], w: number, h: number, width: number, marker: boolean, shift = 0): string {
  const pts: [number, number, number][] = [];
  for (let i = 0; i + 2 < flat.length; i += 3) pts.push([flat[i] * w + shift, flat[i + 1] * h + shift, flat[i + 2]]);
  return strokeOutline(pts, width, marker);
}

export function strokeOutline(pts: [number, number, number][], width: number, marker: boolean): string {
  const real = pts.some((p) => p[2] !== 0.5);
  const line = getStroke(pts, marker
    ? { size: width, thinning: 0, smoothing: 0.5, streamline: 0.4, simulatePressure: false }
    : { size: width * 1.6, thinning: 0.6, smoothing: 0.6, streamline: 0.42, simulatePressure: !real, start: { taper: width * 2 }, end: { taper: width * 3 } });
  if (line.length < 3) return '';
  const f = (v: number) => Math.round(v * 100) / 100;
  let d = `M${f(line[0][0])} ${f(line[0][1])}`;
  for (let i = 0; i < line.length; i++) {
    const [x0, y0] = line[i];
    const [x1, y1] = line[(i + 1) % line.length];
    d += `Q${f(x0)} ${f(y0)} ${f((x0 + x1) / 2)} ${f((y0 + y1) / 2)}`;
  }
  return d + 'Z';
}
