/** Синяя печать, подпись ручкой и след маркера закрывают чёрный текст. Цвет выдаёт их, и со снимка для распознавания их можно стереть */
import type { Raster } from '../env';

/** Считаем клетками 4 на 4 точки: печать всё равно крупная */
const B = 4;

/** Сколько в каждой клетке точек: цветных, хотя бы слегка цветных и чёрных */
interface Grid { bw: number; bh: number; color: Uint8Array; faint: Uint8Array; black: Uint8Array }

/** Стереть цветные пятна поверх чёрного текста. Лист уже должен быть отбелён, иначе цветной окажется и бумага */
export function eraseStamps(r: Raster, dpi: number): void {
  const { width: w, height: h, data } = r;
  /** Клеток в миллиметре */
  const mm = dpi / 25.4 / B;
  const grid = gridOf(r, 2 * mm);
  const { bw, bh, color, faint, black } = grid;
  if (color.reduce((s, n) => s + n, 0) < 4 * (mm * B) ** 2) return;

  const near = new Uint8Array(bw * bh);
  const erase = (cells: number[]) => {
    const level = levelOf(cells, r, bw);
    for (const i of cells) around(grid, i, 1, (j) => { near[j] = level; });
  };
  for (const cells of spotsOf(grid, 2)) {
    const size = sizeOf(cells, bw);
    // Росчерк или маркер: пятно пересекает чёрные буквы. У каймы от плохого сканера чёрного больше, чем цвета
    const [paint, text] = [color, black].map((map) => cells.reduce((s, i) => s + map[i], 0));
    if (size < 4 * mm || paint < text * 0.7 || cells.filter((i) => black[i] > 2).length < 4) continue;
    // Синий бланк, в который впечатали чёрный текст, — тоже одно пятно. Его надписи нужны, стираем только линии под буквами
    erase(size < 70 * mm ? cells : cells.filter((i) => around(grid, i, Math.ceil(mm), (j) => black[j] > 2)));
  }
  for (const { x, y, r: radius } of ringsOf(spotsOf(grid, Math.ceil(1.6 * mm)), mm, bw)) {
    const inside: number[] = [];
    for (let i = 0; i < near.length; i++) if (Math.hypot((i % bw) - x, ((i / bw) | 0) - y) < radius + 0.7 * mm) inside.push(i);
    // Печать на пустом месте не мешает: её слова тоже можно прочесть. На тонких линиях JPEG размывает цвет, поэтому внутри круга хватает и слабого
    if (inside.filter((i) => black[i] > 4).length > inside.length * 0.01) erase(inside.filter((i) => faint[i] > 1));
  }

  // У чёрной краски тёмны все три цвета, а у синей один почти как у бумаги. Насколько он светел, меряем по самому пятну
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p += 4) {
    const level = near[((y / B) | 0) * bw + ((x / B) | 0)];
    if (!level) continue;
    const top = Math.max(data[p], data[p + 1], data[p + 2]);
    const [from, to] = [level * 0.35, level * 0.85];
    data.fill(top <= from ? top : top >= to ? 255 : from + ((top - from) * (255 - from)) / (to - from), p, p + 3);
  }
}

function gridOf({ width: w, height: h, data }: Raster, reach: number): Grid {
  const [bw, bh] = [Math.ceil(w / B), Math.ceil(h / B)];
  const [color, faint, black] = [0, 0, 0].map(() => new Uint8Array(bw * bh));
  const light = new Float32Array(bw * bh);
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p += 4) {
    const [a, b, c] = [data[p], data[p + 1], data[p + 2]];
    const top = a > b ? (a > c ? a : c) : b > c ? b : c;
    const low = a < b ? (a < c ? a : c) : b < c ? b : c;
    const i = ((y / B) | 0) * bw + ((x / B) | 0);
    if (top - low > 22) { faint[i]++; light[i] += 0.3 * a + 0.59 * b + 0.11 * c; }
    if (top - low > 50 && low < 190) color[i]++; else if (top < 120) black[i]++;
  }
  // Тёмная сплошная заливка — это шапка таблицы с белыми буквами или картинка, её стирать нельзя. Линии печатей и ручек тоньше, а маркер светлее
  const grid = { bw, bh, color, faint, black };
  const solid: number[] = [];
  for (let i = 0; i < light.length; i++) if (faint[i] > 7 && light[i] < 165 * faint[i] && !around(grid, i, 2, (j) => faint[j] + black[j] < 13)) solid.push(i);
  for (const i of solid) around(grid, i, Math.ceil(reach), (j) => { color[j] = faint[j] = 0; });
  return grid;
}

/** Обойти клетки вокруг, пока одна из них не подойдёт */
function around({ bw, bh }: Grid, i: number, reach: number, look: (i: number) => boolean | void): boolean {
  const [cx, cy] = [i % bw, (i / bw) | 0];
  for (let y = Math.max(0, cy - reach); y <= Math.min(bh - 1, cy + reach); y++) for (let x = Math.max(0, cx - reach); x <= Math.min(bw - 1, cx + reach); x++) if (look(y * bw + x)) return true;
  return false;
}

const sizeOf = (cells: number[], bw: number) => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, 0, 0];
  for (const i of cells) [x0, y0, x1, y1] = [Math.min(x0, i % bw), Math.min(y0, (i / bw) | 0), Math.max(x1, i % bw), Math.max(y1, (i / bw) | 0)];
  return Math.max(x1 - x0, y1 - y0) + 1;
};

/** Самый светлый из трёх цветов краски, каким он бывает в этих клетках чаще всего */
function levelOf(cells: number[], { width: w, height: h, data }: Raster, bw: number): number {
  const seen = new Uint32Array(256);
  let n = 0;
  for (const i of cells) for (let y = ((i / bw) | 0) * B; y < Math.min(h, ((i / bw) | 0) * B + B); y++) for (let x = (i % bw) * B; x < Math.min(w, (i % bw) * B + B); x++) {
    const p = (y * w + x) * 4;
    const top = Math.max(data[p], data[p + 1], data[p + 2]);
    if (top - Math.min(data[p], data[p + 1], data[p + 2]) > 50) { seen[top]++; n++; }
  }
  let v = 0;
  for (let left = n / 2; v < 255 && (left -= seen[v]) > 0;) v++;
  return Math.max(1, v);
}

/** Цветные клетки, собранные в пятна. reach — через сколько клеток пятно ещё считается одним */
function spotsOf(grid: Grid, reach: number): number[][] {
  const seen = grid.color.map((n) => +(n < 3));
  const out: number[][] = [];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start]) continue;
    const cells = [start];
    seen[start] = 1;
    for (let k = 0; k < cells.length; k++) around(grid, cells[k], reach, (j) => { if (!seen[j]) { seen[j] = 1; cells.push(j); } });
    out.push(cells);
  }
  return out;
}

interface Ring { x: number; y: number; r: number }
/** Круглые печати. Круг ищем по трём случайным клеткам: подпись поверх печати и строки под ней этому не мешают */
function ringsOf(groups: number[][], mm: number, bw: number): Ring[] {
  const out: Ring[] = [];
  for (const cells of groups) {
    if (cells.length < 60 || sizeOf(cells, bw) < 14 * mm) continue;
    let seed = 7;
    const pick = () => cells[(seed = (seed * 48271) % 2147483647) % cells.length];
    let best: Ring | null = null;
    for (let k = 0; k < 500; k++) {
      const ring = through(pick(), pick(), pick(), bw);
      if (!ring || ring.r < 7 * mm || ring.r > 32 * mm || (best && ring.r < best.r * 1.05)) continue;
      const parts = new Uint8Array(36);
      for (const i of cells) {
        const [dx, dy] = [(i % bw) - ring.x, ((i / bw) | 0) - ring.y];
        if (Math.abs(Math.hypot(dx, dy) - ring.r) < 0.5 * mm) parts[((Math.atan2(dy, dx) / Math.PI + 1) * 18) % 36 | 0] = 1;
      }
      // Нужен почти полный круг, самый большой: снаружи у печати обычно ещё ободок
      if (parts.reduce((s, v) => s + v, 0) >= 27) best = ring;
    }
    if (best) out.push(best);
  }
  return out;
}

function through(a: number, b: number, c: number, bw: number): Ring | null {
  const [[ax, ay], [bx, by], [cx, cy]] = [a, b, c].map((i) => [i % bw, (i / bw) | 0]);
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1) return null;
  const [p, q, s] = [ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy];
  const [x, y] = [(p * (by - cy) + q * (cy - ay) + s * (ay - by)) / d, (p * (cx - bx) + q * (ax - cx) + s * (bx - ax)) / d];
  return { x, y, r: Math.hypot(ax - x, ay - y) };
}
