/** Слова с полос возвращаются на страницу: где стоит каждое, какого оно размера и по какой линии идёт */
import type { LayerWord } from '../ops/text';
import type { Leader } from '../pixels';
import type { ReadWord } from './blend';
import { boxOf, heightsOf, type Heights, type Sight } from './ink';
import { cellAt, HIGH, TALL, toPage, type Strip } from './strips';

/** Рост заглавных в долях кегля: у Times он 0,66, у Arial 0,72 */
const CAPS = 0.69;
/** Наклон, до которого слово считаем прямым: иначе его не собрал бы в строку ни один разбор текста */
const STRAIGHT = 15;

const median = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;
const mid = (l: { x0: number; x1: number }) => (l.x0 + l.x1) / 2;

/** Места и размеры в пунктах, scale — сколько в пункте точек снимка */
export function place(strips: Strip[], words: ReadWord[][], scale: number): LayerWord[] {
  const out = strips.flatMap((s, i) => (words[i].length ? onPage(s, words[i], scale) : []));
  const usual = median(out.map((w) => w.size!));
  for (const w of out) if (Math.abs(w.size! - usual) < usual * 0.14) w.size = usual;
  return out;
}

function onPage(s: Strip, words: ReadWord[], scale: number): LayerWord[] {
  const { look } = s;
  // Ячейки таблицы меряем порознь: в соседних и шрифт бывает разный, и строка стоит чуть выше
  const edges = [0, ...look.walls, s.w];
  const all = standing(words, look) ?? { high: TALL * 0.7, low: TALL * 0.5, line: HIGH * 0.75, sure: 0 };
  return edges.slice(1).flatMap((to, i) => {
    const from = edges[i];
    const own = words.filter((w) => mid(w.letters[0]) >= from && mid(w.letters[0]) < to);
    if (!own.length) return [];
    const h = standing(own, look) ?? all;
    const feet = footing(own, look, h);
    return withBullet(own, s, look, h, from, to).map((w) => boxed(w, s, look, h, feet, scale));
  });
}

const boxesOf = (words: ReadWord[], look: Sight) => words.flatMap((w) => w.letters.flatMap((l) => {
  const box = l.p > 0.6 ? boxOf(l, look, false) : null;
  return box ? [{ c: l.c, x: mid(l), box }] : [];
}));
/** Иероглифы и письмо того же роста: знак занимает почти весь кегль, а ниже базовой линии уходит на его двенадцатую часть */
const SQUARE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
function standing(words: ReadWord[], look: Sight): Heights | null {
  const boxes = boxesOf(words, look);
  const signs = boxes.filter((b) => SQUARE.test(b.c));
  if (signs.length < 3) return heightsOf(boxes);
  // Знаки азбуки бывают мельче, поэтому рост берём у крупных
  const em = signs.map(({ box }) => box.y1 - box.y0).sort((a, b) => a - b)[Math.floor(signs.length * 0.75)] / 0.92;
  return { high: em * CAPS, low: em * CAPS * 0.73, line: median(signs.map(({ box }) => box.y1)) - em * 0.08, sure: 1 };
}

/** Где идёт строка рядом с этим местом: полоса выпрямлена, но на точку-две строка гуляет и в ней */
function footing(words: ReadWord[], look: Sight, h: Heights): (x: number) => number {
  const feet = boxesOf(words, look).filter(({ c, box }) => /[\p{L}\p{N}]/u.test(c) && !SQUARE.test(c) && Math.abs(box.y1 - h.line) < h.high * 0.13);
  return (x) => {
    const near = feet.filter((f) => Math.abs(f.x - x) < TALL * 3);
    return near.length < 3 ? h.line : median(near.map((f) => f.box.y1));
  };
}

/** Кружок в начале пункта чтецы принимают за «®», «*» и «»», а то и пропускают. Узнаём его по форме: круглый, сплошной и висит над строкой */
function withBullet(words: ReadWord[], s: Strip, { top, bottom }: Sight, h: Heights, from: number, to: number): ReadWord[] {
  let a = Math.ceil(from);
  while (a < to && top[a] === 255) a++;
  let b = a;
  while (b < to && top[b] !== 255) b++;
  let next = b;
  while (next < to && top[next] === 255) next++;
  if (next >= to || next - b < TALL * 0.12) return words;
  const [y0, y1] = [Math.min(...top.subarray(a, b)), Math.max(...bottom.subarray(a, b))];
  const [wide, tall, rise] = [b - a, y1 - y0, (h.line - y1) / h.high];
  if (tall < h.high * 0.22 || tall > h.high * 0.8 || wide < tall * 0.7 || wide > tall * 1.4 || rise < 0.12 || rise > 0.6) return words;
  let dark = 0;
  for (let y = y0; y < y1; y++) for (let x = a; x < b; x++) if (s.lum[y * s.w + x] < 128) dark++;
  if (dark < wide * tall * 0.65) return words;
  const rest = words.flatMap((w) => {
    const letters = w.letters.filter((l) => mid(l) > b + 4);
    return letters.length === w.letters.length ? [w] : letters.length ? [{ ...w, letters, text: letters.map((l) => l.c).join('') }] : [];
  });
  return rest.length ? [{ text: '•', trust: 1, letters: [{ c: '•', p: 1, x0: a, x1: b }] }, ...rest] : words;
}

function boxed(w: ReadWord, s: Strip, look: Sight, h: Heights, feet: (x: number) => number, scale: number): LayerWord {
  // Справа налево первая буква стоит правее всех
  const x0 = edge(Math.min(...w.letters.map((l) => l.x0)), look, 1);
  const x1 = edge(Math.max(...w.letters.map((l) => l.x1)), look, -1);
  const line = feet((x0 + x1) / 2);
  let [y0, y1] = [255, 0];
  for (let x = Math.max(0, Math.floor(x0)); x < Math.min(s.w, x1); x++) [y0, y1] = [Math.min(y0, look.top[x]), Math.max(y1, look.bottom[x])];
  if (y0 > y1) [y0, y1] = [line - h.high, line];
  const { line: { ux, uy }, k } = cellAt(s, (x0 + x1) / 2);
  const size = (h.high * k) / CAPS / scale;
  const [start, end] = [x0, x1].map((x) => toPage(s, x, line).map((v) => v / scale));
  const angle = (Math.atan2(uy, ux) * 180) / Math.PI;
  if (Math.abs(angle) < STRAIGHT) {
    const by = (start[1] + end[1]) / 2;
    return { text: w.text, x: start[0], y: by - ((line - y0) * k) / scale, w: end[0] - start[0], h: ((y1 - y0) * k) / scale, size, by };
  }
  const corners = [x0, x1].flatMap((x) => [y0, y1].map((y) => toPage(s, x, y).map((v) => v / scale)));
  const [xs, ys] = [0, 1].map((i) => corners.map((c) => c[i]));
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { text: w.text, x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, size, bx: start[0], by: start[1], angle: (Math.round(angle * 10) / 10 + 360) % 360 };
}

/** Край слова там, где кончается краска: чтецы промахиваются на несколько точек. side — с какой стороны от края стоит слово */
function edge(x: number, { gaps, top }: Sight, side: 1 | -1): number {
  const blank = gaps.find(([from, to]) => (side > 0 ? x >= from && x < to : x > from && x <= to));
  if (blank) return blank[side > 0 ? 1 : 0];
  const first = top.findIndex((v) => v !== 255);
  const ends = [...gaps.map(([from, to]) => (side > 0 ? to : from)), side > 0 ? first : top.length - [...top].reverse().findIndex((v) => v !== 255)];
  const near = ends.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
  return Math.abs(near - x) <= TALL * 0.15 ? near : x;
}

/** Точки оглавления стёрты перед чтением, возвращаем их в строку между названием и номером */
export function dotted(words: LayerWord[], leaders: Leader[], scale: number): LayerWord[] {
  return [...words, ...leaders.flatMap((d): LayerWord[] => {
    const by = (d.y + d.h) / scale;
    const near = words.find((w) => w.by && w.size && Math.abs(w.by - by) < w.size * 0.4);
    return near ? [{ text: '.'.repeat(d.count), x: d.x / scale, y: d.y / scale, w: d.w / scale, h: d.h / scale, size: near.size, by: near.by }] : [];
  })];
}
