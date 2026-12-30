import type { Raster } from '../env';
import { FOREIGN } from './even';
import type { Hole } from './paper';

/**
 * Печать, подпись ручкой, цветная черта под словом. К буквам эта краска не относится, поэтому считаем её частью листа:
 * слово уходит и переезжает без неё, а новое ложится на неё так же, как на бумагу.
 */

export interface Stamp {
  /** Лист вместе с печатью, по три числа на точку */
  shade: Float32Array;
  /** Краска без печати */
  ink: Uint8Array;
  /** Какую долю точки закрыла буква, стоящая на печати. Меньше нуля — печати здесь нет. */
  cover: Float32Array;
}

/** Как далеко от слов ищем чужую краску и как далеко друг от друга бывают части одной печати, в клетках */
const [NEAR, GAP] = [4, 3];
/** Оттенок самых бледных линий печати: сам по себе и к своей густоте. Тонкая линия на снимке бледнеет, но цвет у неё тот же. */
const [PALE, HUE] = [0.05, 0.3];
/** Доля буквы, меньше которой точку считаем чистой, и та, с которой это уже сам штрих, а не его мягкий край */
const [THIN, CORE] = [0.15, 0.5];
/** Насколько густой бывает печать по сравнению с обычным своим цветом и сколько таких густот примеряем */
const [DENSE, TRIES] = [1.44, 24];
/** Направления, по которым печать видна по обе стороны штриха */
const RAYS = Array.from({ length: 12 }, (_, i) => [Math.cos((i * Math.PI) / 12), Math.sin((i * Math.PI) / 12)]);

/** Сумма по окну клеток вокруг каждой */
function around(v: Float32Array, cw: number, ch: number, reach: number, parts = 1): Float32Array {
  const [wide, out] = [new Float32Array(v.length), new Float32Array(v.length)];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) for (let u = Math.max(0, x - reach); u <= Math.min(cw - 1, x + reach); u++) for (let c = 0; c < parts; c++) wide[(y * cw + x) * parts + c] += v[(y * cw + u) * parts + c];
  for (let y = 0; y < ch; y++) for (let q = Math.max(0, y - reach); q <= Math.min(ch - 1, y + reach); q++) for (let i = 0; i < cw * parts; i++) out[y * cw * parts + i] += wide[q * cw * parts + i];
  return out;
}

/** Каким цветом напечатаны буквы возле каждой клетки: это номер ближайшего слова, -1 — слов рядом нет */
function tones(holes: Hole[], side: number, cw: number, ch: number): Int32Array {
  const [out, far] = [new Int32Array(cw * ch).fill(-1), new Float32Array(cw * ch).fill(NEAR + 1)];
  holes.forEach(({ x, y, w, h, ink, lean = 0 }, n) => {
    if (!ink) return;
    for (let u = Math.max(0, Math.floor(x / side) - NEAR); u < Math.min(cw, (x + w) / side + NEAR); u++) {
      const drop = Math.max(-w, Math.min(w, (u + 0.5) * side - x - w / 2)) * lean;
      const aside = Math.max(0, x / side - u - 1, u - (x + w) / side);
      for (let v = Math.max(0, Math.floor((y + drop) / side) - NEAR); v < Math.min(ch, (y + h + drop) / side + NEAR); v++) {
        const away = aside + Math.max(0, (y + drop) / side - v - 1, v - (y + h + drop) / side);
        if (away < far[v * cw + u]) [far[v * cw + u], out[v * cw + u]] = [away, n];
      }
    }
  });
  return out;
}

/** Точки не дальше reach от отмеченных */
function grown(mark: Uint8Array, W: number, H: number, reach: number): Uint8Array {
  const [wide, out] = [new Uint8Array(mark.length), new Uint8Array(mark.length)];
  for (let p = 0; p < mark.length; p++) if (mark[p]) wide.fill(1, Math.max(p - (p % W), p - reach), Math.min(p - (p % W) + W, p + reach + 1));
  for (let p = 0; p < mark.length; p++) if (wide[p]) for (let q = Math.max(p % W, p - reach * W); q <= Math.min(p + reach * W, mark.length - 1); q += W) out[q] = 1;
  return out;
}

/**
 * Найти возле слов чужую краску и отделить от неё буквы. null — её здесь нет. bare — цвет бумаги, ink — вся краска,
 * soft — ширина её мягкого края, side — сторона клетки.
 */
export function stampOf({ width: W, height: H, data }: Raster, bare: Float32Array, ink: Uint8Array, soft: number, side: number, holes: Hole[]): Stamp | null {
  const [cw, ch] = [Math.ceil(W / side), Math.ceil(H / side)];
  const tone = tones(holes, side, cw, ch);
  const cellOf = (p: number) => (((p / W) | 0) / side | 0) * cw + ((p % W) / side | 0);
  /** Сколько света забирает краска в точке, по цветам */
  const taken = (p: number, c: number) => 1 - data[p * 4 + c] / Math.max(1, bare[p * 3 + c]);

  // Насколько далека от букв каждая чужая точка
  const [strange, faint] = [new Float32Array(W * H), new Uint8Array(W * H)];
  const [power, ones, squares, faints] = [0, 1, 2, 3].map(() => new Float32Array(cw * ch));
  for (let p = 0; p < ink.length; p++) {
    if (!ink[p]) continue;
    const cell = cellOf(p);
    if (tone[cell] < 0) continue;
    const [r, g, b] = [bare[p * 3], bare[p * 3 + 1], bare[p * 3 + 2]];
    // На тёмной плашке буквы светлые, и по долям цвета их не отличить
    if (r + g + b < 300) continue;
    const own = holes[tone[cell]].ink!;
    const [er, eg, eb] = [taken(p, 0), taken(p, 1), taken(p, 2)];
    const [fr, fg, fb] = [1 - own[0] / r, 1 - own[1] / g, 1 - own[2] / b];
    const [em, fm] = [(er + eg + eb) / 3, (fr + fg + fb) / 3];
    if (em < 0.04 || fm < 0.25) continue;
    const k = em / fm;
    // На сочной бумаге одного из цветов почти нет, и доли в нём скачут от простого шума
    const even = Math.min(1, (1.3 * Math.min(r, g, b)) / Math.max(r, g, b));
    const off = even * Math.max(Math.abs(er - em - (fr - fm) * k), Math.abs(eg - em - (fg - fm) * k), Math.abs(eb - em - (fb - fm) * k));
    if (off > PALE && off > em * HUE) {
      faint[p] = 1;
      faints[cell]++;
    }
    if (off <= FOREIGN) continue;
    strange[p] = off;
    power[cell] += off / FOREIGN - 1;
    ones[cell] += off;
    squares[cell] += off * off;
  }

  // Две-три случайные точки — это цветной шум снимка. У печати их много, и оттенок у них сильный.
  const strong = around(power, cw, ch, 3);
  /** Клетки печати от ярких к бледным */
  const cells: number[] = [];
  /** Клетка, по которой меряем цвет печати: сама она или та, от которой до неё дошли. Меньше нуля — печати здесь нет. */
  const hue = new Int32Array(cw * ch).fill(-1);
  for (let cell = 0; cell < hue.length; cell++) if (power[cell] && strong[cell] >= side * side * 0.5) {
    hue[cell] = cell;
    cells.push(cell);
  }
  if (!cells.length) return null;
  const spread = (cell: number, reach: number, fits: (n: number) => boolean) => {
    const [x, y] = [cell % cw, (cell / cw) | 0];
    for (let v = Math.max(0, y - reach); v <= Math.min(ch - 1, y + reach); v++) for (let u = Math.max(0, x - reach); u <= Math.min(cw - 1, x + reach); u++) {
      const n = v * cw + u;
      if (hue[n] >= 0 || !fits(n)) continue;
      hue[n] = hue[cell];
      cells.push(n);
    }
  };
  for (let i = 0; i < cells.length; i++) spread(cells[i], GAP, (n) => faints[n] >= side * side * 0.06);

  // Цвет печати меряем там, где она видна лучше всего: мягкий край и буквы поверх неё его меняют
  const [sum, square] = [around(ones, cw, ch, 2), around(squares, cw, ch, 2)];
  const [mass, colors, alien] = [new Float32Array(cw * ch), new Float32Array(cw * ch * 3), new Uint8Array(W * H)];
  for (let p = 0; p < alien.length; p++) {
    if (!faint[p] && !strange[p]) continue;
    const cell = cellOf(p);
    if (hue[cell] < 0) continue;
    alien[p] = 1;
    if (!strange[p] || strange[p] < (square[cell] / sum[cell]) * 0.9) continue;
    mass[cell]++;
    for (let c = 0; c < 3; c++) colors[cell * 3 + c] += taken(p, c);
  }
  const [seen, colored] = [around(mass, cw, ch, 4), around(colors, cw, ch, 4, 3)];
  for (let i = 0, n = cells.length; i < n; i++) spread(cells[i], 2, () => true);
  for (const cell of cells) if (seen[cell]) hue[cell] = cell;

  const out: Stamp = { shade: bare.slice(), ink: ink.slice(), cover: new Float32Array(W * H).fill(-1) };
  /** Какую долю точки закрыла буква. У чистой бумаги и чистой печати — ноль. */
  const letter = new Float32Array(W * H);
  /** Что было бы на листе без букв, долями от цвета бумаги */
  const under = new Float32Array(W * H * 3).fill(1);
  const inside: number[] = [];
  const core = new Uint8Array(W * H);
  /** Сама чужая краска и её мягкий край, который так бледен, что краской не посчитан */
  const edge = grown(alien, W, H, soft + 1);
  for (let p = 0; p < ink.length; p++) if (ink[p]) letter[p] = 1;

  const [clean, gap, size] = [new Float32Array(TRIES * 3), new Float32Array(TRIES * 3), new Float32Array(TRIES)];
  for (let cy = 0, cell = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++, cell++) {
    const main = hue[cell];
    if (main < 0 || !seen[main] || tone[cell] < 0) continue;
    const own = holes[tone[cell]].ink!;
    const at = (Math.min(H - 1, ((cy + 0.5) * side) | 0) * W + Math.min(W - 1, ((cx + 0.5) * side) | 0)) * 3;
    for (let s = 0; s < TRIES; s++) {
      size[s] = 0;
      for (let c = 0; c < 3; c++) {
        clean[s * 3 + c] = Math.max(0.02, 1 - (colored[main * 3 + c] / seen[main]) * ((s * DENSE) / TRIES));
        gap[s * 3 + c] = Math.min(clean[s * 3 + c], own[c] / Math.max(1, bare[at + c])) - clean[s * 3 + c];
        size[s] += gap[s * 3 + c] ** 2;
      }
    }
    for (let y = cy * side; y < Math.min(H, (cy + 1) * side); y++) for (let x = cx * side; x < Math.min(W, (cx + 1) * side); x++) {
      const p = y * W + x;
      if (!ink[p] && !edge[p]) continue;
      const [r, g, b] = [1 - taken(p, 0), 1 - taken(p, 1), 1 - taken(p, 2)];
      // Точка — это буква, сквозь мягкий край которой видна печать той или другой густоты
      let [best, most, dense] = [Infinity, 0, 0];
      for (let s = 0, i = 0; s < TRIES; s++, i += 3) {
        const [dr, dg, db] = [r - clean[i], g - clean[i + 1], b - clean[i + 2]];
        const part = size[s] ? Math.max(0, Math.min(1, (dr * gap[i] + dg * gap[i + 1] + db * gap[i + 2]) / size[s])) : 0;
        const miss = (dr - part * gap[i]) ** 2 + (dg - part * gap[i + 1]) ** 2 + (db - part * gap[i + 2]) ** 2 + s * 0.0004;
        if (miss < best) [best, most, dense] = [miss, part, s];
      }
      letter[p] = most < 0.03 ? 0 : most;
      core[p] = +(most >= CORE);
      // Ни печать, ни буква: соринка, и что с ней делать, решат без нас
      if (most < THIN && dense < 2 && !edge[p]) continue;
      inside.push(p);
      if (most < 0.9) for (let c = 0; c < 3; c++) under[p * 3 + c] = Math.max(0.02, Math.min(1, (1 - taken(p, c) - most * (clean[dense * 3 + c] + gap[dense * 3 + c])) / (1 - most)));
    }
  }

  // Мягкий край бывает только у самой буквы. Бледная точка вдали от букв — это печать: на снимке её тонкие линии теряют цвет.
  const beside = grown(core, W, H, soft + 1);
  for (const p of inside) if (!beside[p] && edge[p]) letter[p] = 0;

  const reach = Math.ceil(side * 1.6);
  const [sums, side2] = [[0, 0, 0], [0, 0]];
  /** Насколько густа печать в точке по сравнению с обычным своим цветом */
  const thick = new Float32Array(W * H);
  const dark = (p: number) => 3 - under[p * 3] - under[p * 3 + 1] - under[p * 3 + 2];
  const lay = (p: number, at: number[] | null) => {
    const main = hue[cellOf(p)];
    let [own, full] = [0, 0];
    for (let c = 0; c < 3; c++) {
      out.shade[p * 3 + c] = at ? bare[p * 3 + c] * at[c] : data[p * 4 + c];
      own += at ? 1 - at[c] : taken(p, c);
      full += colored[main * 3 + c] / seen[main];
    }
    thick[p] = own / full;
  };
  for (const p of inside) {
    const part = letter[p];
    if (part < 0.03) {
      lay(p, null);
      continue;
    }
    // Под буквой печати не видно. Продолжаем её от одного края штриха до другого, лучше всего по короткому пути.
    let total = 0;
    sums.fill(0);
    if (part > 0.5) {
      const [x, y] = [p % W, (p / W) | 0];
      for (const [dx, dy] of RAYS) {
        const ends = [-1, -1];
        for (let k = 0; k < 2; k++) for (let d = 1; d <= reach && ends[k] < 0; d++) {
          const [u, v] = [Math.round(x + dx * (k ? -d : d)), Math.round(y + dy * (k ? -d : d))];
          if (u < 0 || v < 0 || u >= W || v >= H) break;
          if (letter[v * W + u] < 0.2) [ends[k], side2[k]] = [v * W + u, d];
        }
        if (ends[0] < 0 || ends[1] < 0) continue;
        const long = side2[0] + side2[1];
        // Черта печати видна с обеих сторон буквы только вдоль самой себя, а поперёк там чистый лист
        const w = (1 + 8 * Math.min(dark(ends[0]), dark(ends[1]))) / long ** 4;
        total += w;
        for (let c = 0; c < 3; c++) sums[c] += (w * (under[ends[0] * 3 + c] * side2[1] + under[ends[1] * 3 + c] * side2[0])) / long;
      }
    }
    // Сквозь мягкий край буквы печать ещё видна, и чем он гуще, тем меньше ему веры
    const trust = total ? Math.max(0, Math.min(1, (0.8 - part) / 0.3)) : part < 0.8 ? 1 : 0;
    for (let c = 0; c < 3; c++) sums[c] = trust * under[p * 3 + c] + (1 - trust) * (total ? sums[c] / total : 1);
    lay(p, sums);
  }

  // У букв на снимке бывает голубая кайма. Под буквой это печать, только если рядом есть её густые точки, а чуть дальше — такие,
  // что с каймой не спутать.
  const mark = new Uint8Array(W * H);
  for (const p of inside) mark[p] = +(thick[p] > (letter[p] < 0.03 ? 0.15 : 0.3));
  const firm = grown(mark, W, H, soft);
  for (const p of inside) mark[p] = +(strange[p] > 0 || (faint[p] && !beside[p]));
  const close = grown(mark, W, H, Math.round(side * 1.5));
  for (const p of inside) {
    const part = letter[p];
    if (part >= 0.03 && (!firm[p] || !close[p] || thick[p] < 0.08)) {
      for (let c = 0; c < 3; c++) out.shade[p * 3 + c] = bare[p * 3 + c];
      continue;
    }
    if (part < THIN) out.ink[p] = 0;
    out.cover[p] = part < 0.03 ? 0 : part;
  }
  return out;
}

/** Темнее этого бумагу не считаем: в чистом красном нет ни зелёного, ни синего, и доля от нуля ничего бы не значила */
export const DIM = 40;
/**
 * На сколько ступеней краска меняет точку листа. part — какую долю света она забирает здесь, full — где она гуще всего.
 * На печати буква не становится чернее самой себя.
 */
export const laid = (shade: number, bare: number, part: number, full: number): number => -(shade < bare && part > 0 && full > 0 ? (part / full) * (shade - Math.min(shade, bare * (1 - full))) : part * Math.max(DIM, shade));
