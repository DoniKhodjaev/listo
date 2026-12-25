import type { Raster } from './env';

/** Чернила на бумаге: где-то краска легла гуще, где-то пропала. strength 0 — идеально ровный оттиск. */
export function worn(r: Raster, strength: number, seed: number): Raster {
  const { width: W, height: H } = r;
  const data = new Uint8ClampedArray(r.data);
  let s = (seed * 7919 + 17) >>> 0 || 1;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  // Плавные пятна нажима и мелкое зерно бумаги
  const field = (cell: number) => {
    const cols = Math.ceil(W / cell) + 2;
    const rows = Math.ceil(H / cell) + 2;
    const g = Float32Array.from({ length: cols * rows }, rnd);
    return (x: number, y: number) => {
      const [fx, fy] = [x / cell, y / cell];
      const [ix, iy] = [Math.floor(fx), Math.floor(fy)];
      const [tx, ty] = [fx - ix, fy - iy];
      const [sx, sy] = [tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)];
      const i = iy * cols + ix;
      return (g[i] * (1 - sx) + g[i + 1] * sx) * (1 - sy) + (g[i + cols] * (1 - sx) + g[i + cols + 1] * sx) * sy;
    };
  };
  const unit = Math.min(W, H);
  const press = field(unit / 3.2);
  const spots = field(unit / 26);
  const grain = field(Math.max(1.5, unit / 260));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4 + 3;
      if (!data[i]) continue;
      const n = 0.42 * press(x, y) + 0.23 * spots(x, y) + 0.35 * grain(x, y);
      const cut = 0.2 + strength * 0.42;
      const k = Math.min(1, Math.max(0, (n - cut) / 0.16 + 0.5));
      data[i] *= (1 - strength * 0.15) * (strength ? 0.12 + 0.88 * k : 1);
    }
  }
  return { width: W, height: H, data };
}
