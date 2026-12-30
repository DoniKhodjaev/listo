import type { Raster } from '../env';
import type { Box } from '../pdfium';
import { lerps, shadowOf } from './paper';

/**
 * Лист при ровном свете. На фото одна и та же бумага слева светлая, а справа тёмная, поэтому краску меряем не яркостью,
 * а тем, какую долю света она забрала у бумаги вокруг себя.
 */
export interface Even {
  /** Точек на пункт */
  k: number;
  shot: Raster;
  /** Больше нуля — темнее бумаги: 1 — света не осталось. Меньше нуля — светлее, как белые буквы на тёмной полосе: −1 — совсем белое. */
  depth: Float32Array;
  /** Краска заметного цвета: печать, подпись ручкой, маркер — вместе с её бледной каймой */
  tinted: Uint8Array;
  /** Цвет бумаги в точке */
  paper: (x: number, y: number) => number[];
}

/** Во сколько раз уменьшаем снимок, чтобы найти тень: она меняется медленно */
const LESS = 3;
/** Насколько по-разному цветная краска забирает красный, зелёный и синий свет: сама и у края, где она смешана с бумагой */
const TINT = 0.22;
const EDGE = 0.07;

function smaller({ width: W, height: H, data }: Raster): Raster {
  const [w, h] = [Math.max(1, Math.floor(W / LESS)), Math.max(1, Math.floor(H / LESS))];
  const out = new Uint8ClampedArray(w * h * 4);
  const sum = new Uint32Array(w * 3);
  for (let y = 0; y < h; y++) {
    sum.fill(0);
    for (let v = 0; v < LESS; v++) for (let x = 0, i = Math.min(H - 1, y * LESS + v) * W * 4, j = 0; x < w; x++, j += 3) for (let u = 0; u < LESS; u++, i += 4) {
      sum[j] += data[i];
      sum[j + 1] += data[i + 1];
      sum[j + 2] += data[i + 2];
    }
    for (let x = 0, j = 0, o = y * w * 4; x < w; x++, j += 3, o += 4) for (let c = 0; c < 3; c++) out[o + c] = sum[j + c] / (LESS * LESS);
  }
  return { width: w, height: h, data: out };
}

/** Какую долю света бумаги забрала краска, а если точка светлее бумаги — насколько она приблизилась к белой */
const taken = (v: number, paper: number) => (paper - v) / (v <= paper ? (paper > 4 ? paper : 4) : paper > 127.5 ? paper : 255 - paper);

/** words — где на листе стоят слова, в пунктах: по их размеру видно, какой толщины бывают буквы */
export function evened(shot: Raster, k: number, words: Slab[] = []): Even {
  const { width: W, height: H, data } = shot;
  const less = k / LESS;
  const { cw, ch, side, v } = shadowOf(smaller(shot), less, words.map(({ x, y, w, h, lean }) => ({ x: x * less, y: y * less, w: w * less, h: h * less, lean })));
  const [xs, ys] = [lerps(W, side * LESS, cw), lerps(H, side * LESS, ch)];
  const [depth, tinted, hue] = [new Float32Array(W * H), new Uint8Array(W * H), new Uint8Array(W * H)];
  let edge: number[] = [];
  const row = new Float32Array(cw * 3);
  for (let y = 0, p = 0, i = 0; y < H; y++) {
    const [a, b, g] = [ys.at[y] * cw * 3, ys.to[y] * cw * 3, ys.part[y]];
    for (let j = 0; j < row.length; j++) row[j] = v[a + j] + (v[b + j] - v[a + j]) * g;
    for (let x = 0; x < W; x++, p++, i += 4) {
      const l = xs.at[x] * 3;
      const r = xs.to[x] * 3;
      const f = xs.part[x];
      const red = taken(data[i], row[l] + (row[r] - row[l]) * f);
      const green = taken(data[i + 1], row[l + 1] + (row[r + 1] - row[l + 1]) * f);
      const blue = taken(data[i + 2], row[l + 2] + (row[r + 2] - row[l + 2]) * f);
      const all = red * 0.3 + green * 0.59 + blue * 0.11;
      depth[p] = all;
      const most = red > green ? (red > blue ? red : blue) : green > blue ? green : blue;
      const far = most - (red < green ? (red < blue ? red : blue) : green < blue ? green : blue);
      if (far > EDGE && far > most * 0.3) {
        hue[p] = 1;
        if (far > TINT && (all > 0.15 || all < -0.15)) edge.push(p);
      }
    }
  }
  for (const p of edge) tinted[p] = 1;
  for (let step = 0; step < 2; step++) {
    const next: number[] = [];
    for (const p of edge) for (const q of [p - 1, p + 1, p - W, p + W]) if (hue[q] && !tinted[q]) {
      tinted[q] = 1;
      next.push(q);
    }
    edge = next;
  }
  return {
    k, shot, depth, tinted,
    paper: (x, y) => {
      const [u, w] = [Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(H - 1, y))];
      const across = (j: number, c: number) => v[(j * cw + xs.at[u]) * 3 + c] + (v[(j * cw + xs.to[u]) * 3 + c] - v[(j * cw + xs.at[u]) * 3 + c]) * xs.part[u];
      return [0, 1, 2].map((c) => across(ys.at[w], c) + (across(ys.to[w], c) - across(ys.at[w], c)) * ys.part[w]);
    },
  };
}

/** Кусок листа под строкой. На криво снятом листе он опускается к правому краю: lean — на какую долю своей ширины. */
export interface Slab extends Box {
  lean?: number;
}

/** Насколько точка в столбце x ниже, чем если бы строка лежала ровно */
export const sunk = ({ x, w, lean }: Pick<Slab, 'x' | 'w' | 'lean'>, k: number) => (lean ? (at: number) => Math.round((at - (x + w / 2) * k) * lean) : () => 0);

/** Краска кусков листа */
export interface Inks {
  /** Цвет букв и бумаги, какими они видны на снимке */
  ink: number[];
  paper: number[];
  /** Цвет букв, каким он был бы на белом листе при ровном свете */
  clear: number[];
  /** Буквы светлее бумаги */
  light: boolean;
  /** Насколько краска темнее или светлее бумаги */
  deep: number;
  /** Насколько закрашена точка, от 0 до 1 */
  tint: (x: number, y: number) => number;
}

/** Слабее этого бывает только шум бумаги */
const FAINT = 0.07;
/** Насколько оттенок двух красок должен расходиться, чтобы это были разные краски */
export const FOREIGN = 0.14;

/**
 * Напечатано ли слово другой краской, чем вся строка: синяя ссылка, красная сумма. Печать поверх чёрного слова его цвета
 * не меняет: под ней видны и чёрные буквы.
 */
export function hued({ shot: { width: W, height: H }, depth, tinted, k }: Even, own: Inks, row: Inks, b: Slab): boolean {
  const [e, f] = [own, row].map(({ clear }) => clear.map((v) => 1 - v / 255));
  const [em, fm] = [e, f].map((v) => (v[0] + v[1] + v[2]) / 3);
  if (own.light || row.light || em < 0.04 || fm < 0.04 || e.every((v, c) => Math.abs(v - em - ((f[c] - fm) * em) / fm) <= FOREIGN)) return false;
  const low = sunk(b, k);
  let [same, all] = [0, 0];
  const colored = Math.max(...e) - Math.min(...e) > FOREIGN;
  for (let x = Math.max(0, Math.round(b.x * k)); x < Math.min(W, (b.x + b.w) * k); x++) for (let y = Math.max(0, Math.round(b.y * k) + low(x)); y < Math.min(H, (b.y + b.h) * k + low(x)); y++) {
    const p = y * W + x;
    if (depth[p] < own.deep * 0.5) continue;
    all++;
    same += +(tinted[p] > 0 === colored);
  }
  return same > all * 0.85;
}

/** Какой краской написано в рамках: берём самую далёкую от бумаги сороковую часть точек, у краёв букв цвет уже смешан */
export function inksOf({ shot: { width: W, height: H, data }, depth, k, paper }: Even, boxes: Slab[]): Inks | null {
  const [dark, pale] = [new Uint32Array(101), new Uint32Array(101)];
  let total = 0;
  const each = (fn: (p: number) => void) => {
    for (const b of boxes) {
      const low = sunk(b, k);
      for (let x = Math.max(0, Math.round(b.x * k)); x < Math.min(W, (b.x + b.w) * k); x++) {
        for (let y = Math.max(0, Math.round(b.y * k) + low(x)); y < Math.min(H, (b.y + b.h) * k + low(x)); y++) fn(y * W + x);
      }
    }
  };
  each((p) => {
    const d = depth[p];
    if (d > 0) dark[(d * 100) | 0]++;
    else pale[(d * -100) | 0]++;
    total++;
  });
  if (!total) return null;
  const edge = (bars: Uint32Array) => {
    let [i, seen] = [100, 0];
    while (i > 0 && (seen += bars[i]) < total / 40) i--;
    return (i + 0.5) / 100;
  };
  const [d, l] = [edge(dark), edge(pale)];
  const light = l > d;
  const least = Math.max(light ? l : d, 0.005);
  const middle = boxes.map((b) => paper(Math.round((b.x + b.w / 2) * k), Math.round((b.y + b.h / 2) * k)));
  const under = [0, 1, 2].map((c) => middle.reduce((sum, v) => sum + v[c], 0) / middle.length);
  if (least < FAINT) return { ink: [0, 0, 0], clear: [0, 0, 0], paper: under, light: false, deep: 1, tint: (x, y) => Math.max(0, Math.min(1, at(x, y))) };
  const [ink, clear, sum] = [[0, 0, 0], [0, 0, 0], { n: 0, deep: 0 }];
  each((p) => {
    const own = light ? -depth[p] : depth[p];
    if (own < least) return;
    const base = paper(p % W, (p / W) | 0);
    for (let c = 0; c < 3; c++) {
      ink[c] += data[p * 4 + c];
      clear[c] += data[p * 4 + c] / Math.max(4, base[c]);
    }
    sum.n++;
    sum.deep += own;
  });
  const [n, deep] = [sum.n || 1, sum.deep / (sum.n || 1) || 1];
  const own = ink.map((v) => v / n);
  const most = Math.max(...own, 1);
  return {
    ink: own, paper: under, light, deep,
    // У белых букв света вокруг не видно, поэтому самый яркий их цвет считаем полным
    clear: light ? own.map((v) => (v / most) * 255) : clear.map((v) => Math.min(255, (v / n) * 255)),
    tint: (x, y) => Math.max(0, Math.min(1, (light ? -at(x, y) : at(x, y)) / deep)),
  };
  function at(x: number, y: number): number {
    return depth[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))];
  }
}
