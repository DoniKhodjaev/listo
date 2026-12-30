import type { Raster } from '../env';
import type { Box } from '../pdfium';
import { lined } from './bars';
import { DIM, stampOf } from './stamp';

/**
 * Бумага под стёртым словом. На снимке с тенью или зерном сплошной прямоугольник виден сразу, поэтому место слова
 * заполняем тем же листом: тень берём вокруг и между буквами, зерно с чистых мест рядом.
 */

/** Рамка слова в точках снимка и цвет его букв */
export interface Hole extends Box {
  ink?: number[];
  /** На сколько точек рамка опускается на каждую точку вправо, считая от её середины */
  lean?: number;
  /** Сколько нижних рядов рамки занимает подчёркивание, которое уходит вместе со словом */
  under?: number;
}

/** Сторона клетки, по которой меряем тень листа, в пунктах: около четверти строки */
const CELL = 2.9;
/** Какую часть рамки слова занимает по высоте клетка, если она своя у каждого размера букв */
const SHARE = 0.24;
const STEPS = 64;
/** Сжатие снимка оставляет вокруг букв слабую рябь: клетка у него в 8 точек, дальше ряби не бывает */
const RIPPLE = 8;

/** Значения по клеткам, а между их серединами — плавный переход */
export interface Field {
  cw: number;
  ch: number;
  side: number;
  /** По три числа на клетку: красный, зелёный, синий */
  v: Float32Array;
}

/** Случайные числа, одинаковые при каждом запуске: на экране и в файле лист должен выйти одним и тем же */
export function dice(seed = 1): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Где по стороне листа стоит точка: клетка слева, клетка справа и доля правой */
export function lerps(length: number, side: number, cells: number) {
  const at = new Uint16Array(length);
  const to = new Uint16Array(length);
  const part = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const p = Math.max(0, Math.min(cells - 1, (i + 0.5) / side - 0.5));
    at[i] = p;
    to[i] = Math.min(cells - 1, at[i] + 1);
    part[i] = p - at[i];
  }
  return { at, to, part };
}

/** Где одна бумага резко сменяется другой: край цветной полосы в таблице, стол под листом */
interface Seams {
  /** Клетка, на чьей бумаге стоит точка: обычно её собственная, а за краем полосы соседняя */
  home: Int32Array;
  /** Клетки, возле которых есть другая бумага */
  mixed: Uint8Array;
  /** Точки у самого края */
  edge: Uint8Array;
  /** Одна ли бумага под двумя клетками */
  alike: (a: number, b: number) => boolean;
}

/** Цвет бумаги в каждой точке. Через край полосы он не переходит. */
function spread({ cw, ch, side, v }: Field, W: number, H: number, seams: Seams | null = null): Float32Array {
  const [xs, ys] = [lerps(W, side, cw), lerps(H, side, ch)];
  const out = new Float32Array(W * H * 3);
  const row = new Float32Array(cw * 3);
  for (let y = 0, o = 0; y < H; y++) {
    const [a, b, f] = [ys.at[y] * cw * 3, ys.to[y] * cw * 3, ys.part[y]];
    for (let i = 0; i < row.length; i++) row[i] = v[a + i] + (v[b + i] - v[a + i]) * f;
    for (let x = 0; x < W; x++) {
      const [l, r, g] = [xs.at[x] * 3, xs.to[x] * 3, xs.part[x]];
      for (let c = 0; c < 3; c++) out[o++] = row[l + c] + (row[r + c] - row[l + c]) * g;
    }
  }
  if (seams) for (let y = 0, p = 0; y < H; y++) for (let x = 0, line = ((y / side) | 0) * cw; x < W; x++, p++) {
    if (!seams.mixed[line + ((x / side) | 0)]) continue;
    const own = seams.home[p];
    const sum = [0, 0, 0];
    let n = 0;
    for (const [i, f] of [[ys.at[y], 1 - ys.part[y]], [ys.to[y], ys.part[y]]]) for (const [j, g] of [[xs.at[x], 1 - xs.part[x]], [xs.to[x], xs.part[x]]]) {
      const cell = i * cw + j;
      if (!(f * g) || !seams.alike(cell, own)) continue;
      n += f * g;
      for (let c = 0; c < 3; c++) sum[c] += v[cell * 3 + c] * f * g;
    }
    for (let c = 0; c < 3; c++) out[p * 3 + c] = n ? sum[c] / n : v[own * 3 + c];
  }
  return out;
}

/** Клетки, где бумаги не видно, заполняем по соседним: сначала крупно, потом мельче */
function fill(v: Float32Array, w: Float32Array, cw: number, ch: number): void {
  if (cw * ch === 1 || w.every((x) => x >= 1)) return;
  const [hw, hh] = [Math.ceil(cw / 2), Math.ceil(ch / 2)];
  const [big, sum] = [new Float32Array(hw * hh * 3), new Float32Array(hw * hh)];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const [i, j] = [y * cw + x, (y >> 1) * hw + (x >> 1)];
    sum[j] += w[i];
    for (let c = 0; c < 3; c++) big[j * 3 + c] += v[i * 3 + c] * w[i];
  }
  for (let j = 0; j < sum.length; j++) {
    if (sum[j]) for (let c = 0; c < 3; c++) big[j * 3 + c] /= sum[j];
    sum[j] = Math.min(1, sum[j]);
  }
  fill(big, sum, hw, hh);
  const [xs, ys] = [lerps(cw, 2, hw), lerps(ch, 2, hh)];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const i = y * cw + x;
    if (w[i] >= 1) continue;
    for (let c = 0; c < 3; c++) {
      const at = (r: number, q: number) => big[(r * hw + q) * 3 + c];
      const [top, low] = [ys.at[y], ys.to[y]].map((r) => at(r, xs.at[x]) + (at(r, xs.to[x]) - at(r, xs.at[x])) * xs.part[x]);
      v[i * 3 + c] = v[i * 3 + c] * w[i] + (top + (low - top) * ys.part[y]) * (1 - w[i]);
    }
    w[i] = 1;
  }
}

/** То же рядом с краем полосы: недостающее берём у ближайших клеток, под которыми та же бумага */
function fillNear(v: Float32Array, w: Float32Array, cw: number, ch: number, alike: Seams['alike']): void {
  const [was, sure] = [v.slice(), w.slice()];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const i = y * cw + x;
    if (sure[i] >= 1) continue;
    const sum = [0, 0, 0];
    let [n, seen] = [0, 0];
    for (let r = 1; seen < 2 && r <= 16; r++) for (let q = Math.max(0, y - r); q <= Math.min(ch - 1, y + r); q++) for (let u = x - r; u <= x + r; u += Math.abs(q - y) === r ? 1 : r * 2) {
      const j = q * cw + u;
      if (u < 0 || u >= cw || !sure[j] || !alike(i, j)) continue;
      const g = sure[j] / ((q - y) ** 2 + (u - x) ** 2);
      seen += sure[j];
      n += g;
      for (let c = 0; c < 3; c++) sum[c] += was[j * 3 + c] * g;
    }
    if (n) for (let c = 0; c < 3; c++) v[i * 3 + c] = was[i * 3 + c] * sure[i] + (sum[c] / n) * (1 - sure[i]);
    w[i] = n || sure[i] ? 1 : 0;
  }
}

/** Сколько отмеченных точек в любом прямоугольнике: сумма считается сразу */
function counted(W: number, H: number, bad: (i: number) => boolean | number) {
  const sum = new Uint32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) for (let x = 0, n = 0; x < W; x++) {
    n += +bad(y * W + x);
    sum[(y + 1) * (W + 1) + x + 1] = sum[y * (W + 1) + x + 1] + n;
  }
  return (x0: number, y0: number, x1: number, y1: number) => {
    [x0, y0, x1, y1] = [Math.max(0, x0), Math.max(0, y0), Math.min(W, x1), Math.min(H, y1)];
    return sum[y1 * (W + 1) + x1] - sum[y0 * (W + 1) + x1] - sum[y1 * (W + 1) + x0] + sum[y0 * (W + 1) + x0];
  };
}

/**
 * Самая частая яркость вокруг каждой клетки. Букв в окне в полторы строки всегда меньше, чем бумаги, какой бы тёмной она ни была.
 * У края цветной полосы в окно попадают две бумаги; edged — брать ту, на которой стоит сама клетка. fat — насколько
 * яркость одной и той же бумаги гуляет, в четвёрках ступеней.
 */
function usual(light: Uint8Array, W: number, H: number, side: number, cw: number, ch: number, edged: boolean, fat = 2): Float32Array {
  const bars = new Uint16Array(cw * ch * STEPS);
  for (let y = 0, i = 0; y < H; y++) for (let x = 0, row = ((y / side) | 0) * cw; x < W; x++, i++) bars[(row + ((x / side) | 0)) * STEPS + (light[i] >> 2)]++;
  // Окно в пять клеток на пять: сдвигая его, прибавляем новый край и вычитаем старый
  const line = cw * STEPS;
  const wide = new Uint16Array(bars.length);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) for (let b = 0, i = y * line + x * STEPS; b < STEPS; b++, i++) {
    wide[i] = (x ? wide[i - STEPS] - (x > 2 ? bars[i - 3 * STEPS] : 0) : bars[i] + (cw > 1 ? bars[i + STEPS] : 0)) + (x + 2 < cw ? bars[i + 2 * STEPS] : 0);
  }
  const all = new Uint32Array(line);
  for (let y = 0; y < Math.min(2, ch); y++) for (let i = 0; i < line; i++) all[i] += wide[y * line + i];
  const out = new Float32Array(cw * ch);
  const [many, sums] = [new Float64Array(STEPS + 5), new Float64Array(STEPS + 5)];
  for (let y = 0; y < ch; y++) {
    if (y + 2 < ch) for (let i = 0, j = (y + 2) * line; i < line; i++, j++) all[i] += wide[j];
    if (y > 2) for (let i = 0, j = (y - 3) * line; i < line; i++, j++) all[i] -= wide[j];
    for (let x = 0; x < cw; x++) {
      for (let b = 0, i = x * STEPS; b < STEPS + 2; b++, i++) {
        const n = b < STEPS ? all[i] : 0;
        many[b + 3] = many[b + 2] + n;
        sums[b + 3] = sums[b + 2] + n * (b * 4 + 1.5);
      }
      let [n, at, n2, at2] = [-1, 0, 0, 0];
      for (let b = 0; b < STEPS; b++) {
        const own = many[b + 3 + fat] - many[b + 2 - fat];
        if (own > n) {
          if (b - at > 8) {
            n2 = n;
            at2 = at;
          }
          n = own;
          at = b;
        } else if (own > n2 && b - at > 8) {
          n2 = own;
          at2 = b;
        }
      }
      if (edged && n2 > many[STEPS + 2] * 0.3) {
        const near = (b: number) => {
          let k = 0;
          for (let j = Math.max(0, b - 3), i = y * line + x * STEPS; j <= Math.min(STEPS - 1, b + 3); j++) k += wide[i + j] + bars[i + j] * 3;
          return k;
        };
        if (near(at2) > near(at)) [n, at] = [n2, at2];
      }
      out[y * cw + x] = (sums[at + 3 + fat] - sums[at + 2 - fat]) / (n || 1);
    }
  }
  return out;
}

/** Разброс зерна: меряем по той стороне, где нет краски. Тёмные буквы тянут вниз, белые вверх. */
function noise(light: Uint8Array, paper: Float32Array): number {
  const sides = [new Uint32Array(256), new Uint32Array(256)];
  for (let i = 0; i < light.length; i++) {
    const d = light[i] - paper[i * 3];
    sides[+(d > 0)][Math.min(255, Math.abs(d)) | 0]++;
  }
  const far = sides.map((s) => s.reduce((n, v, i) => n + (i > 24 ? v : 0), 0));
  const calm = sides[+(far[1] <= far[0])];
  const total = calm.reduce((n, v) => n + v, 0);
  let [seen, i] = [0, 0];
  while (i < 255 && seen + calm[i] < total * 0.683) seen += calm[i++];
  return total ? i + (total * 0.683 - seen) / (calm[i] || 1) : 0;
}

/** Каким листом закрыты рамки: тень листа без зерна и точки, где его видно */
export interface Paper {
  /** Цвет листа в каждой точке, по три числа. Цветная печать или подпись поверх букв — тоже лист. */
  shade: Float32Array;
  /** Цвет самой бумаги, без печати */
  bare: Float32Array;
  /** Какую долю точки закрыла буква, стоящая на печати. Меньше нуля — печати здесь нет. Нет её нигде — null. */
  cover: Float32Array | null;
  /** Точки, где лежит краска: буквы, линейки */
  ink: Uint8Array;
  /** Черта под словами — тоже лист: 1 — сама она, 2 — буква на ней. Нет её нигде — нет и отметок. */
  bars?: Uint8Array;
  /** Та её часть, что просвечивает с оборота листа. Нет — оборот чистый или его не видно */
  shine: Uint8Array | null;
  /** Сколько краски в прямоугольнике вместе с мягкими краями вокруг него */
  bad: (x0: number, y0: number, x1: number, y1: number) => number;
  /** Разброс зерна и ширина мягкого края */
  sigma: number;
  soft: number;
  side: number;
}

/** Средняя яркость каждой клетки */
function toneOf(light: Uint8Array, W: number, H: number, side: number, cw: number, ch: number): Float32Array {
  const [sum, n] = [new Float32Array(cw * ch), new Float32Array(cw * ch)];
  for (let y = 0, p = 0; y < H; y++) for (let x = 0, row = ((y / side) | 0) * cw; x < W; x++, p++) {
    const c = row + ((x / side) | 0);
    sum[c] += light[p];
    n[c]++;
  }
  return sum.map((v, c) => v / n[c]);
}

/**
 * Жирные подчёркнутые буквы закрывают больше половины строки, и самой частой выходит их краска. Но какого она цвета, уже известно:
 * клетка, похожая на неё, а не на лист вокруг рамки, бумагой быть не может. Другое дело, если этот цвет тянется рядом сплошь
 * и дальше, чем бывает у букв: тогда слово стоит у тёмной полосы.
 */
function inkless(most: Float32Array, tone: () => Float32Array, side: number, cw: number, ch: number, { x, y, w, h, lean = 0, ink }: Hole, sure: Float32Array): void {
  if (!ink) return;
  const own = (ink[0] * 77 + ink[1] * 150 + ink[2] * 29) >> 8;
  const [left, right] = [Math.max(0, Math.floor(x / side)), Math.min(cw - 1, Math.floor((x + w) / side))];
  /** Ряды клеток, в которых в этом столбце проходят верх и низ рамки */
  const ends = (cx: number) => [y, y + h].map((v) => Math.floor((v + ((cx + 0.5) * side - x - w / 2) * lean) / side));
  const around: number[] = [];
  for (let cx = left; cx <= right; cx++) {
    const [top, low] = ends(cx);
    for (const cy of [top - 2, top - 1, low + 2, low + 3]) if (cy >= 0 && cy < ch && Math.abs(most[cy * cw + cx] - own) > 40) around.push(most[cy * cw + cx]);
  }
  if (around.length <= right - left) return;
  const gap = Math.abs(around.sort((a, b) => a - b)[around.length >> 1] - own);
  const long = Math.max(4, Math.ceil(h / side));
  const solid = (cx: number, cy: number) => {
    const v = most[cy * cw + cx];
    const like = (u: number, q: number) => u >= 0 && u < cw && q >= 0 && q < ch && Math.abs(tone()[q * cw + u] - v) < gap * 0.12;
    const run = (u: number, q: number, du: number, dq: number) => {
      let n = 0;
      while (n < long && like(u + du * n, q + dq * n)) n++;
      return n;
    };
    for (let q = cy - 2; q <= cy + 2; q++) for (let u = cx - 2; u <= cx + 2; u++) if (like(u, q) && (run(u, q, 1, 0) + run(u, q, -1, 0) > long || run(u, q, 0, 1) + run(u, q, 0, -1) > long)) return true;
    return false;
  };
  // Черта под словом в рамку не входит, но до клеток под ней дотягивается
  for (let cx = Math.max(0, left - 1); cx <= Math.min(cw - 1, right + 1); cx++) {
    const [top, low] = ends(cx);
    for (let cy = Math.max(0, top - 1); cy <= Math.min(ch - 1, low + 3); cy++) if (Math.abs(most[cy * cw + cx] - own) < gap * 0.35 && !solid(cx, cy)) sure[cy * cw + cx] = 0;
  }
}

/**
 * Штрих крупной буквы толще клетки, и самой частой внутри него выходит краска. Для таких слов меряем бумагу ещё раз, клетками
 * под размер букв и только по рамке слова: её края проходят по той же бумаге. Где видна одна краска, бумагу продолжаем от соседей.
 */
function beneath(most: Float32Array, light: Uint8Array, W: number, H: number, side: number, cw: number, ch: number, words: Hole[]): void {
  const sure = new Float32Array(most.length).fill(1);
  let tones: Float32Array | null = null;
  const tone = () => (tones ??= toneOf(light, W, H, side, cw, ch));
  for (const word of words) inkless(most, tone, side, cw, ch, word, sure);
  for (const { x, y, w, h, lean = 0 } of words) {
    const own = Math.round(Math.min(w, h) * SHARE);
    if (own < side * 1.4) continue;
    const [bw, bh] = [Math.ceil(w), Math.ceil(h)];
    const cut = new Uint8Array(bw * bh);
    const [left, top] = [Math.round(x), Math.round(y)];
    const drop = Int32Array.from({ length: bw }, (_, u) => Math.round((u + 0.5 - w / 2) * lean));
    for (let v = 0, i = 0; v < bh; v++) for (let u = 0; u < bw; u++, i++) cut[i] = light[Math.max(0, Math.min(H - 1, top + v + drop[u])) * W + Math.max(0, Math.min(W - 1, left + u))];
    const across = Math.ceil(bw / own);
    const wide = usual(cut, bw, bh, own, across, Math.ceil(bh / own), false);
    for (let cy = 0, c = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++, c++) {
      const u = ((cx + 0.5) * side - left) | 0;
      if (u < 0 || u >= bw) continue;
      const v = ((cy + 0.5) * side - top - drop[u]) | 0;
      if (v < 0 || v >= bh) continue;
      const paper = wide[((v / own) | 0) * across + ((u / own) | 0)];
      if (Math.abs(most[c] - paper) > 12 + paper * 0.15) sure[c] = 0;
    }
  }
  if (sure.every((v) => v)) return;
  const all = Float32Array.from({ length: most.length * 3 }, (_, i) => most[(i / 3) | 0] * sure[(i / 3) | 0]);
  fill(all, sure, cw, ch);
  for (let c = 0; c < most.length; c++) most[c] = all[c * 3];
}

/** Яркость точек и самая частая яркость по клеткам */
function rough(r: Raster, k: number, words: Hole[], edged = false) {
  const { width: W, height: H, data } = r;
  const side = Math.max(4, Math.round(k * CELL));
  const [cw, ch] = [Math.ceil(W / side), Math.ceil(H / side)];
  const light = new Uint8Array(W * H);
  for (let i = 0, p = 0; p < light.length; p++, i += 4) light[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  const most = usual(light, W, H, side, cw, ch, edged);
  beneath(most, light, W, H, side, cw, ch, words);
  return { side, cw, ch, light, edged, most };
}

type Rough = ReturnType<typeof rough>;

/**
 * Найти края полос до точки. Самая частая яркость меняется там, где одной бумаги в окне стало больше, чем другой, и буквы
 * сдвигают это место на клетку-другую. Сам край — та строка точек, до которой почти всё похоже на первую бумагу, а после
 * неё на вторую. Плавная тень краем не считается. step — с какой разницы бумага уже другая.
 */
function seamsOf({ side, cw, ch, light, most }: Rough, W: number, H: number, step: number): Seams | null {
  // Край между серединами соседних клеток: под клеткой и справа от неё
  const [down, right] = [new Int32Array(cw * ch), new Int32Array(cw * ch)];
  let found = false;
  /** cell — клетка по номерам вдоль и поперёк, dot — точка так же */
  const trace = (out: Int32Array, cells: number, lines: number, length: number, breadth: number, cell: (i: number, j: number) => number, dot: (v: number, u: number) => number) => {
    const like = new Float32Array(side * 4);
    for (let j = 0; j < lines; j++) for (let i = 0; i + 1 < cells; i++) {
      const [a, b] = [most[cell(i, j)], most[cell(i + 1, j)]];
      const gap = Math.abs(a - b);
      if (gap <= step) continue;
      // В плавной тени соседние клетки дальше отличаются так же, а у полосы хоть с одной стороны бумага ровная
      const calm = (m: number, v: number) => m < 0 || m >= cells || Math.abs(most[cell(m, j)] - v) < gap / 3;
      if (!calm(i - 1, a) && !calm(i + 2, b)) continue;
      const [from, to] = [Math.max(0, i - 1) * side, Math.min(length, (i + 3) * side)];
      // Прямая палочка буквы вплотную к полосе сама похожа на её край, но над буквой и под ней бумага видна
      const [u0, u1] = [Math.max(0, j - 1) * side, Math.min(breadth, (j + 2) * side)];
      let [sum, best, at] = [0, 0, from];
      for (let v = from; v < to; v++) {
        let s = 0;
        for (let u = u0; u < u1; u++) {
          const [da, db] = [Math.abs(light[dot(v, u)] - a), Math.abs(light[dot(v, u)] - b)];
          // Краска, не похожая ни на одну из двух бумаг, голоса не имеет
          if (Math.min(da, db) < gap) s += Math.max(-1, Math.min(1, (db - da) / gap));
        }
        sum += like[v - from] = s / (u1 - u0);
        if (sum > best) [best, at] = [sum, v + 1];
      }
      const near = (v: number) => (like[at - from + v] + like[at - from + v + 1]) / 2;
      if (at - from < 3 || to - at < 3 || near(-3) - near(1) < 1.1) continue;
      const last = Math.ceil(at / side - 0.5) - 1;
      for (let m = Math.max(0, i - 1); m < Math.min(cells, i + 3); m++) {
        const c = cell(m, j);
        const own = m <= last ? a : b;
        if (Math.abs(most[c] - own) > step && Math.min(Math.abs(most[c] - a), Math.abs(most[c] - b)) <= step) most[c] = own;
      }
      if (last >= 0 && last + 1 < cells) {
        out[cell(last, j)] = at;
        found = true;
      }
      i = Math.max(i, last);
    }
  };
  trace(down, ch, cw, H, W, (i, j) => i * cw + j, (v, u) => v * W + u);
  trace(right, cw, ch, W, H, (i, j) => j * cw + i, (v, u) => u * W + v);
  if (!found) return null;

  const alike = (a: number, b: number) => Math.abs(most[a] - most[b]) <= step;
  const mixed = new Uint8Array(cw * ch);
  for (let y = 0, c = 0; y < ch; y++) for (let x = 0; x < cw; x++, c++) {
    for (let q = Math.max(0, y - 1); q <= Math.min(ch - 1, y + 1); q++) for (let u = Math.max(0, x - 1); u <= Math.min(cw - 1, x + 1); u++) if (!alike(c, q * cw + u)) mixed[c] = 1;
  }
  const [home, edge] = [new Int32Array(W * H), new Uint8Array(W * H)];
  for (let y = 0, p = 0; y < H; y++) for (let x = 0, cy = (y / side) | 0; x < W; x++, p++) {
    const cx = (x / side) | 0;
    const c = cy * cw + cx;
    home[p] = c;
    if (!mixed[c]) continue;
    const [up, back] = [y < (cy + 0.5) * side, x < (cx + 0.5) * side];
    const [t, s] = [up ? (cy ? down[c - cw] : 0) : down[c], back ? (cx ? right[c - 1] : 0) : right[c]];
    if (t && up === (y < t)) home[p] = up ? c - cw : c + cw;
    else if (s && back === (x < s)) home[p] = back ? c - 1 : c + 1;
    for (const n of [x ? p - 1 : p, y ? p - W : p]) if (!alike(home[n], home[p])) edge[n] = edge[p] = 1;
  }
  return { home, mixed, edge, alike };
}

/** Цвет бумаги по клеткам: средний по точкам, где нет краски */
function shadeOf({ width: W, height: H, data }: Raster, { side, cw, ch, edged, most }: Rough, bad: (i: number, x: number, y: number) => boolean | number, seams: Seams | null = null): Field {
  const [v, n] = [new Float32Array(cw * ch * 3), new Float32Array(cw * ch)];
  for (let y = 0; y < H; y++) for (let x = 0, row = ((y / side) | 0) * cw; x < W; x++) {
    const p = y * W + x;
    if (bad(p, x, y)) continue;
    const cell = row + ((x / side) | 0);
    if (seams && !seams.alike(cell, seams.home[p])) continue;
    n[cell]++;
    for (let c = 0; c < 3; c++) v[cell * 3 + c] += data[p * 4 + c];
  }
  // Соседние клетки сглаживаем вместе: иначе в тень попало бы само зерно
  const [calm, w] = [new Float32Array(v.length), new Float32Array(n.length)];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const i = y * cw + x;
    let sum = 0;
    for (let q = Math.max(0, y - 1); q <= Math.min(ch - 1, y + 1); q++) for (let u = Math.max(0, x - 1); u <= Math.min(cw - 1, x + 1); u++) {
      if (seams ? !seams.alike(i, q * cw + u) : edged && Math.abs(most[q * cw + u] - most[i]) > 10 + most[i] * 0.12) continue;
      const g = (q === y ? 2 : 1) * (u === x ? 2 : 1);
      sum += n[q * cw + u] * g;
      for (let c = 0; c < 3; c++) calm[i * 3 + c] += v[(q * cw + u) * 3 + c] * g;
    }
    if (sum) for (let c = 0; c < 3; c++) calm[i * 3 + c] /= sum;
    w[i] = Math.min(1, sum / (side * side * 4));
  }
  if (seams) fillNear(calm, w, cw, ch, seams.alike);
  // Бумаги не видно нигде
  if (!w.some((x) => x > 0)) for (let i = 0; i < w.length; i++) calm.fill(most[i], i * 3, i * 3 + 3);
  else fill(calm, w, cw, ch);
  return { cw, ch, side, v: calm };
}

/** Тень листа наскоро, без зерна и просвета. Её хватает, чтобы понять, где на странице краска и сколько её. words — где стоят слова. */
export function shadowOf(r: Raster, k: number, words: Hole[] = []): Field {
  const own = rough(r, k, words, true);
  const { side, cw, light, most } = own;
  return shadeOf(r, own, (p, x, y) => {
    const paper = most[((y / side) | 0) * cw + ((x / side) | 0)];
    return Math.abs(light[p] - paper) > 6 + paper * 0.07;
  });
}

/** Рассмотреть лист под буквами. words — где стоят слова и какого они цвета: по ним отличаем печать. */
export function paperOf(r: Raster, k: number, words: Hole[] = []): Paper {
  const { width: W, height: H, data } = r;
  let own = rough(r, k, words);
  const { side, cw, ch, light } = own;
  const soft = Math.max(1, Math.round(k * 0.7));
  const gray = () => ({ cw, ch, side, v: Float32Array.from({ length: cw * ch * 3 }, (_, i) => own.most[(i / 3) | 0]) });
  let first = spread(gray(), W, H);
  const sigma = noise(light, first);
  // Чем чище скан, тем бледнее полосы, которые на нём видны
  const fine = sigma < 4;
  const apart = { ...own, most: fine ? usual(light, W, H, side, cw, ch, false, 1) : own.most.slice() };
  if (fine) beneath(apart.most, light, W, H, side, cw, ch, words);
  const seams = seamsOf(apart, W, H, Math.max(fine ? 8 : 12, sigma * 2.5));
  if (seams) {
    own = apart;
    first = spread(gray(), W, H, seams);
  }
  const limit = Math.min(48, Math.max(8, sigma * 3.2 + 3));
  const guess = spread(shadeOf(r, own, (p) => Math.abs(light[p] - first[p * 3]) > limit, seams), W, H, seams);
  const ink = new Uint8Array(W * H);
  for (let p = 0; p < ink.length; p++) for (let c = 0; c < 3; c++) if (Math.abs(data[p * 4 + c] - guess[p * 3 + c]) > limit * 1.25) ink[p] = 1;
  const inky = counted(W, H, seams ? (p) => ink[p] | seams.edge[p] : (p) => ink[p]);
  const bad = (x0: number, y0: number, x1: number, y1: number) => inky(x0 - soft, y0 - soft, x1 + soft, y1 + soft);
  const bare = spread(shadeOf(r, own, (_, x, y) => bad(x, y, x + 1, y + 1), seams), W, H, seams);
  const { cover, ...plain } = stampOf(r, bare, ink, soft, side, words) ?? { cover: null, shade: bare, ink };
  return lined(r, { ...plain, bare, cover, shine: shineOf(r, plain.shade, plain.ink, soft, side), bad, sigma, soft, side }, words);
}

/** Насколько краска темнее или светлее листа, 0..255 */
const depthAt = ({ data }: Raster, shade: Float32Array, p: number) => Math.min(255, Math.max(Math.abs(data[p * 4] - shade[p * 3]), Math.abs(data[p * 4 + 1] - shade[p * 3 + 1]), Math.abs(data[p * 4 + 2] - shade[p * 3 + 2])) | 0);
/** Бледнее этой доли от цвета букв бывает только их мягкий край, просвет с оборота и остатки печати */
const PALE = 0.4;

/**
 * Краска, которая просвечивает с оборота: она намного бледнее букв, и её много. Мягкие края букв тоже бледные, поэтому
 * возле самих букв её не ищем.
 */
function shineOf(r: Raster, shade: Float32Array, ink: Uint8Array, soft: number, side: number): Uint8Array | null {
  const { width: W, height: H } = r;
  const deeps = Uint8Array.from(ink, (v, p) => (v ? depthAt(r, shade, p) : 0));
  const bars = new Uint32Array(256);
  for (const d of deeps) bars[d]++;
  bars[0] = 0;
  const total = bars.reduce((n, v) => n + v, 0);
  let deep = 255;
  for (let seen = 0; deep > 0 && seen < total * 0.1; deep--) seen += bars[deep];
  let letters = 0;
  const kind = deeps.map((d) => { letters += +(d > deep * PALE); return d > deep * PALE ? 1 : 0; });
  const near = reached(kind, 1, W, H, soft + 1);
  const out = new Uint8Array(W * H);
  let pale = 0;
  for (let start = 0; start < out.length; start++) {
    if (!deeps[start] || near[start] || out[start]) continue;
    const spot = [start];
    out[start] = 1;
    for (let i = 0; i < spot.length; i++) {
      const [x, y] = [spot[i] % W, (spot[i] / W) | 0];
      for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) {
        const j = v * W + u;
        if (!deeps[j] || near[j] || out[j]) continue;
        out[j] = 1;
        spot.push(j);
      }
    }
    // Крупинки — это зерно бумаги, а не буквы
    if (spot.length < side * side * 0.25) for (const i of spot) out[i] = 2;
    else pale += spot.length;
  }
  // На чистом листе такой краски вокруг строки не бывает вовсе, а на грязной копии — меньше сотой доли от букв
  if (pale < letters * 0.02) return null;
  return out.map((v) => +(v === 1));
}

/**
 * Краска самих букв. Текст, который просвечивает с оборота листа, и остатки печати намного бледнее, и словам они не помеха.
 * frames — где стоят слова.
 */
export function lettersOf(r: Raster, { ink, shade, bare, bars: lines }: Paper, frames: Box[]): Uint8Array {
  const { width: W, height: H } = r;
  const depth = (p: number) => depthAt(r, lines?.[p] ? bare : shade, p);
  const bars = new Uint32Array(256);
  let n = 0;
  for (const f of frames) for (let y = Math.max(0, Math.round(f.y)); y < Math.min(H, f.y + f.h); y++) for (let x = Math.max(0, Math.round(f.x)); x < Math.min(W, f.x + f.w); x++) if (ink[y * W + x]) {
    bars[depth(y * W + x)]++;
    n++;
  }
  // Середина штриха темнее мягких краёв, по ней и судим
  let deep = 255;
  for (let seen = 0; deep > 0 && seen < n * 0.2; deep--) seen += bars[deep];
  return Uint8Array.from(ink, (v, p) => (v && depth(p) > deep * PALE ? 1 : 0));
}

/** Слово в своей рамке: что с листа стереть, а что в неё только заходит */
export interface Stain extends Box {
  /** Рамка в целых точках. Само пятно бывает чуть шире: в него попадают хвосты букв, которые из рамки торчат. */
  box: Box;
  /** Какую долю точки заменить бумагой */
  part: Float32Array;
  /** Как близко краска самого слова: 1 — она сама и её мягкий край, 0,5 — следующая точка */
  own: Float32Array;
  /** Рамку можно закрыть целиком: чужого в ней нет, и своё из неё не торчит */
  plain: boolean;
}

/** Разобрать краску в рамке: хвосты букв соседних строк, линейки и печать остаются на листе, свои буквы уходят целиком */
export function stainOf(r: Raster, paper: Paper, h: Hole): Stain {
  const [W, H] = [r.width, r.height];
  const { ink, shine, shade, cover, bars, bad, soft } = paper;
  /** Лежит ли здесь краска. Черта под словом — это лист. */
  const inky = (x: number, y: number) => (bars?.[y * W + x] ? bars[y * W + x] > 1 : ink[y * W + x] > 0);
  const [bx, by] = [Math.max(0, Math.floor(h.x)), Math.max(0, Math.floor(h.y))];
  const box = { x: bx, y: by, w: Math.max(0, Math.min(W, Math.ceil(h.x + h.w)) - bx), h: Math.max(0, Math.min(H, Math.ceil(h.y + h.h)) - by) };
  const { lean = 0, under = 0 } = h;
  const [mx, my] = [0.3, 0.4].map((f) => Math.max(RIPPLE + soft + 3, Math.ceil(box.h * f)));
  const slide = Math.ceil((Math.abs(lean) * box.w) / 2);
  // Слово может оказаться и за краем куска: тогда разбирать нечего
  const [x0, y0] = [Math.min(W, Math.max(0, bx - mx)), Math.min(H, Math.max(0, by - my - slide))];
  const [w, tall] = [Math.max(0, Math.min(W, bx + box.w + mx) - x0), Math.max(0, Math.min(H, by + box.h + my + slide) - y0)];
  /** На сколько точек рамка в этом столбце ниже, чем посередине */
  const drop = Array.from({ length: w }, (_, x) => Math.round((x + x0 + 0.5 - h.x - h.w / 2) * lean));
  const inside = (x: number, y: number) => x + x0 >= bx && x + x0 < bx + box.w && y + y0 - drop[x] >= by && y + y0 - drop[x] < by + box.h;
  /** Обойти все точки рамки */
  const each = (fn: (x: number, y: number) => void) => {
    for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) {
      const v = y + drop[x - x0];
      if (v >= 0 && v < H) fn(x, v);
    }
  };

  /** Насколько точка темнее или светлее бумаги */
  const depth = (x: number, y: number) => Math.abs(r.data[(y * W + x) * 4 + 1] - shade[(y * W + x) * 3 + 1]);
  let deep = 0;
  each((x, y) => { deep = Math.max(deep, depth(x, y)); });

  /** Уходит ли полоса из рамки вверх и вниз. В крайней строке таблицы идти ей некуда: там она упирается в линейку поперёк. */
  const ruled = (spot: number[], from: number, to: number) => {
    const [over, under] = [new Set<number>(), new Set<number>()];
    let [up, down] = [false, false];
    for (const i of spot) {
      const [x, y] = [i % w, (i / w) | 0];
      const level = y + y0 - drop[x] - by;
      const far = level < 0 ? -level : level - box.h + 1;
      if (far <= 0) continue;
      if (bars?.[(y + y0) * W + x + x0]) [up, down] = [up || level < 0, down || level > 0];
      if (far < box.h * 0.25 && y && y < tall - 1) (level < 0 ? over : under).add(x);
      else if (x >= from && x <= to) [up, down] = [up || level < 0, down || level > 0];
    }
    return (up || over.size > box.h * 0.5) && (down || under.size > box.h * 0.5);
  };

  // 1 — своя краска, 2 — чужая
  const kind = new Uint8Array(w * tall);
  const seen = new Uint8Array(w * tall);
  let plain = !slide;
  // То, что просвечивает с оборота, остаётся на листе. Но бывает и так, что бледное — само слово.
  let [pale, dark] = [0, 0];
  if (shine) each((x, y) => { if (ink[y * W + x]) shine[y * W + x] ? pale++ : dark++; });
  const through = pale && dark > pale * 0.5 ? kind.map((_, i) => shine![((i / w) | 0) * W + y0 * W + x0 + (i % w)]) : null;
  if (through) for (let i = 0; i < kind.length; i++) if (through[i]) [kind[i], seen[i], plain] = [2, 1, false];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || !inky(x0 + (start % w), y0 + ((start / w) | 0))) continue;
    const spot = [start];
    seen[start] = 1;
    let [within, edge, hung] = [0, false, false];
    let [left, right, top, low] = [w, -1, tall, -1];
    for (let i = 0; i < spot.length; i++) {
      const [x, y] = [spot[i] % w, (spot[i] / w) | 0];
      if (inside(x, y)) {
        within++;
        [left, right, top, low] = [Math.min(left, x), Math.max(right, x), Math.min(top, y - drop[x]), Math.max(low, y - drop[x])];
      } else hung ||= !!bars?.[(y + y0) * W + x + x0];
      edge ||= !x || !y || x === w - 1 || y === tall - 1;
      for (let v = Math.max(0, y - 1); v <= Math.min(tall - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
        const j = v * w + u;
        if (seen[j] || !inky(u + x0, v + y0)) continue;
        seen[j] = 1;
        spot.push(j);
      }
    }
    if (!within) {
      // Бледные крупинки рядом с буквами — тоже рябь
      const faint = spot.length < 16 && spot.every((i) => depth(x0 + (i % w), y0 + ((i / w) | 0)) < deep * 0.3);
      if (!faint) for (const i of spot) kind[i] = 2;
      continue;
    }
    const out = spot.length - within;
    // Рамка кончается перед чертой, а хвосты букв идут дальше сквозь неё
    const tail = hung && !edge;
    // Чужая краска лежит в основном снаружи и заходит в рамку только с краю
    const [t, b, l, n] = [by - y0 + box.h * 0.3, by - y0 + box.h * 0.7, bx - x0 + box.h * 0.12, bx - x0 + box.w - 1 - box.h * 0.12];
    // Линейка таблицы проходит рамку насквозь, где бы в ней ни стояла
    const across = top <= by - y0 + 1 && low >= by - y0 + box.h - 2 && right - left < box.h * (0.3 + Math.abs(lean));
    const alien = (across && ruled(spot, left - 3, right + 3)) || (!tail && out > within * 0.5 && (low < t || top > b || right < l || left > n));
    if (alien) plain = false;
    // Слиплась с соседней строкой или с линейкой: убираем только то, что в рамке
    const whole = tail || (!edge && out < within);
    for (const i of spot) {
      const [x, y] = [i % w, (i / w) | 0];
      // Подчёркивание тянется и под соседние слова, но под этим словом оно его
      if (inside(x, y) && (!alien || y + y0 - drop[x] >= by + box.h - under)) kind[i] = 1;
      else if (alien) kind[i] = 2;
      else [kind[i], plain] = [whole ? 1 : 2, false];
    }
  }

  const [mine, others] = [reached(kind, 1, w, tall, RIPPLE + soft), reached(kind, 2, w, tall, soft + 1)];
  const [part, own] = [new Float32Array(w * tall), new Float32Array(w * tall)];
  for (let y = 0, i = 0; y < tall; y++) for (let x = 0; x < w; x++, i++) {
    const near = mine[i] || Infinity;
    // Печать без букв остаётся как есть
    if (cover?.[(y + y0) * W + x + x0] === 0) {
      own[i] = near > soft + 2 ? 0 : 1;
      continue;
    }
    // Бледная строка с оборота возле стёртой буквы не обрывается, а сходит на нет
    if (through?.[i]) part[i] = Math.max(0, (soft + 5 - near) / 4);
    if (kind[i] === 2 || (others[i] && others[i] <= soft + 1 && !(mine[i] && mine[i] <= 2))) continue;
    own[i] = near > soft + 2 ? 0 : near <= soft + 1 ? 1 : 0.5;
    // Рябь вокруг букв уходит вместе с ними, а дальше новый лист плавно переходит в прежний
    const halo = Math.min(1, (RIPPLE + soft + 2 - near) / 4);
    if (!inside(x, y)) part[i] = Math.max(0, halo);
    else {
      const level = y + y0 - drop[x];
      const rim = Math.min(x + x0 - bx, level - by, bx + box.w - 1 - x - x0, by + box.h - 1 - level);
      part[i] = rim < soft && !bad(x + x0, y + y0, x + x0 + 1, y + y0 + 1) ? Math.max(halo, (rim + 1) / (soft + 1)) : 1;
    }
  }
  return { x: x0, y: y0, w, h: tall, box, part, own, plain };
}

/** Насколько далеко краска этого вида: 1 — на ней самой, 0 — дальше, чем просили */
function reached(kind: Uint8Array, what: number, w: number, h: number, far: number): Uint8Array {
  const out = new Uint8Array(kind.length);
  let edge: number[] = [];
  for (let i = 0; i < kind.length; i++) if (kind[i] === what) {
    out[i] = 1;
    edge.push(i);
  }
  for (let d = 2; d <= far + 1; d++) {
    const next: number[] = [];
    for (const i of edge) {
      const [x, y] = [i % w, (i / w) | 0];
      for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
        const j = v * w + u;
        if (out[j]) continue;
        out[j] = d;
        next.push(j);
      }
    }
    edge = next;
  }
  return out;
}

/** Ровный лист: ни тени, ни зерна, ни ряби от сжатия. Такое место закрывает прямоугольник одного цвета, он легче картинки. */
export function flatOf(r: Raster, { shade, bars, bad, side }: Paper, { box: h, plain }: Stain): number[] | null {
  if (!plain) return null;
  const [x0, y0, x1, y1] = [Math.max(0, h.x - side), Math.max(0, h.y - side), Math.min(r.width, h.x + h.w + side), Math.min(r.height, h.y + h.h + side)];
  const [low, high, sum] = [[255, 255, 255], [0, 0, 0], [0, 0, 0]];
  let [n, off, count, wavy] = [0, 0, 0, 0];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const p = y * r.width + x;
    // Черта под словом в рамку не попала
    if (bars?.[p]) continue;
    for (let c = 0; c < 3; c++) {
      const v = shade[p * 3 + c];
      [low[c], high[c], sum[c]] = [Math.min(low[c], v), Math.max(high[c], v), sum[c] + v];
    }
    n++;
    if (bad(x, y, x + 1, y + 1)) continue;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(r.data[p * 4 + c] - shade[p * 3 + c]);
      off += d;
      wavy += +(d > 2.5);
    }
    count += 3;
  }
  return n && high.every((v, c) => v - low[c] < 2.5) && off < count * 0.7 && wavy < count * 0.002 ? sum.map((v) => v / n) : null;
}

/** Откуда брать зерно: чистые окна листа, а если таких нет, похожее зерно, сделанное заново. at — сколько его в точке: доля от цвета бумаги, ведь на тёмной зерно слабее */
function grainOf(r: Raster, { shade, bad, sigma, side }: Paper, stains: Stain[]): { win: number; lap: number; spots: [number, number][]; at: (x: number, y: number, c: number) => number } {
  const { width: W, height: H, data } = r;
  const taken = new Uint8Array(W * H);
  for (const s of stains) for (let y = 0, i = 0; y < s.h; y++) for (let x = 0; x < s.w; x++, i++) if (s.part[i]) taken[(s.y + y) * W + s.x + x] = 1;
  const busy = counted(W, H, (i) => taken[i]);
  // Сначала ищем окна подальше от букв, где нет и ряби вокруг них
  for (const far of [RIPPLE, 0]) for (const step of [side, Math.max(3, side >> 1)]) {
    const lap = Math.max(1, step >> 2);
    const win = step + lap * 2;
    const spots: [number, number][] = [];
    for (let y = 0; y + win <= H; y += Math.max(1, step >> 1)) for (let x = 0; x + win <= W; x += Math.max(1, step >> 1)) if (!bad(x - far, y - far, x + win + far, y + win + far) && !busy(x, y, x + win, y + win)) spots.push([x, y]);
    if (spots.length >= 8) return { win, lap, spots, at: (x, y, c) => (data[(y * W + x) * 4 + c] - shade[(y * W + x) * 3 + c]) / Math.max(DIM, shade[(y * W + x) * 3 + c]) };
  }
  const next = dice(3);
  const own = 64;
  const part = sigma / Math.max(DIM, shade.reduce((n, v) => n + v, 0) / shade.length);
  const raw = Float32Array.from({ length: own * own }, () => (next() + next() + next() + next() - 2) * 1.73 * part);
  const lap = Math.max(1, side >> 2);
  const win = side + lap * 2;
  const spots = Array.from({ length: 64 }, (): [number, number] => [(next() * (own - win)) | 0, (next() * (own - win)) | 0]);
  return { win, lap, spots, at: (x, y) => (raw[y * own + x] + raw[y * own + ((x + 1) % own)]) * 0.707 };
}

/** Окна, где бумага того же цвета, что под пятном: у цветной полосы и у белого листа зерно разное. Если таких мало, подойдут любые */
function kindred({ shade }: Paper, W: number, s: Stain, spots: [number, number][], win: number): [number, number][] {
  const [tone, half] = [[0, 0, 0], win >> 1];
  let n = 0;
  for (let i = 0; i < s.part.length; i++) if (s.part[i]) {
    const p = (s.y + ((i / s.w) | 0)) * W + s.x + (i % s.w);
    for (let c = 0; c < 3; c++) tone[c] += shade[p * 3 + c];
    n++;
  }
  const own = spots.filter(([x, y]) => tone.every((v, c) => Math.abs(shade[((y + half) * W + x + half) * 3 + c] - v / n) < 30));
  return own.length < 8 ? spots : own;
}

/** Убрать с листа пятна и оставить под ними бумагу с той же тенью и тем же зерном */
export function clear(r: Raster, paper: Paper, stains: Stain[]): void {
  const { width: W, height: H, data } = r;
  const { shade } = paper;
  const { win, lap, spots, at } = grainOf(r, paper, stains);
  const step = win - lap * 2;
  // Соседние куски зерна переходят друг в друга так, чтобы сумма квадратов долей была единицей: тогда разброс не падает
  const ramp = Float32Array.from({ length: win }, (_, i) => {
    const edge = Math.min(i, win - 1 - i);
    return edge < lap * 2 ? Math.sin((Math.PI / 2) * ((edge + 0.5) / (lap * 2))) : 1;
  });
  const next = dice(W * 31 + H);
  for (const h of stains) {
    const own = kindred(paper, W, h, spots, win);
    const grain = new Float32Array(h.w * h.h * 3);
    for (let ty = -lap; ty < h.h; ty += step) for (let tx = -lap; tx < h.w; tx += step) {
      const [sx, sy] = own[(next() * own.length) | 0];
      const [fx, fy] = [next() < 0.5, next() < 0.5];
      for (let v = Math.max(0, -ty); v < win && ty + v < h.h; v++) for (let u = Math.max(0, -tx); u < win && tx + u < h.w; u++) {
        const part = ramp[u] * ramp[v];
        for (let c = 0; c < 3; c++) grain[((ty + v) * h.w + tx + u) * 3 + c] += at(sx + (fx ? win - 1 - u : u), sy + (fy ? win - 1 - v : v), c) * part;
      }
    }
    for (let y = 0, i = 0; y < h.h; y++) for (let x = 0; x < h.w; x++, i++) {
      const part = h.part[i];
      if (!part) continue;
      const p = (h.y + y) * W + h.x + x;
      for (let c = 0; c < 3; c++) data[p * 4 + c] = data[p * 4 + c] * (1 - part) + (shade[p * 3 + c] + grain[i * 3 + c] * Math.max(DIM, shade[p * 3 + c])) * part;
    }
  }
}
