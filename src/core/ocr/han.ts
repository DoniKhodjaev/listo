/** Китайский и японский. Их читает нейросеть: Tesseract ошибается там в каждом двадцатом знаке, а она почти никогда */
import { scriptOf } from './alphabets';
import type { Letter } from './letters';
import type { Heard } from './sheet';
import { TALL, wiped, type Gray, type Strip } from './strips';

const HAN = new Set(['chi_sim', 'chi_tra', 'jpn']);
/** Знаки, которых в других языках нет: иероглифы и обе японские азбуки */
const SIGN = /[\u3040-\u30ff\u3400-\u9fff]/;
export const signsOf = (letters: Letter[]): Letter[] => letters.filter((l) => SIGN.test(l.c));

/** Ждут ли на листе иероглифы и для каких языков нужны другие чтецы. Латиницу и цифры модель знает и сама */
export function tongues(langs: string[]): { han: boolean; rest: string[] } {
  const others = langs.filter((l) => !HAN.has(l));
  const han = others.length < langs.length;
  return { han, rest: han && others.every((l) => scriptOf(l) === 'latin') ? [] : others };
}

const mean = (letters: Letter[]) => letters.reduce((s, l) => s + l.p, 0) / letters.length;
const at = (l: Letter) => (l.x0 + l.x1) / 2;
/** Расстояние между знаками. Цифры вдвое уже иероглифа, поэтому берём его у широких */
function stepOf(signs: Letter[]): number {
  const steps = signs.slice(1).map((l, i) => at(l) - at(signs[i])).sort((a, b) => a - b);
  return Math.min(TALL * 1.1, Math.max(TALL * 0.6, steps[Math.floor(steps.length * 0.75)] ?? 0));
}

/**
 * Знаки стоят подряд без пробелов, поэтому всё, что подряд, — одна надпись. Она кончается там, где пробел прочла модель,
 * где стенка ячейки и где просвет шире самого знака. Место знака модель называет только серединой, края ищем по краске.
 */
export function phrases(letters: Letter[], { look, w }: Strip): Heard[] {
  const signs = letters.filter((l) => l.c.trim());
  if (!signs.length) return [];
  const step = stepOf(signs);
  const spaces = letters.filter((l) => !l.c.trim()).map(at);
  const between = (list: number[], a: Letter, b: Letter) => list.some((x) => x > at(a) && x < at(b));
  const out: Letter[][] = [];
  signs.forEach((l, i) => {
    const last = signs[i - 1];
    if (!last || at(l) - at(last) > step * 1.9 || between(spaces, last, l) || between(look.walls, last, l)) out.push([]);
    out[out.length - 1].push(l);
  });
  /** Первая краска от места from в сторону знака, который стоит в to */
  const ink = (from: number, to: number, way: 1 | -1) => {
    for (let x = Math.round(from); way > 0 ? x < to : x > to; x += way) if (look.top[x] !== undefined && look.top[x] !== 255) return way > 0 ? x : x + 1;
    return to;
  };
  /** Середина между знаком и соседом, а если между ними пробел, то сам пробел */
  const edge = (l: Letter, next: Letter | undefined, end: number) => {
    const [a, b] = [at(l), next ? at(next) : end].sort((p, q) => p - q);
    const gaps = spaces.filter((x) => x > a && x < b);
    return gaps.length ? (end ? gaps[0] : gaps[gaps.length - 1]) : next ? (a + b) / 2 : end;
  };
  let i = 0;
  return out.map((list) => ({
    text: list.map((l) => l.c).join(''),
    letters: list.map((l, k) => {
      const [x, from, to] = [at(l), edge(l, signs[i - 1], 0), edge(l, signs[i + 1], w)];
      i++;
      const x0 = k ? from : ink(Math.max(from, x - step * 0.65), x, 1);
      const x1 = k < list.length - 1 ? to : ink(Math.min(to, x + step * 0.65), x, -1);
      return { ...l, x0, x1 };
    }),
  }));
}

/** Если рядом с иероглифами есть и чужое письмо, берём у модели только их, а полосу без них прочтут те, кто его знает */
export function parted(letters: Letter[], s: Strip): { words: Heard[]; bare: Strip } {
  const words = phrases(letters, s).flatMap((w): Heard[] => {
    const own = signsOf(w.letters);
    // В чужих буквах модели изредка мерещится одинокий иероглиф
    if (!own.length || mean(own) < (own.length > 1 ? 0.75 : 0.95)) return [];
    const others = w.letters.filter((l) => !own.includes(l));
    if (!others.length || mean(others) > 0.9) return [w];
    const runs: Letter[][] = [];
    w.letters.forEach((l, i) => {
      if (!own.includes(l)) return;
      if (!own.includes(w.letters[i - 1])) runs.push([]);
      runs[runs.length - 1].push(l);
    });
    return runs.map((run) => ({ text: run.map((l) => l.c).join(''), letters: run }));
  });
  return { words, bare: words.length ? wiped(s, words.map(({ letters: l }) => [l[0].x0, l[l.length - 1].x1])) : s };
}

/**
 * Рядом с чужим письмом модель порой пропускает крайний знак надписи, а то и один внутри. Там остаётся краска: такую надпись
 * стоит показать ещё раз, уже почти без соседей. Возвращает место, от и до, с запасом на один знак с каждой стороны
 */
export function bitten({ letters }: Heard, { look: { top }, w }: Strip): [number, number] | null {
  const step = stepOf(letters);
  const ink = (a: number, b: number) => top.subarray(Math.max(0, Math.round(a)), Math.max(0, Math.round(b))).some((v) => v !== 255);
  /** Режем в просвете, который ближе всего к нужному месту */
  const cut = (x: number) => {
    for (let d = 0; d < step * 0.35; d++) for (const at of [x + d, x - d]) if (!ink(at - 1, at + 2)) return at;
    return x;
  };
  const [first, last] = [at(letters[0]), at(letters[letters.length - 1])];
  const hole = letters.some((l, i) => i > 0 && at(l) - at(letters[i - 1]) > step * 1.6 && SIGN.test(l.c) && SIGN.test(letters[i - 1].c));
  if (!hole && !ink(first - step * 1.3, first - step * 0.7) && !ink(last + step * 0.7, last + step * 1.3)) return null;
  return [Math.max(0, Math.round(cut(first - step * 1.5))), Math.min(w, Math.round(cut(last + step * 1.5)))];
}

/**
 * Японский пишут и столбцами сверху вниз, и лист при этом стоит прямо. На полосе такие знаки лежат, а модель читает их и лёжа.
 * Чтобы не принять столбец за строку листа на боку, поворачиваем каждый знак на месте: у столбца они встанут прямо, у строки лягут.
 */
export function stoodUp({ lum, w, h }: Strip, letters: Letter[]): Gray {
  const signs = letters.filter((l) => l.c.trim());
  const side = Math.round(stepOf(signs));
  const y0 = Math.round((h - side) / 2);
  const data = new Uint8Array(w * h).fill(255);
  for (const l of signs) {
    const x0 = Math.round(at(l) - side / 2);
    for (let y = 0; y < side; y++) for (let x = Math.max(0, -x0); x < side && x0 + x < w; x++) {
      const from = x0 + y;
      if (from >= 0 && from < w) data[(y0 + y) * w + x0 + x] = Math.min(data[(y0 + y) * w + x0 + x], lum[(y0 + side - 1 - x) * w + from]);
    }
  }
  return { data, width: w, height: h };
}
