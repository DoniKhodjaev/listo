import type { Raster } from '@/core/env';
import { drawn, traced, type Pose } from '@/core/scan/type';
import type { Face } from '@/core/doc';

/** Точек на пункт у снимка в 200 точек на дюйм */
export const K = 200 / 72;

/** Случайные числа, у которых каждый запуск одинаков */
const dice = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

/** Лист без букв: тень слева направо и сверху вниз, тёплая бумага и зерно, у которого соседние точки похожи */
export function sheet(W: number, H: number, o: { grain?: number; from?: number; to?: number; tone?: number[] } = {}): Raster {
  const { grain = 6, from = 236, to = 176, tone = [1, 0.97, 0.9] } = o;
  const next = dice(7);
  const raw = Float32Array.from({ length: (W + 2) * (H + 2) }, () => (next() + next() + next() + next() - 2) * 1.73);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let n = 0;
    for (let v = 0; v < 3; v++) for (let u = 0; u < 3; u++) n += raw[(y + v) * (W + 2) + x + u] * [1, 2, 1][u] * [1, 2, 1][v];
    const light = from + ((to - from) * (x / W + (0.3 * y) / H)) / 1.3 + (n / 6) * grain;
    for (let c = 0; c < 3; c++) data[(y * W + x) * 4 + c] = light * tone[c];
    data[(y * W + x) * 4 + 3] = 255;
  }
  return { width: W, height: H, data };
}

export const copy = (r: Raster): Raster => ({ ...r, data: r.data.slice() });

/** Слово, снятое вместе с листом: краска закрывает force бумаги, тень листа под ней остаётся */
export function ink(r: Raster, face: Face, text: string, pose: Partial<Pose>, force = 0.8): Raster {
  const own = drawn(traced(face, text), { x: 0, y: 0, size: 33, stretch: 1, grow: 0, lean: 0, sx: 0.7, sy: 0.7, crisp: 1, angle: 0, ...pose }, r.width, r.height);
  for (let i = 0; i < own.length; i++) if (own[i]) for (let c = 0; c < 3; c++) r.data[i * 4 + c] = Math.round(r.data[i * 4 + c] * (1 - own[i] * force));
  return r;
}
