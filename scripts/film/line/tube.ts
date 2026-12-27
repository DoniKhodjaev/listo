// Из плоского рисунка — круглый провод: точки через равные шаги, без углов, а там, где линия пересекает себя, она проходит сверху.
import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { corner, GAP, ORDER, R, strokes, TILE, type Fit, type Name, type P } from './path';

/** Сто точек плитки — одна единица мира. Середина профиля в нуле */
const [CX, CY] = [(TILE[0] * 3 + GAP * 2) / 2, (TILE[1] * 4 + GAP * 3) / 2];
export const world = (x: number, y: number, high = 0): Vector3 => new Vector3((x - CX) / 100, high / 100, (y - CY) / 100);

/** Точки через шаг step вдоль ломаной */
function even(at: P[], step: number): P[] {
  const out: P[] = [at[0]];
  let left = step;
  for (let i = 1; i < at.length; i++) {
    let [a, b] = [at[i - 1], at[i]];
    let d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (d >= left && d > 1e-6) {
      const k = left / d;
      a = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, k < 0.5 ? a[2] : b[2]];
      out.push(a);
      d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      left = step;
    }
    left -= d;
  }
  return out;
}
/** Сгладить ряд чисел: соседи в пределах трёх sigma */
function soft(v: number[], sigma: number): number[] {
  const n = Math.ceil(sigma * 3);
  const w = Array.from({ length: n * 2 + 1 }, (_, i) => Math.exp(-((i - n) ** 2) / (2 * sigma * sigma)));
  return v.map((_, i) => { let [s, m] = [0, 0]; for (let k = -n; k <= n; k++) { const x = v[i + k]; if (x != null) { s += x * w[k + n]; m += w[k + n]; } } return s / m; });
}

/** Уложить линию: ровные шаги, мягкие углы, а в пересечениях каждый следующий виток приподнят над прежним */
export function lay(raw: P[], place: (x: number, y: number, high: number) => Vector3): { at: Vector3[]; flat: P[] } {
  const line = even(raw, 1);
  const [x, y] = [soft(line.map((p) => p[0]), 2.6), soft(line.map((p) => p[1]), 2.6)];
  // Наверх, поверх листов, линия поднимается плавно
  const base = soft(line.map((p) => p[2] ?? R), 13);
  const high = [...base];
  const near = new Map<number, number[]>();
  const key = (a: number, b: number) => Math.floor(a / 12) * 4096 + Math.floor(b / 12);
  const [wide, reach] = [2 * R, 44];
  for (let j = 0; j < line.length; j++) {
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const i of near.get(key(x[j] + u * 12, y[j] + v * 12)) ?? []) {
      if (i > j - 60) continue;
      const d = Math.hypot(x[i] - x[j], y[i] - y[j]);
      if (d >= wide) continue;
      const up = Math.sqrt(wide * wide - d * d);
      if (Math.abs(high[j] - high[i]) >= up) continue;
      const need = high[i] + up;
      for (let k = Math.max(0, j - reach); k <= Math.min(line.length - 1, j + reach); k++) high[k] = Math.max(high[k], base[k] + (need - base[k]) * Math.cos(((k - j) / reach) * (Math.PI / 2)) ** 2);
    }
    const k = key(x[j], y[j]);
    near.set(k, [...(near.get(k) ?? []), j]);
  }
  const z = soft(high, 5);
  return { at: line.map((_, i) => place(x[i], y[i], z[i])), flat: line };
}

export interface Run { at: Vector3[]; from: Record<Name, number> }
/** Вся линия профиля: точки в мире и с какой из них начинается каждая плитка */
export function run(fit: Fit): Run {
  const parts = strokes(fit);
  const raw: P[] = [];
  const starts: P[] = [];
  for (const n of ORDER) { const [cx, cy] = corner(n); const s = parts[n].map(([x, y, h]): P => [x + cx, y + cy, h]); starts.push(s[0]); raw.push(...s); }
  const { at, flat } = lay(raw, world);
  const from = Object.fromEntries(ORDER.map((n, k) => {
    let [best, far] = [0, Infinity];
    flat.forEach((p, i) => { const d = Math.hypot(p[0] - starts[k][0], p[1] - starts[k][1]); if (d < far) [best, far] = [i, d]; });
    return [n, best];
  })) as Record<Name, number>;
  return { at, from };
}

/** Круглая трубка вдоль точек, концы закруглены. Чтобы линия росла, показывают первые кольца: по AROUND * 6 вершин на каждое */
export const AROUND = 18;
export function tube(at: Vector3[], r = R / 100): BufferGeometry {
  const caps = 7;
  const n = at.length;
  const rings: { c: Vector3; r: number; d: Vector3; tilt: number }[] = [];
  const dir = (i: number) => new Vector3().subVectors(at[Math.min(n - 1, i + 1)], at[Math.max(0, i - 1)]).normalize();
  for (let k = 0; k < caps; k++) { const a = (k / caps) * (Math.PI / 2); rings.push({ c: at[0].clone().addScaledVector(dir(0), -r * Math.cos(a)), r: r * Math.sin(a), d: dir(0), tilt: -Math.cos(a) }); }
  for (let i = 0; i < n; i++) rings.push({ c: at[i], r, d: dir(i), tilt: 0 });
  for (let k = caps - 1; k >= 0; k--) { const a = (k / caps) * (Math.PI / 2); rings.push({ c: at[n - 1].clone().addScaledVector(dir(n - 1), r * Math.cos(a)), r: r * Math.sin(a), d: dir(n - 1), tilt: Math.cos(a) }); }
  const [p, q] = [new Float32Array(rings.length * AROUND * 3), new Float32Array(rings.length * AROUND * 3)];
  const [side, up, UP] = [new Vector3(), new Vector3(), new Vector3(0, 1, 0)];
  rings.forEach((g, i) => {
    side.crossVectors(g.d, UP).normalize();
    up.crossVectors(side, g.d);
    for (let k = 0; k < AROUND; k++) {
      const a = (k / AROUND) * Math.PI * 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const m = (i * AROUND + k) * 3;
      const flat = Math.sqrt(1 - g.tilt * g.tilt);
      for (let j = 0; j < 3; j++) {
        const out = side.getComponent(j) * c + up.getComponent(j) * s;
        p[m + j] = g.c.getComponent(j) + out * g.r;
        q[m + j] = out * flat + g.d.getComponent(j) * g.tilt;
      }
    }
  });
  const index: number[] = [];
  for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < AROUND; k++) { const [a, b] = [i * AROUND + k, i * AROUND + ((k + 1) % AROUND)]; index.push(a, a + AROUND, b, b, a + AROUND, b + AROUND); }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(p, 3));
  g.setAttribute('normal', new BufferAttribute(q, 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(rings.length * AROUND * 2), 2));
  g.setIndex(index);
  return g;
}
