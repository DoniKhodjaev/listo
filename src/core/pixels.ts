import type { Raster } from './env';

/** Обработка изображений: пустые страницы, поля, перекос скана, чистка перед OCR */

export function toGray(r: Raster): Uint8Array {
  const out = new Uint8Array(r.width * r.height);
  const d = r.data;
  for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = (d[p] * 299 + d[p + 1] * 587 + d[p + 2] * 114) / 1000;
  return out;
}

export function fromGray(g: Uint8Array, width: number, height: number): Raster {
  const data = new Uint8ClampedArray(g.length * 4);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) {
    data[p] = data[p + 1] = data[p + 2] = g[i];
    data[p + 3] = 255;
  }
  return { width, height, data };
}

/** Доля закрашенных точек без учёта полей по краю */
export function inkRatio(r: Raster, edge = 0.03, level = 215): number {
  const g = toGray(r);
  const ex = Math.floor(r.width * edge);
  const ey = Math.floor(r.height * edge);
  let ink = 0;
  let total = 0;
  for (let y = ey; y < r.height - ey; y++) {
    for (let x = ex; x < r.width - ex; x++) {
      if (g[y * r.width + x] < level) ink++;
      total++;
    }
  }
  return total ? ink / total : 0;
}

/** Рамка содержимого в пикселях или null, если лист пустой */
export function contentBounds(r: Raster, level = 235): { x: number; y: number; w: number; h: number } | null {
  const g = toGray(r);
  const cols = new Uint32Array(r.width);
  const rows = new Uint32Array(r.height);
  for (let y = 0; y < r.height; y++) {
    for (let x = 0; x < r.width; x++) {
      if (g[y * r.width + x] < level) {
        cols[x]++;
        rows[y]++;
      }
    }
  }
  const noise = 1; // одиночная соринка — не содержимое
  const first = (a: Uint32Array) => a.findIndex((v) => v > noise);
  const last = (a: Uint32Array) => a.findLastIndex((v) => v > noise);
  const x0 = first(cols);
  const y0 = first(rows);
  if (x0 < 0 || y0 < 0) return null;
  return { x: x0, y: y0, w: last(cols) - x0 + 1, h: last(rows) - y0 + 1 };
}

/**
 * Угол перекоса в градусах: ищем поворот, при котором строки текста складываются в самые резкие полосы.
 * Страница может лежать и боком, поэтому смотрим на строки во всех направлениях и берём то, где они видны лучше.
 */
export function skewAngle(r: Raster, limit = 7): number {
  const g = toGray(r);
  const { width: w, height: h } = r;
  const step = Math.max(1, Math.round(w / 900));
  const { down, right, left } = edgesOf((x, y) => g[y * w + x] < 140, w, h, step);
  let best = { angle: 0, sharp: 0 };
  for (const [pts, across, along, sign] of [[down, h, w, 1], [right, w, h, -1], [left, w, h, -1]] as const) {
    if (pts.length < 200) continue;
    const found = sharpest(pts, across, along / 2, sign, step, limit);
    if (found.sharp > best.sharp * 1.05) best = found;
  }
  return Math.abs(best.angle) < 0.05 ? 0 : best.angle;
}

/** Край букв со стороны, на которой они стоят: снизу у обычной строки, слева или справа у лежащей боком */
function edgesOf(dark: (x: number, y: number) => boolean, w: number, h: number, step: number): Record<'down' | 'right' | 'left', number[]> {
  const [down, right, left]: number[][] = [[], [], []];
  for (let y = step; y < h - step; y += step) for (let x = step; x < w - step; x += step) {
    if (!dark(x, y)) continue;
    if (!dark(x, y + step)) down.push(x, y);
    if (!dark(x + step, y)) right.push(y, x);
    if (!dark(x - step, y)) left.push(y, x);
  }
  return { down, right, left };
}

/** Лежит ли лист на боку: ноги букв стоят вдоль строки, а бока букв куда ровнее не бывают */
function sideways(dark: Uint8Array, w: number, h: number): boolean {
  const step = Math.max(1, Math.round(Math.max(w, h) / 1200));
  const { down, left } = edgesOf((x, y) => dark[y * w + x] > 0, w, h, step);
  const even = (pts: number[], across: number, along: number, sign: number) => sharpest(pts, across, along / 2, sign, step, 12).sharp * across;
  return even(down, h, w, 1) < even(left, w, h, -1) * 0.5;
}

/** Точки идут парами: вдоль строки и поперёк неё */
function sharpest(pts: number[], across: number, middle: number, sign: number, step: number, limit: number): { angle: number; sharp: number } {
  const bins = Math.ceil(across / step) + 400;
  const score = (deg: number) => {
    const t = Math.tan((deg * Math.PI) / 180) * sign;
    const h = new Float64Array(bins);
    for (let i = 0; i < pts.length; i += 2) {
      const b = Math.round((pts[i + 1] - (pts[i] - middle) * t) / step) + 200;
      if (b >= 0 && b < bins) h[b]++;
    }
    let s = 0;
    for (let i = 0; i < bins; i++) s += h[i] * h[i];
    return s;
  };
  let best = 0;
  let bestScore = score(0) * 1.02; // без явного выигрыша ничего не крутим
  for (let a = -limit; a <= limit; a += 0.5) {
    const s = score(a);
    if (s > bestScore) [best, bestScore] = [a, s];
  }
  for (const d of [0.25, 0.1, 0.05]) {
    for (const a of [best - d, best + d]) {
      const s = score(a);
      if (s > bestScore) [best, bestScore] = [a, s];
    }
  }
  return { angle: best, sharp: bestScore / (pts.length / 2) ** 2 };
}

/** Порог по местной яркости (Саувола): вытягивает бледный текст и убирает тени */
export function binarize(r: Raster, k = 0.2, windowShare = 0.03): Raster {
  const { width: w, height: h } = r;
  const g = toGray(r);
  const half = Math.max(7, Math.round(Math.max(w, h) * windowShare) >> 1);
  const W = w + 1;
  const sum = new Float64Array(W * (h + 1));
  const sq = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let s = 0;
    let q = 0;
    for (let x = 0; x < w; x++) {
      const v = g[y * w + x];
      s += v;
      q += v * v;
      sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + s;
      sq[(y + 1) * W + x + 1] = sq[y * W + x + 1] + q;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(h, y + half + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(w, x + half + 1);
      const n = (x1 - x0) * (y1 - y0);
      const s = sum[y1 * W + x1] - sum[y0 * W + x1] - sum[y1 * W + x0] + sum[y0 * W + x0];
      const q = sq[y1 * W + x1] - sq[y0 * W + x1] - sq[y1 * W + x0] + sq[y0 * W + x0];
      const mean = s / n;
      const dev = Math.sqrt(Math.max(0, q / n - mean * mean));
      out[y * w + x] = g[y * w + x] > mean * (1 + k * (dev / 128 - 1)) ? 255 : 0;
    }
  }
  return fromGray(out, w, h);
}

export interface Leader { x: number; y: number; w: number; h: number; count: number }

/**
 * Отточия в оглавлениях и бланках: ряд одинаковых точек через равные промежутки. Распознавание видит в них
 * случайные буквы и портит соседние слова, поэтому точки стираем, а где они стояли, запоминаем.
 */
export function dotLeaders(r: Raster, dpi: number): Leader[] {
  const { width: w, height: h, data } = r;
  const g = toGray(r);
  const most = Math.max(4, Math.round(dpi * 0.05));
  const dark = (i: number) => g[i] < 150;
  const seen = new Uint8Array(w * h);
  const dots: { x: number; y: number; w: number; h: number }[] = [];
  const stack: number[] = [];
  for (let start = 0; start < g.length; start++) {
    if (seen[start] || !dark(start)) continue;
    let [x0, y0, x1, y1, n] = [w, h, 0, 0, 0];
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      n++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const [a, b] = [x + dx, y + dy];
        const j = b * w + a;
        if (a >= 0 && b >= 0 && a < w && b < h && !seen[j] && dark(j)) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    const [bw, bh] = [x1 - x0 + 1, y1 - y0 + 1];
    if (bw <= most && bh <= most && bw < bh * 1.9 && bh < bw * 1.9 && n > bw * bh * 0.5) dots.push({ x: x0, y: y0, w: bw, h: bh });
  }
  dots.sort((a, b) => a.x - b.x);
  /** Пусто ли между соседними точками ряда на высоту строчных букв. Пара соринок не в счёт */
  const clear = (a: (typeof dots)[number], b: (typeof dots)[number]) => {
    const foot = Math.max(a.y + a.h, b.y + b.h);
    let ink = 0;
    for (let y = Math.max(0, foot - 4 * Math.max(a.w, a.h)); y < foot; y++) for (let x = a.x + a.w + 1; x < b.x - 1; x++) if (dark(y * w + x)) ink++;
    return ink < 3;
  };
  /**
   * Отточие ли это. Запятые в ряду чисел и крошки истёртых букв тоже стоят через равные промежутки, но между ними текст.
   * Слово, вписанное в бланк поверх точек, закрывает только часть из них: рядом остаётся чистый кусок.
   */
  const airy = (row: typeof dots) => {
    const gaps = row.slice(1).map((d, i) => clear(row[i], d));
    return gaps.filter(Boolean).length >= gaps.length * 0.8 || gaps.map((g) => (g ? '.' : ' ')).join('').includes('......');
  };
  const used = new Set<(typeof dots)[number]>();
  const out: Leader[] = [];
  for (const [i, first] of dots.entries()) {
    if (used.has(first)) continue;
    const row = [first];
    let step = 0;
    for (let j = i + 1; j < dots.length; j++) {
      const last = row.at(-1)!;
      const next = dots[j];
      const dx = next.x + next.w / 2 - last.x - last.w / 2;
      const size = Math.max(last.w, last.h);
      if (dx > (step ? step * 1.35 : size * 9) + 1) break;
      if (used.has(next) || Math.abs(next.y + next.h - last.y - last.h) > Math.max(1.5, size * 0.4) || dx < size * 1.15 || (step && dx < step * 0.7 - 1)) continue;
      if (Math.max(next.w, next.h) > size * 1.7 + 1 || Math.max(next.w, next.h) < size * 0.5 - 1) continue;
      row.push(next);
      step = (row.at(-1)!.x - first.x) / (row.length - 1);
    }
    if (row.length < 7) continue;
    // Точка в конце слова стоит рядом с отточием, но не в его ритме
    const gap = (a: number, b: number) => row[b].x + row[b].w / 2 - row[a].x - row[a].w / 2;
    const usual = row.slice(1).map((_, i) => gap(i, i + 1)).sort((a, b) => a - b)[row.length >> 1];
    const odd = (v: number) => Math.abs(v - usual) > usual * 0.12 + 1;
    while (row.length > 6 && odd(gap(0, 1))) row.shift();
    while (row.length > 6 && odd(gap(row.length - 2, row.length - 1))) row.pop();
    if (!airy(row)) continue;
    row.forEach((d) => used.add(d));
    const top = Math.min(...row.map((d) => d.y));
    const last = row.at(-1)!;
    out.push({ x: row[0].x, y: top, w: last.x + last.w - row[0].x, h: Math.max(...row.map((d) => d.y + d.h)) - top, count: row.length });
    for (const d of row) for (let y = Math.max(0, d.y - 2); y < Math.min(h, d.y + d.h + 2); y++) for (let x = Math.max(0, d.x - 2); x < Math.min(w, d.x + d.w + 2); x++) data.fill(255, (y * w + x) * 4, (y * w + x) * 4 + 3);
  }
  return out;
}

/** Тонкий прямой след вдоль строк или столбцов. Срезы лежат тройками: место вдоль следа, начало и конец поперёк */
interface Trace { from: number; last: number; a: number; b: number; cuts: number[] }

/** Следы не толще thick. Место, где след упёрся в букву или в другую линию, он перешагивает, если оно не длиннее hole */
function traces(dark: Uint8Array, along: number, across: number, at: (i: number, j: number) => number, thick: number, hole: number): Trace[] {
  const done: Trace[] = [];
  let live: Trace[] = [];
  for (let i = 0; i < along; i++) {
    const runs: [number, number][] = [];
    for (let j = 0; j < across; j++) {
      if (!dark[at(i, j)]) continue;
      const a = j;
      while (j < across && dark[at(i, j)]) j++;
      if (j - a <= thick) runs.push([a, j]);
    }
    const next: Trace[] = [];
    let k = 0;
    const begin = () => {
      const [a, b] = runs[k++];
      next.push({ from: i, last: i, a, b, cuts: [i, a, b] });
    };
    for (const t of live) {
      while (k < runs.length && runs[k][1] < t.a - 1) begin();
      if (k < runs.length && runs[k][0] <= t.b + 1) {
        [t.a, t.b] = runs[k++];
        t.last = i;
        t.cuts.push(i, t.a, t.b);
        next.push(t);
      } else (i - t.last <= hole ? next : done).push(t);
    }
    while (k < runs.length) begin();
    live = next.sort((x, y) => x.a - y.a);
  }
  return [...done, ...live];
}

/**
 * Стереть сетку таблиц, рамки и подчёркивания. С ними распознавание принимает таблицу за рисунок и почти ничего
 * в ней не читает. Линейка — длинный тонкий след без утолщений, поэтому буквы, которые её задевают, остаются.
 * keep не трогает подчёркиваний: чтение полосами само вычтет их из-под букв, и хвостики запятых останутся целы.
 */
export function eraseRules(r: Raster, dpi: number, keep = false): void {
  const { width: w, height: h, data } = r;
  const dark = darkerThanPaper(r, Math.max(16, Math.round(dpi / 6)));
  const thick = Math.max(3, Math.round(dpi * 0.045));
  const hole = thick + 4;
  const ways = [
    { bit: 1, along: w, across: h, at: (i: number, j: number) => j * w + i },
    { bit: 2, along: h, across: w, at: (i: number, j: number) => i * w + j },
  ].map((way) => ({ ...way, all: traces(dark, way.along, way.across, way.at, thick, hole).filter((t) => t.cuts.length / 3 >= (t.last - t.from + 1) * 0.85) }));
  const size = (t: Trace) => t.last - t.from + 1;
  const long = (t: Trace) => size(t) >= dpi * 0.5;
  /** Подчёркивание проходит у самых ног букв, а от линейки таблицы до строки дальше: там место для хвостов. side — с какой стороны от черты буквы */
  const hugs = ({ cuts: c }: Trace, { across, at }: (typeof ways)[0], side: 1 | -1) => {
    const rows = new Uint32Array(Math.round(dpi * 0.5));
    for (let k = 0; k < c.length; k += 3) {
      const edge = side < 0 ? c[k + 1] - 1 : c[k + 2];
      for (let d = 0, j = edge; d < rows.length && j >= 0 && j < across; d++, j += side) rows[d] += dark[at(c[k], j)];
    }
    const most = Math.max(...rows);
    const foot = rows.findIndex((n) => n > most * 0.3);
    let top = foot;
    while (top < rows.length && rows[top] > most * 0.08) top++;
    return most > c.length * 0.05 && foot < (top - foot) * 0.2;
  };
  /** Подчёркивания. Они идут вдоль строк, а какие линейки идут вдоль, зависит от того, как лежит лист. */
  const under = new Set<Trace>();
  if (keep) {
    const close = ways.map((way) => way.all.filter((t) => long(t) && (hugs(t, way, -1) || (way.bit === 2 && hugs(t, way, 1)))));
    if (close.some((list) => list.length)) {
      const text = dark.slice();
      for (const { all, at } of ways) for (const { cuts: c } of all.filter(long)) for (let k = 0; k < c.length; k += 3) for (let j = c[k + 1]; j < c[k + 2]; j++) text[at(c[k], j)] = 0;
      for (const t of close[+sideways(text, w, h)]) under.add(t);
    }
  }

  /** Пропуски в следе и места сразу за его концами */
  const holes = function* (t: Trace, along: number): Generator<[number, number, number]> {
    const { cuts: c } = t;
    for (let i = Math.max(0, t.from - hole); i < t.from; i++) yield [i, c[1], c[2]];
    for (let k = 3; k < c.length; k += 3) for (let i = c[k - 3] + 1; i < c[k]; i++) yield [i, Math.min(c[k - 2], c[k + 1]), Math.max(c[k - 1], c[k + 2])];
    for (let i = t.last + 1; i < Math.min(along, t.last + 1 + hole); i++) yield [i, t.a, t.b];
  };

  // Сначала длинные линейки, потом перегородки между ними: в клеточках для букв они короче букв
  const passes = new Uint8Array(w * h);
  const rules = ways.map(({ all, bit, along, at }) => all.filter((t) => {
    if (!long(t) || under.has(t)) return false;
    for (let k = 0; k < t.cuts.length; k += 3) for (let j = t.cuts[k + 1]; j < t.cuts[k + 2]; j++) passes[at(t.cuts[k], j)] |= bit;
    for (const [i, a, b] of holes(t, along)) for (let j = a; j < b; j++) passes[at(i, j)] |= bit;
    return true;
  }));
  ways.forEach(({ all, bit, along, at }, k) => {
    const rests = (i: number, j: number) => i >= 0 && i < along && (passes[at(i, j)] & (3 - bit)) > 0;
    const meets = (i: number, step: number, j: number) => [1, 2, 3, 4].some((d) => rests(i + step * d, j));
    rules[k].push(...all.filter((t) => !long(t) && size(t) > dpi * 0.1 && meets(t.from, -1, (t.cuts[1] + t.cuts[2]) >> 1) && meets(t.last, 1, (t.a + t.b) >> 1)));
  });

  /**
   * Закрасить поперёк линейки от a до b тем цветом, который у бумаги по обе стороны от неё. На серой шапке таблицы белая
   * полоса сама похожа на черту, и рядом с ней поиск строк теряет буквы.
   */
  const wipe = ({ along, across, at }: (typeof ways)[0], i: number, a: number, b: number) => {
    const [left, right] = [a - 4, b].map((from) => {
      let [sum, n] = [0, 0];
      for (let k = Math.max(0, i - 3); k <= Math.min(along - 1, i + 3); k += 2) for (let j = Math.max(0, from); j < Math.min(across, from + 4); j++) {
        const p = at(k, j);
        if (dark[p]) continue;
        sum += data[p * 4] * 0.299 + data[p * 4 + 1] * 0.587 + data[p * 4 + 2] * 0.114;
        n++;
      }
      return n ? sum / n : null;
    });
    const [one, two] = [left ?? right ?? 255, right ?? left ?? 255];
    for (let j = a; j < b; j++) {
      const p = at(i, j);
      dark[p] = 0;
      data.fill(one + ((two - one) * (j - a + 0.5)) / (b - a), p * 4, p * 4 + 3);
    }
  };
  // Вместе с серой каймой, иначе от линии останется её контур
  const band = (way: (typeof ways)[0], from: number, to: number) => [Math.max(0, from - 2), Math.min(way.across, to + 2)];
  ways.forEach((way, k) => {
    for (const { cuts: c } of rules[k]) for (let q = 0; q < c.length; q += 3) {
      const [a, b] = band(way, c[q + 1], c[q + 2]);
      wipe(way, c[q], a, b);
    }
  });
  // Перекрестья: то, что в пропуске не выходит за толщину линейки. Буква выходит, её не трогаем
  ways.forEach((way, k) => {
    for (const t of rules[k]) for (const [i, from, to] of holes(t, way.along)) {
      const [a, b] = band(way, from, to);
      if ((a > 0 && dark[way.at(i, a - 1)]) || (b < way.across && dark[way.at(i, b)])) continue;
      wipe(way, i, a, b);
    }
  });
}

/** Точки темнее бумаги вокруг них: бумагу меряем по светлой части каждой клетки */
function darkerThanPaper(r: Raster, cell: number): Uint8Array {
  const { width: w, height: h } = r;
  const g = toGray(r);
  const out = new Uint8Array(w * h);
  for (let y0 = 0; y0 < h; y0 += cell) for (let x0 = 0; x0 < w; x0 += cell) {
    const [x1, y1] = [Math.min(w, x0 + cell), Math.min(h, y0 + cell)];
    const hist = new Uint32Array(256);
    let n = 0;
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2, n++) hist[g[y * w + x]]++;
    let left = n * 0.25;
    let paper = 255;
    while (paper > 0 && (left -= hist[paper]) > 0) paper--;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (g[y * w + x] < paper * 0.84) out[y * w + x] = 1;
  }
  return out;
}

/** Закрасить куски белым */
export function blankOut(r: Raster, boxes: { x: number; y: number; w: number; h: number }[]): void {
  for (const b of boxes) {
    const [x0, x1] = [Math.max(0, Math.floor(b.x)), Math.min(r.width, Math.ceil(b.x + b.w))];
    for (let y = Math.max(0, Math.floor(b.y)); y < Math.min(r.height, b.y + b.h); y++) if (x1 > x0) r.data.fill(255, (y * r.width + x0) * 4, (y * r.width + x1) * 4);
  }
}

/**
 * Оставить на листе только то, что похоже на буквы: линейки таблиц и рисунки мешают найти надписи рядом с ними.
 * Вернёт false, если букв не осталось: хотя бы трёх пятен подходящего роста в ряд.
 */
export function lettersOnly(r: Raster, dpi: number): boolean {
  const { width: w, height: h } = r;
  const g = toGray(r);
  const seen = new Uint8Array(w * h);
  const [least, most] = [dpi * 0.045, dpi * 0.6];
  const found: { x: number; y: number; w: number; h: number }[] = [];
  const stack: number[] = [];
  const all: number[] = [];
  for (let start = 0; start < g.length; start++) {
    if (seen[start] || g[start] >= 150) continue;
    let [x0, y0, x1, y1] = [w, h, 0, 0];
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      all.push(i);
      const x = i % w;
      const y = (i - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < g.length && !seen[j] && g[j] < 150) {
        seen[j] = 1;
        stack.push(j);
      }
    }
    const [bw, bh] = [x1 - x0 + 1, y1 - y0 + 1];
    if (bh > least && bh < most && bw < bh * 3 && bw > bh * 0.12) found.push({ x: x0, y: y0, w: bw, h: bh });
    // Вместе с серой каймой, иначе от линии останется её контур
    if (bh >= most || bw >= most) for (const i of all) for (const j of [i, i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < g.length) r.data.fill(255, j * 4, j * 4 + 3);
    all.length = 0;
  }
  return found.some((a) => found.filter((b) => b !== a && Math.abs(a.y + a.h - b.y - b.h) < a.h * 0.3 && Math.abs(a.x - b.x) < a.h * 5 && b.h > a.h * 0.55 && b.h < a.h * 1.8).length > 1);
}

/** Выровнять освещение: фон становится белым, цвет печатей и подписей остаётся */
export function whiten(r: Raster, strength = 1): Raster {
  const { width: w, height: h, data } = r;
  const cell = Math.max(16, Math.round(Math.max(w, h) / 40));
  const cw = Math.ceil(w / cell);
  const ch = Math.ceil(h / cell);
  const bg = new Float32Array(cw * ch * 3);
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      const hist = [new Uint16Array(256), new Uint16Array(256), new Uint16Array(256)];
      let n = 0;
      for (let y = cy * cell; y < Math.min(h, (cy + 1) * cell); y += 2) {
        for (let x = cx * cell; x < Math.min(w, (cx + 1) * cell); x += 2) {
          const p = (y * w + x) * 4;
          for (let c = 0; c < 3; c++) hist[c][data[p + c]]++;
          n++;
        }
      }
      for (let c = 0; c < 3; c++) {
        let left = n * 0.15; // светлая часть клетки — это бумага
        let v = 255;
        while (v > 0 && (left -= hist[c][v]) > 0) v--;
        bg[(cy * cw + cx) * 3 + c] = Math.max(v, 60);
      }
    }
  }
  fillsAside(bg, cw, ch);
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(ch - 1, Math.max(0, y / cell - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(ch - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(cw - 1, Math.max(0, x / cell - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(cw - 1, x0 + 1);
      const tx = fx - x0;
      const p = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const a = bg[(y0 * cw + x0) * 3 + c] * (1 - tx) + bg[(y0 * cw + x1) * 3 + c] * tx;
        const b = bg[(y1 * cw + x0) * 3 + c] * (1 - tx) + bg[(y1 * cw + x1) * 3 + c] * tx;
        const v = Math.min(255, (data[p + c] * 255) / (a * (1 - ty) + b * ty));
        out[p + c] = data[p + c] + (v - data[p + c]) * strength;
      }
      out[p + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/**
 * Сплошная заливка — не бумага. Без этой проверки синий круг логотипа посветлел бы так же,
 * как тень от руки. В таких клетках освещение берём у ближайшей бумаги.
 */
function fillsAside(bg: Float32Array, cw: number, ch: number): void {
  const n = cw * ch;
  const lum = Float32Array.from({ length: n }, (_, i) => bg[i * 3] * 0.3 + bg[i * 3 + 1] * 0.59 + bg[i * 3 + 2] * 0.11);
  const sat = Float32Array.from({ length: n }, (_, i) => {
    const top = Math.max(bg[i * 3], bg[i * 3 + 1], bg[i * 3 + 2]);
    return (top - Math.min(bg[i * 3], bg[i * 3 + 1], bg[i * 3 + 2])) / top;
  });
  const best = Float32Array.from(lum).sort()[Math.floor((n - 1) * 0.9)];
  const tints = [...sat].filter((_, i) => lum[i] >= best * 0.9).sort((a, b) => a - b);
  const tint = tints[Math.floor(tints.length / 2)] ?? 0;
  const known = new Uint8Array(n);
  const around = (i: number) => [i % cw ? i - 1 : -1, i % cw < cw - 1 ? i + 1 : -1, i - cw, i + cw].filter((k) => k >= 0 && k < n);
  let front = [...lum.keys()].filter((i) => lum[i] >= best * 0.8 && Math.abs(sat[i] - tint) < 0.15);
  for (const i of front) known[i] = 1;
  // Свет меняется плавно, краска — рывком: от бумаги идём к соседям, пока разница мала
  while (front.length) {
    const next: number[] = [];
    for (const i of front) for (const k of around(i)) {
      if (known[k] || [0, 1, 2].some((c) => Math.abs(bg[k * 3 + c] / bg[i * 3 + c] - 1) > 0.14)) continue;
      known[k] = 1;
      next.push(k);
    }
    front = next;
  }
  // Тень с резким краем темнее бумаги, но того же оттенка
  for (let i = 0; i < n; i++) if (sat[i] - tint <= 0.25 && lum[i] >= best * 0.42) known[i] = 1;
  for (let left = known.indexOf(0); left >= 0; left = known.indexOf(0)) {
    const ring = [...known.keys()].filter((i) => !known[i] && around(i).some((k) => known[k]));
    if (!ring.length) return;
    const colors = ring.map((i) => {
      const near = around(i).filter((k) => known[k]);
      return [0, 1, 2].map((c) => near.reduce((v, k) => v + bg[k * 3 + c], 0) / near.length);
    });
    ring.forEach((i, r) => {
      known[i] = 1;
      bg.set(colors[r], i * 3);
    });
  }
}

/** Маленький серый отпечаток страницы для поиска одинаковых */
export function fingerprint(r: Raster, size = 24): Uint8Array {
  const g = toGray(r);
  const out = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const x0 = Math.floor((x * r.width) / size);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * r.width) / size));
      const y0 = Math.floor((y * r.height) / size);
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * r.height) / size));
      let s = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) s += g[yy * r.width + xx];
      out[y * size + x] = s / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

export function distance(a: Uint8Array, b: Uint8Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

/** Убрать светлый фон у подписи или печати: бумага станет прозрачной, чернила останутся */
export function removeBackground(r: Raster, opts: { threshold?: number; softness?: number; ink?: string } = {}): Raster {
  const threshold = opts.threshold ?? 0.62;
  const soft = Math.max(0.02, opts.softness ?? 0.18);
  const flat = whiten(r);
  const d = flat.data;
  const out = new Uint8ClampedArray(d.length);
  const ink = opts.ink ? hex(opts.ink) : null;
  for (let p = 0; p < d.length; p += 4) {
    const srcA = r.data[p + 3] / 255;
    const min = Math.min(d[p], d[p + 1], d[p + 2]) / 255;
    // Насыщенный цвет чернил темнее хотя бы в одном канале, поэтому смотрим на минимум
    let a = (threshold + soft - min) / (2 * soft);
    a = Math.max(0, Math.min(1, a)) * srcA;
    if (ink) {
      out[p] = ink[0];
      out[p + 1] = ink[1];
      out[p + 2] = ink[2];
    } else if (a > 0) {
      // Вычитаем белый, который просвечивал на полупрозрачных краях
      for (let c = 0; c < 3; c++) out[p + c] = (d[p + c] - 255 * (1 - a)) / a;
    }
    out[p + 3] = a * 255;
  }
  return { width: r.width, height: r.height, data: out };
}

/** Обрезать прозрачные поля */
export function trimAlpha(r: Raster, pad = 4): Raster {
  let x0 = r.width;
  let y0 = r.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < r.height; y++) {
    for (let x = 0; x < r.width; x++) {
      if (r.data[(y * r.width + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return r;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(r.width - 1, x1 + pad);
  y1 = Math.min(r.height - 1, y1 + pad);
  return cropRaster(r, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
}

export function cropRaster(r: Raster, x: number, y: number, w: number, h: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++) data.set(r.data.subarray(((y + row) * r.width + x) * 4, ((y + row) * r.width + x + w) * 4), row * w * 4);
  return { width: w, height: h, data };
}

export function rotateRaster(r: Raster, quarter: number): Raster {
  const q = ((quarter % 4) + 4) % 4;
  if (!q) return r;
  const W = q % 2 ? r.height : r.width;
  const H = q % 2 ? r.width : r.height;
  const src = new Uint32Array(r.data.buffer, r.data.byteOffset, r.width * r.height);
  const data = new Uint8ClampedArray(W * H * 4);
  const dst = new Uint32Array(data.buffer);
  for (let y = 0; y < r.height; y++) {
    for (let x = 0; x < r.width; x++) {
      const [dx, dy] = q === 1 ? [r.height - 1 - y, x] : q === 2 ? [r.width - 1 - x, r.height - 1 - y] : [y, r.width - 1 - x];
      dst[dy * W + dx] = src[y * r.width + x];
    }
  }
  return { width: W, height: H, data };
}

/** Зеркально: h меняет местами лево и право, v верх и низ */
export function flipRaster(r: Raster, way: 'h' | 'v'): Raster {
  const src = new Uint32Array(r.data.buffer, r.data.byteOffset, r.width * r.height);
  const data = new Uint8ClampedArray(r.data.length);
  const dst = new Uint32Array(data.buffer);
  for (let y = 0; y < r.height; y++) {
    const row = src.subarray(y * r.width, (y + 1) * r.width);
    if (way === 'v') dst.set(row, (r.height - 1 - y) * r.width);
    else for (let x = 0; x < r.width; x++) dst[y * r.width + r.width - 1 - x] = row[x];
  }
  return { ...r, data };
}

/** Картинка без одноцветных полей. Цвет поля берём из угла; если краёв нет, возвращаем всё как есть. */
export function innerBounds(r: Raster, tolerance = 18): { x: number; y: number; w: number; h: number } {
  const d = r.data;
  const near = (i: number) => (d[3] < 8 ? d[i + 3] < 8 : Math.abs(d[i] - d[0]) <= tolerance && Math.abs(d[i + 1] - d[1]) <= tolerance && Math.abs(d[i + 2] - d[2]) <= tolerance && d[i + 3] > 247);
  // Одна соринка на сотню точек края полю не мешает
  const plain = (from: number, step: number, n: number) => {
    let odd = 0;
    for (let k = 0; k < n; k++) if (!near((from + k * step) * 4) && ++odd > n / 200) return false;
    return true;
  };
  let [x0, y0, x1, y1] = [0, 0, r.width - 1, r.height - 1];
  while (y0 < y1 && plain(y0 * r.width, 1, r.width)) y0++;
  while (y1 > y0 && plain(y1 * r.width, 1, r.width)) y1--;
  while (x0 < x1 && plain(y0 * r.width + x0, r.width, y1 - y0 + 1)) x0++;
  while (x1 > x0 && plain(y0 * r.width + x1, r.width, y1 - y0 + 1)) x1--;
  return x1 - x0 < 2 || y1 - y0 < 2 ? { x: 0, y: 0, w: r.width, h: r.height } : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Серая копия, повёрнутая по часовой на несколько градусов вокруг середины. Уголки заполняет белым. */
export function tiltedGray(r: Raster, degrees: number): Raster {
  const { width: w, height: h, data } = r;
  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = data[p] * 0.3 + data[p + 1] * 0.59 + data[p + 2] * 0.11;
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const out = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = (x - w / 2) * cos + (y - h / 2) * sin + w / 2;
      const sy = -(x - w / 2) * sin + (y - h / 2) * cos + h / 2;
      const ix = Math.floor(sx);
      const iy = Math.floor(sy);
      if (ix < 0 || iy < 0 || ix >= w - 1 || iy >= h - 1) continue;
      const fx = sx - ix;
      const fy = sy - iy;
      const at = iy * w + ix;
      const v = (gray[at] * (1 - fx) + gray[at + 1] * fx) * (1 - fy) + (gray[at + w] * (1 - fx) + gray[at + w + 1] * fx) * fy;
      const p = (y * w + x) * 4;
      out[p] = out[p + 1] = out[p + 2] = v;
    }
  }
  return { width: w, height: h, data: out };
}

/** «Прошёл через сканер»: лёгкий перекос, шум, серая бумага */
export function scanLook(r: Raster, opts: { angle: number; noise: number; gray: boolean; blur: number; contrast: number; seed: number }): Raster {
  const { width: w, height: h } = r;
  const out = new Uint8ClampedArray(r.data.length);
  const rad = (opts.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let seed = opts.seed || 1;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const paper = 247;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = (x - w / 2) * cos + (y - h / 2) * sin + w / 2;
      const sy = -(x - w / 2) * sin + (y - h / 2) * cos + h / 2;
      const p = (y * w + x) * 4;
      const n = (rnd() + rnd() - 1) * opts.noise;
      const shade = paper - 6 * Math.pow(Math.abs(x / w - 0.5) * 2, 4);
      let c0 = shade;
      let c1 = shade;
      let c2 = shade - 1;
      if (sx >= 0 && sy >= 0 && sx < w - 1 && sy < h - 1) {
        const ix = Math.floor(sx);
        const iy = Math.floor(sy);
        // Чуть размываем выборку: стекло сканера никогда не бывает идеально резким
        const fx = (sx - ix) * (1 - opts.blur) + 0.5 * opts.blur;
        const fy = (sy - iy) * (1 - opts.blur) + 0.5 * opts.blur;
        const q = (iy * w + ix) * 4;
        const mix = (c: number) =>
          (r.data[q + c] * (1 - fx) + r.data[q + 4 + c] * fx) * (1 - fy) + (r.data[q + w * 4 + c] * (1 - fx) + r.data[q + w * 4 + 4 + c] * fx) * fy;
        const k = shade / 255;
        c0 = mix(0) * k;
        c1 = mix(1) * k;
        c2 = mix(2) * k;
      }
      if (opts.gray) c0 = c1 = c2 = c0 * 0.299 + c1 * 0.587 + c2 * 0.114;
      const f = (v: number) => (v - 128) * opts.contrast + 128 + n;
      out[p] = f(c0);
      out[p + 1] = f(c1);
      out[p + 2] = f(c2);
      out[p + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/** Чёрно-белый без полутонов */
export function threshold(r: Raster, level = 150): Raster {
  const g = toGray(r);
  for (let i = 0; i < g.length; i++) g[i] = g[i] > level ? 255 : 0;
  return fromGray(g, r.width, r.height);
}

function hex(c: string): [number, number, number] {
  const n = parseInt(c.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Разделить скан на буквы и фон. Возвращает маску букв, их цвет и фон, где буквы заменены соседней бумагой.
 * null — это фотография: на ней «букв» слишком много.
 */
export function textMask(r: Raster): { mask: Uint8Array; background: Raster; ink: Raster } | null {
  const { width: W, height: H } = r;
  const bw = binarize(r, 0.28);
  const mask = new Uint8Array(W * H);
  let n = 0;
  for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
    if (bw.data[p] < 128) {
      mask[i] = 1;
      n++;
    }
  }
  const share = n / mask.length;
  if (share < 0.002 || share > 0.22) return null;
  // Одинокие точки — это шум бумаги
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (mask[i] && mask[i - 1] + mask[i + 1] + mask[i - W] + mask[i + W] + mask[i - W - 1] + mask[i - W + 1] + mask[i + W - 1] + mask[i + W + 1] < 2) mask[i] = 0;
    }
  }
  const background = new Uint8ClampedArray(r.data);
  const ink = new Uint8ClampedArray(r.data);
  // Клетками: средний цвет бумаги и средний цвет букв
  const cell = Math.max(8, Math.round(W / 90));
  const cols = Math.ceil(W / cell);
  const rows = Math.ceil(H / cell);
  const paper = new Float32Array(cols * rows * 4);
  const pen = new Float32Array(cols * rows * 4);
  const near = (i: number, x: number, y: number) => mask[i] || (x > 0 && mask[i - 1]) || (x < W - 1 && mask[i + 1]) || (y > 0 && mask[i - W]) || (y < H - 1 && mask[i + W]);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const c = (Math.floor(y / cell) * cols + Math.floor(x / cell)) * 4;
      const t = mask[i] ? pen : near(i, x, y) ? null : paper;
      if (!t) continue;
      const p = i * 4;
      t[c] += r.data[p];
      t[c + 1] += r.data[p + 1];
      t[c + 2] += r.data[p + 2];
      t[c + 3]++;
    }
  }
  spread(paper, cols, rows, 255);
  spread(pen, cols, rows, 0);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const p = i * 4;
      const c = (Math.floor(y / cell) * cols + Math.floor(x / cell)) * 4;
      if (near(i, x, y)) for (let k = 0; k < 3; k++) background[p + k] = paper[c + k];
      for (let k = 0; k < 3; k++) ink[p + k] = pen[c + k];
    }
  }
  return { mask, background: { width: W, height: H, data: background }, ink: { width: W, height: H, data: ink } };
}

/** Пустые клетки заполнить средним соседей, пока пустых не останется */
function spread(t: Float32Array, cols: number, rows: number, fallback: number): void {
  let empty: number[] = [];
  for (let i = 0; i < cols * rows; i++) {
    const n = t[i * 4 + 3];
    if (n) for (let k = 0; k < 3; k++) t[i * 4 + k] /= n;
    else empty.push(i);
  }
  for (let round = 0; empty.length && round < cols + rows; round++) {
    const next: number[] = [];
    const filled: [number, number[]][] = [];
    for (const i of empty) {
      const [x, y] = [i % cols, Math.floor(i / cols)];
      const s = [0, 0, 0];
      let n = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [a, b] = [x + dx, y + dy];
        if (a < 0 || b < 0 || a >= cols || b >= rows) continue;
        const q = (b * cols + a) * 4;
        if (!t[q + 3]) continue;
        for (let k = 0; k < 3; k++) s[k] += t[q + k];
        n++;
      }
      if (n) filled.push([i, s.map((v) => v / n)]);
      else next.push(i);
    }
    if (!filled.length) break;
    for (const [i, v] of filled) {
      for (let k = 0; k < 3; k++) t[i * 4 + k] = v[k];
      t[i * 4 + 3] = 1;
    }
    empty = next;
  }
  for (const i of empty) for (let k = 0; k < 3; k++) t[i * 4 + k] = fallback;
}
