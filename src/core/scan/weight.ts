import type { Face } from '../doc';
import { sunk, type Even, type Inks, type Slab } from './even';
import { traced } from './type';

/**
 * Какие слова на снимке жирные. Толщину штриха на размытом фото не измерить: соседние штрихи сливаются. Зато сколько краски
 * легло на слово целиком, размытие не меняет, а сколько её у обычных и у жирных букв, известно из шрифта.
 */

/** Площадь букв и длина их краёв */
export interface Body {
  area: number;
  edge: number;
}

const bodies = new WeakMap<Face, Map<string, Body>>();
/** Сколько краски в слове, набранном этим кеглем */
export function bodyOf(face: Face, text: string, size: number): Body {
  const known = bodies.get(face) ?? new Map<string, Body>();
  bodies.set(face, known);
  const sum = { area: 0, edge: 0 };
  for (const c of text) {
    if (!known.has(c)) known.set(c, measured(traced(face, c).loops));
    sum.area += known.get(c)!.area;
    sum.edge += known.get(c)!.edge;
  }
  return { area: sum.area * size * size, edge: sum.edge * size };
}

function measured(loops: Float64Array[]): Body {
  let [area, edge] = [0, 0];
  for (const l of loops) for (let i = 0, n = l.length; i < n; i += 2) {
    const [x, y] = [l[(i + 2) % n], l[(i + 3) % n]];
    area += (l[i] * y - x * l[i + 1]) / 2;
    edge += Math.hypot(x - l[i], y - l[i + 1]);
  }
  return { area: Math.abs(area), edge };
}

/** Сколько краски лежит в рамке, в квадратных пунктах. Печать и подпись другого цвета не считаем. */
export function massOf({ shot: { width: W, height: H, data }, depth, tinted, k }: Even, { light, clear, ink }: Inks, deep: number, b: Slab): number {
  const [x0, y0, x1, y1] = [Math.max(0, Math.round(b.x * k)), Math.max(0, Math.round(b.y * k)), Math.min(W, Math.round((b.x + b.w) * k)), Math.min(H, Math.round((b.y + b.h) * k))];
  const low = sunk(b, k);
  // Край цветной полосы в тени листа стоит грубо и задевает белые буквы на ней. Зато под ними самими видна только полоса.
  const glow = (p: number) => data[p * 4] * 0.3 + data[p * 4 + 1] * 0.59 + data[p * 4 + 2] * 0.11;
  const all = light || Math.max(...clear) - Math.min(...clear) > 60;
  const each = (fn: (p: number) => void) => {
    for (let x = x0; x < x1; x++) for (let y = Math.max(0, y0 + low(x)), end = Math.min(H, y1 + low(x)); y < end; y++) if (all || !tinted[y * W + x]) fn(y * W + x);
  };
  let [level, full] = [0, deep];
  if (light) {
    const bars = new Uint32Array(64);
    each((p) => bars[glow(p) >> 2]++);
    const wide = bars.map((_, i) => bars.slice(Math.max(0, i - 1), i + 2).reduce((sum, n) => sum + n, 0));
    level = wide.indexOf(Math.max(...wide)) * 4 + 2;
    full = ink[0] * 0.3 + ink[1] * 0.59 + ink[2] * 0.11 - level;
    if (full < 12) return 0;
  }
  // Тень найдена с точностью до ступени-двух, а бумаги в рамке впятеро больше, чем краски. Поэтому её уровень уточняем на месте.
  let [sum, count] = [0, 0];
  for (let pass = 0; pass < 3; pass++) {
    let [near, n] = [0, 0];
    [sum, count] = [0, 0];
    each((p) => {
      const d = light ? glow(p) : depth[p];
      if (Math.abs(d - level) < full * 0.3) {
        near += d;
        n++;
      }
      sum += d;
      count++;
    });
    if (pass < 2) level = n ? near / n : level;
  }
  return Math.max(0, sum - level * count) / full / (k * k);
}

/** Слово строки: сколько на нём букв и краски, сколько её было бы у обычного и у жирного и далеко ли до слова перед ним */
export interface Weighed {
  letters: number;
  mass: number;
  thin: Body;
  fat: Body;
  far?: boolean;
  /** Белые буквы на тёмной полосе. Краска расплывается не из них, а в них, поэтому толще они не бывают, только тоньше. */
  light?: boolean;
}

const middle = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;

/**
 * Обычным считаем то, как набрано большинство слов листа. На копиях краска расплывается за край буквы, на бледных снимках до него
 * не доходит, и у тонких штрихов, и у толстых на одну и ту же ширину. Начертание меняется редко, поэтому слова одной строки судим вместе.
 */
export function boldOf(rows: Weighed[][]): boolean[][] {
  const known = (w: Weighed) => w.letters > 0 && w.mass > 0 && w.thin.area > 0;
  const long = rows.flat().filter((w) => known(w) && w.letters > 2);
  const soak = middle((long.some((w) => !w.light) ? long.filter((w) => !w.light) : long).map((w) => (w.mass - w.thin.area) / w.thin.edge));
  /** 0 — обычное слово, 1 — жирное */
  const share = (w: Weighed) => {
    const [thin, fat] = [w.thin, w.fat].map(({ area, edge }) => Math.max(area * 0.3, area + (w.light ? -Math.abs(soak) : soak) * edge));
    return Math.log(w.mass / thin) / Math.max(0.1, Math.log(fat / thin));
  };
  const wide = middle(long.filter((w) => share(w) < 0.35).map((w) => Math.abs(share(w)) * Math.sqrt(w.letters))) * 1.48;
  const noise = (w: Weighed) => Math.max(0.1, wide / Math.sqrt(w.letters));
  // На мутных снимках жирное от обычного отличается меньше, чем в шрифте
  const fat = Math.min(1.6, Math.max(0.5, middle(long.filter((w) => share(w) > Math.max(0.35, noise(w) * 2.5)).map(share)) || 0.9));
  return rows.map((row) => {
    /** Цена начертаний: обычного и жирного. Чем короче слово, тем меньше оно решает. */
    const costs = row.map((w) => {
      if (!known(w)) return [0, 0];
      const own = share(w);
      const most = Math.min(8, 2 + w.letters * 0.6);
      const off = (to: number) => Math.min(most, ((own - to) / noise(w)) ** 2 / 2);
      // Краски больше, чем у жирного: чаще всего это оно и есть, а если её больше вдвое, слово чем-то накрыто
      return [off(0), own > fat ? Math.min(own < fat * 2 ? 1 : most, off(fat)) : off(fat)];
    });
    const back: number[][] = [];
    let now = [0, 0.7];
    costs.forEach((cost, i) => {
      const turn = i && !row[i].far ? 2.5 : 0.8;
      const from = [now[0] <= now[1] + turn ? 0 : 1, now[1] <= now[0] + turn ? 1 : 0];
      back.push(from);
      now = [0, 1].map((s) => now[from[s]] + (from[s] === s ? 0 : turn) + cost[s]);
    });
    const out: boolean[] = [];
    for (let i = row.length - 1, s = now[1] < now[0] ? 1 : 0; i >= 0; s = back[i--][s]) out.unshift(s === 1);
    return out;
  });
}
