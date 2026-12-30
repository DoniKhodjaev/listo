import type { Raster } from '../env';
import { airy, BARRED, barsOf } from './bars';
import type { Paper } from './paper';

/**
 * Строка на снимке. Рамки распознавателя бывают уже слова или захватывают соседнюю букву, поэтому границы слов
 * и базовую линию меряем по самой краске. Все места и длины в точках куска снимка.
 */

/** Слово вдоль строки */
export interface Span {
  /** Где его краска начинается и кончается */
  from: number;
  to: number;
  /** Граница с соседями: середина просвета */
  left: number;
  right: number;
}

/** Как строка идёт по листу */
export interface Track {
  size: number;
  /** На сколько точек строка опускается на каждую точку вправо. У изогнутой это в среднем. */
  slope: number;
  bent?: boolean;
  /** Высота базовой линии в этом месте */
  base(x: number): number;
}

/** На сколько строка опускается между этими местами */
export const fallOf = ({ slope, base, bent }: Pick<Track, 'slope' | 'base' | 'bent'>, from: number, to: number): number => (bent ? base(to) - base(from) : (to - from) * slope);

export type Sheet = Pick<Raster, 'width' | 'height'> & { ink: Paper['ink'] };

/** Слово, как его видит распознаватель */
export interface Frame {
  from: number;
  to: number;
  text?: string;
  /** Подчёркивание этого слова, если оно уже найдено: высота его верхнего края под серединой слова */
  line?: number;
}

/** Вертикальная линейка: столбцы, которые она занимает на высоте строки */
export interface Rule {
  from: number;
  to: number;
}

/**
 * Краска букв возле слова, под которым уже нашлось подчёркивание. Ниже его края букв не видно, а у самого края, на soft точек
 * выше, они только там, где стоят и над ним: на фото и у корешка книги строка изогнута, и черта заходит в её нижние ряды.
 */
function lettersOver({ width, height, ink }: Sheet, track: Track, soft: number): (w: Frame, x: number, y: number) => number {
  const at = (x: number, y: number) => (x >= 0 && x < width && y >= 0 && y < height ? ink[y * width + x] : 0);
  return ({ from, to, line }, x, y) => {
    if (line === undefined) return at(x, y);
    const edge = Math.ceil(line + fallOf(track, (from + to) / 2, x));
    return y >= edge || (y >= edge - soft && !at(x, edge - soft - 1)) ? 0 : at(x, y);
  };
}

/** Сколько краски в столбце от одной высоты над базовой линией до другой, в долях кегля. Обычно это буквы без линейки под ними. */
function columns(sheet: Sheet, track: Track, words: Frame[] = [], soft = 0, rows = [0.05, 0.72]): (x: number) => number {
  const { size, slope, base } = track;
  const [low, top] = rows.map((v) => Math.round(size * v));
  const at = lettersOver(sheet, track, soft);
  const lined = words.some((w) => w.line !== undefined) ? words : [{ from: 0, to: 0 }];
  const off = (w: Frame, x: number) => Math.max(w.from - x, x - w.to, 0);
  return (x) => {
    const y = Math.round(base(x));
    const near = lined.reduce((a, b) => (off(b, x) < off(a, x) ? b : a));
    let n = 0;
    // Штрих буквы наклонён вместе со строкой
    for (let v = low; v <= top; v++) n += at(near, Math.round(x + v * slope), y - v);
    return n;
  };
}

/** Меньше этого в столбце — не буква, а зерно бумаги */
const speck = (size: number) => Math.max(1, size * 0.04);

/**
 * Вертикальные линейки таблицы. От штрихов букв они отличаются тем, что идут сплошь и намного выше строки, и ниже её.
 * Снимок бывает перекошен, поэтому линейка может быть и чуть наискось.
 */
export function rulesOf({ width, height, ink }: Sheet, { size, slope, base }: Track, from: number, to: number): Rule[] {
  const at = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height && ink[y * width + x] > 0;
  const out: Rule[] = [];
  for (let x = Math.max(0, Math.floor(from)); x < Math.min(width, to); x++) {
    const [ground, mid] = [Math.round(base(x)), Math.round(size * 0.35)];
    if (!at(x, ground - mid)) continue;
    let end = x + 1;
    while (at(end, ground - mid)) end++;
    const rule = { from: Infinity, to: -Infinity };
    /** Идёт ли линия сплошь до этой высоты над базовой линией */
    const reaches = (goal: number): boolean => {
      const step = Math.sign(goal - mid);
      let [a, b, lost] = [x, end, 0];
      for (let v = mid; v !== goal; v += step) {
        let [l, r] = [a - 1, b];
        while (l <= r && !at(l, ground - v)) l++;
        while (r >= l && !at(r, ground - v)) r--;
        if (l > r) {
          // Тонкая линия бывает и с разрывом в точку-другую. На мелком снимке это уже весь просвет между буквой и чертой под ней.
          if (++lost > Math.min(2, size * 0.1)) return false;
          continue;
        }
        lost = 0;
        while (r - l < size && at(l - 1, ground - v)) l--;
        while (r - l < size && at(r + 1, ground - v)) r++;
        // Здесь её пересекает другая линия: идём дальше прежним путём
        if (r - l >= size * 0.3) continue;
        [a, b] = [l, r + 1];
        if (v > -size * 0.1 && v < size * 0.75) [rule.from, rule.to] = [Math.min(rule.from, a - v * slope), Math.max(rule.to, b - v * slope)];
      }
      return true;
    };
    if (end - x < size * 0.3 && reaches(Math.round(size * 0.95)) && reaches(-Math.round(size * 0.25))) out.push(rule);
    x = end;
  }
  return out;
}

/** Граница между соседними словами. Линейка таблицы стоит между ними сама по себе. */
interface Cut {
  /** Где кончается место левого слова и где начинается место правого */
  left: number;
  right: number;
  /** Ширина просвета */
  width: number;
}

/**
 * Границы слов строки. words — рамки распознавателя слева направо, rules — линейки, которые стоят между ними и вокруг,
 * soft — ширина мягкого края у подчёркивания.
 */
export function spansOf(sheet: Sheet, track: Track, words: Frame[], rules: Rule[] = rulesOf(sheet, track, words[0].from - track.size, words.at(-1)!.to + track.size), soft = 1): Span[] {
  const { size } = track;
  const [start, end] = [Math.floor(words[0].from - size), Math.ceil(words.at(-1)!.to + size)];
  const count = columns(sheet, track, words, soft);
  const dark = Array.from({ length: end - start }, (_, i) => count(start + i));
  const bare = (x: number) => (dark[x - start] ?? 0) <= speck(size) || rules.some((r) => x > r.from - 1 && x < r.to);
  // Точка и запятая стоят у самой базовой линии. На изогнутом листе от них порой ничего над ней не остаётся, и тогда ищем их ниже.
  const under = columns(sheet, track, words, soft, [-0.2, 0.05]);
  words.forEach(({ to, text }, i) => {
    if (!/[.,…]$/.test(text ?? '')) return;
    const [a, z] = [Math.round(to - size * 0.3), Math.round(Math.min(to + size * 0.3, i + 1 < words.length ? (to + words[i + 1].from) / 2 : Infinity))];
    const low = Array.from({ length: z - a }, (_, j) => under(a + j));
    // У черты под строкой краска есть почти в каждом столбце
    if (low.filter((n) => n > speck(size)).length > low.length * 0.6) return;
    low.forEach((n, j) => { if (bare(a + j)) dark[a + j - start] = n; });
  });

  /** Самый широкий просвет между двумя словами */
  const between = (a: { from: number; to: number }, b: { from: number; to: number }): Cut => {
    const own = rules.filter((r) => r.from > (a.from + a.to) / 2 && r.to < (b.from + b.to) / 2);
    if (own.length) return { left: own[0].from - 1, right: own.at(-1)!.to + 1, width: b.from - a.to };
    const mid = (a.to + b.from) / 2;
    const from = Math.round(Math.min(mid - size * 0.3, Math.max((a.from + a.to) / 2, a.to - size * 1.2)));
    const to = Math.round(Math.max(mid + size * 0.3, Math.min((b.from + b.to) / 2, b.from + size * 1.2)));
    let best = { width: 0, at: mid };
    for (let x = from, run = 0; x <= to; x++) {
      run = bare(x) ? run + 1 : 0;
      if (run > best.width) best = { width: run, at: x + 1 - run / 2 };
    }
    if (best.width) return { left: best.at, right: best.at, width: best.width };
    // Слова слиплись: режем там, где краски меньше всего
    let least = Infinity;
    for (let x = Math.round(mid - size * 0.3); x <= mid + size * 0.3; x++) if ((dark[x - start] ?? 0) < least) [least, best] = [dark[x - start] ?? 0, { width: 0, at: x }];
    return { left: best.at, right: best.at, width: 0 };
  };
  const cuts = words.slice(1).map((b, i) => between(words[i], b));

  return words.map((w, i) => {
    const [before, after] = [rules.findLast((r) => r.to <= w.from), rules.find((r) => r.from >= w.to)];
    const left = cuts[i - 1]?.right ?? Math.max(start, before ? before.to + 1 : start);
    const right = cuts[i]?.left ?? Math.min(end, after ? after.from - 1 : end);
    // Куски краски от границы до границы. Свои — те, что в рамке, и те, что стоят к ним вплотную, как буквы одного слова.
    const runs: [number, number][] = [];
    for (let x = Math.ceil(left); x < right; x++) {
      if (bare(x)) continue;
      const last = runs.at(-1);
      if (last?.[1] === x) last[1]++;
      else runs.push([x, x + 1]);
    }
    const inner = Math.min((w.to - w.from) * 0.1, size * 0.3);
    const mid = (r: [number, number]) => (r[0] + r[1]) / 2;
    let [a, z] = [runs.findIndex((r) => r[1] > w.from + inner || mid(r) > w.from), runs.findLastIndex((r) => r[0] < w.to - inner || mid(r) < w.to)];
    if (a < 0 || z < a) return { from: Math.max(left, w.from), to: Math.max(left + 1, Math.min(right, w.to)), left, right };
    // У тонкой единицы просвет шире обычного, но до соседнего слова от неё ещё дальше
    const near = (cut?: Cut) => (cut ? Math.max(size * 0.18, Math.min(size * 0.3, cut.width * 0.75)) : size * 0.25);
    while (a > 0 && runs[a][0] - runs[a - 1][1] < near(cuts[i - 1])) a--;
    while (z < runs.length - 1 && runs[z + 1][0] - runs[z][1] < near(cuts[i])) z++;
    return { from: runs[a][0], to: runs[z][1], left, right };
  });
}

/**
 * Где у строки низ: на сколько точек ниже предполагаемого места краски сразу становится меньше и насколько. У черты под словами
 * тоже есть низ, часто ещё резче, только буквы на ней не стоят: тогда считаем одну ту краску, которая свисает с самих букв.
 * thick — толще этого черта не бывает, reach — как далеко смотреть, at — насколько закрашена точка возле слова i, которая ниже
 * предполагаемого места на v.
 */
export function footOf(words: Frame[], { size, thick, reach }: { size: number; thick: number; reach: number }, at: (i: number, x: number, v: number) => number): { foot: number; drop: (v: number) => number } {
  if (words.some((w) => BARRED.test(w.text ?? ''))) thick = 0;
  const [top, low] = [-reach - 3, reach + 3];
  const [all, own, lined] = [0, 1, 2].map(() => new Float64Array(low - top));
  const rim = Math.round(size * 0.2);
  const pad = Math.ceil(size);
  words.forEach((w, i) => {
    const [from, to] = [Math.round(w.from), Math.ceil(w.to)];
    const row = new Float32Array(to - from + pad * 2);
    const open = airy(w.text ?? '', to - from, size);
    /** Сколько точек подряд закрашено над этой и держится ли она на букве */
    const [run, hung] = [new Uint16Array(to - from + 2), new Uint8Array(to - from + 2)];
    for (let v = top - thick; v < low; v++) {
      for (let j = 0; j < row.length; j++) row[j] = at(i, from - pad + j, v);
      const dark = (x: number) => row[x - from + pad] > 0.3;
      const barred = barsOf(dark, from - pad, to + pad, size).length > 0;
      let [n, inside] = [0, 0];
      if (barred) for (let x = from - rim; x < to + rim; x++) if (dark(x)) n++, inside += +(x >= from && x < to);
      // Линия вплотную к буквам темна сплошь, и по краям слова тоже, если не кончается вместе с ним. Хвосты букв проходят её насквозь.
      const rule = n > (to - from + rim * 2) * 0.92 || (open && inside > (to - from) * 0.96);
      if (barred && v >= top) lined[v - top] = 1;
      let last = 0;
      for (let x = from, j = 1; x < to; x++, j++) {
        const tint = row[x - from + pad];
        const above = last | hung[j] | hung[j + 1];
        last = hung[j];
        run[j] = tint > 0.5 ? run[j] + 1 : 0;
        if (!rule) hung[j] = +(run[j] > 0 && (above > 0 || run[j] > thick));
        if (v < top) continue;
        all[v - top] += tint;
        if (above && !rule) own[v - top] += tint;
      }
    }
  });
  const dropOf = (sum: Float64Array) => (v: number) => sum[v - top - 1] + sum[v - top - 2] - sum[v - top] - sum[v - top + 1];
  const lowest = (drop: (v: number) => number) => {
    let foot = 0;
    for (let v = -reach; v <= reach; v++) if (drop(v) > drop(foot)) foot = v;
    return { foot, drop };
  };
  const [any, clean] = [lowest(dropOf(all)), lowest(dropOf(own))];
  const line = lined[any.foot - top - 1] + lined[any.foot - top - 2] > 0;
  return line && clean.drop(any.foot) < any.drop(any.foot) * 0.2 && clean.drop(clean.foot) > 0 ? clean : any;
}

/** На сколько точек настоящая базовая линия ниже предполагаемой. soft — ширина мягкого края у подчёркивания. */
export function groundOf(sheet: Sheet, track: Track, spans: Frame[], soft = 1): number {
  const { size, base } = track;
  const at = lettersOver(sheet, track, soft);
  const { foot, drop } = footOf(spans, { size, thick: Math.round(size * 0.21), reach: Math.max(2, Math.round(size * 0.14)) }, (i, x, v) => at(spans[i], x, Math.round(base(x)) + v));
  if (drop(foot) <= 0) return 0;
  // Соседние строки точек уточняют место до долей точки
  const [a, b, c] = [foot - 1, foot, foot + 1].map(drop);
  const part = a - 2 * b + c ? (a - c) / 2 / (a - 2 * b + c) : 0;
  return foot + Math.max(-0.5, Math.min(0.5, part));
}

/** Докуда строке можно вырасти в эту сторону: до чужих букв, линейки таблицы или края листа */
export function wallOf(sheet: Sheet, track: Track, from: number, side: 1 | -1): number {
  const { size } = track;
  const count = columns(sheet, track);
  const edge = side > 0 ? sheet.width - size * 0.6 : size * 0.6;
  for (let x = Math.round(from + side * size * 0.12); (edge - x) * side > 0; x += side) if (count(x) > size * 0.12) return x - side * size * 0.25;
  return edge;
}

/** Пусто ли под строкой: столько ещё строк с таким шагом там поместится */
export function spareOf({ width, height, ink }: Sheet, { size, base }: Track, from: number, to: number, lead: number, most: number): number {
  const [x0, x1] = [Math.max(0, Math.round(from)), Math.min(width, Math.round(to))];
  let free = 0;
  // Ниже новой строки должен остаться просвет, иначе она прилипнет к следующему абзацу
  for (let v = Math.round(size * 0.35); v < lead * most + size * 0.8; v++) {
    let n = 0;
    for (let x = x0; x < x1; x++) {
      const y = Math.round(base(x)) + v;
      if (y >= height - size) return Math.max(0, Math.floor((free - size * 0.8) / lead));
      n += ink[y * width + x];
    }
    if (n > Math.max(size * 0.25, (x1 - x0) * 0.004)) break;
    free = v;
  }
  return Math.max(0, Math.floor((free - size * 0.8) / lead));
}
