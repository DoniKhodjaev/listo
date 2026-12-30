import { lengthOf, lettersOf, pageWords, type Word } from '../layout';
import type { LayerWord } from '../ops/text';
import type { Glyph, Patch } from '../pdfium';

/**
 * Невидимый слой после правки снимка. Ищут и копируют его в том порядке, в котором надписи лежат в файле, поэтому новые слова
 * встают на место прежних, а не в конец листа. Нетронутые слова остаются там же и того же размера.
 */

const turnOf = (angle: number): [cos: number, sin: number] => [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
/** Насколько далеко вдоль строки стоит буква или слово */
const along = ({ x, bx = x, by, angle }: Pick<Word, 'x' | 'bx' | 'by' | 'angle'>): number => {
  const [cos, sin] = turnOf(angle);
  return bx * cos + by * sin;
};
/** Где эта точка, если считать от начала слова: вдоль его строки и поперёк неё */
const from = ({ x, bx = x, by, angle }: Word, px: number, py: number): [u: number, v: number] => {
  const [cos, sin] = turnOf(angle);
  return [(px - bx) * cos + (py - by) * sin, (py - by) * cos - (px - bx) * sin];
};
/** Как далеко точка от слова. У точки на самом слове — ноль. */
function apart(w: Word, px: number, py: number): number {
  const [u, v] = from(w, px, py);
  const [top, low] = w.angle ? [-w.size, 0] : [w.y - w.by, w.y + w.h - w.by];
  return Math.hypot(Math.max(0, -u, u - lengthOf(w)), Math.max(0, top - v, v - low));
}

/**
 * Какие надписи слоя уходят и какие слова встают вместо каждой. home — какой надписи принадлежит буква. Надпись у многих программ —
 * это вся строка, и внутрь неё ничего не вставить, поэтому вместе с новым словом заново пишутся и остальные её слова.
 */
export function relettered(glyphs: Glyph[], home: Map<Glyph, number>, patches: Patch[]): Map<number, LayerWord[]> {
  const words = pageWords(glyphs);
  const letters = lettersOf(words, glyphs);
  const spots = words.map((word, i) => ({ word, letters: letters[i] })).filter((s) => s.word.hidden);
  if (!spots.length) return new Map();
  const gone = new Set<Glyph>();
  const doomed = new Set<number>();
  const drop = (list: Glyph[]) => list.forEach((g) => doomed.add(home.get(g)!));
  const fresh = patches.map(({ word: b, layer }) => {
    // У слов, которые встали рядом с заменённым, рамка пустая, но угол у неё тот же
    const far = spots.map((s) => apart(s.word, b.x + b.w / 2, b.y + b.h / 2));
    const spot = spots[far.indexOf(Math.min(...far))];
    // Лист могли распознать дважды: тогда на одном месте лежат два слова
    if (b.w > 0) spots.forEach((s, i) => { if (!far[i]) s.letters.forEach((g) => gone.add(g)); });
    if (layer) drop(spot.letters);
    return { spot, layer };
  });
  for (const s of spots) if (gone.has(s.letters[0])) drop(s.letters);
  // Слово, разрезанное между двумя надписями, пишем заново целиком: иначе его половины разошлись бы
  for (let n = 0; n < doomed.size;) {
    n = doomed.size;
    for (const s of spots) if (s.letters.some((g) => doomed.has(home.get(g)!))) drop(s.letters);
  }
  // Пробел бывает отдельной надписью. Он уходит вместе со словом, за которым стоит.
  const inked = new Set(glyphs.filter((g) => g.c.trim()).map((g) => home.get(g)));
  let last: number | undefined;
  for (const obj of glyphs.map((g) => home.get(g))) if (obj) {
    if (!inked.has(obj) && doomed.has(last!)) doomed.add(obj);
    last = obj;
  }

  const rest = glyphs.filter((g) => !gone.has(g));
  const kept = pageWords(rest);
  const own = lettersOf(kept, rest);
  const items = kept.map((word, i): { obj: number | undefined; at: number; side: number; word: LayerWord } => ({ obj: home.get(own[i][0]), at: along(word), side: 0, word }));
  for (const { spot, layer } of fresh) if (layer) {
    // Слово, рядом с которым вписали новые, само могло остаться на месте: тогда смотрим, с какой они стороны
    const [u, v] = from(spot.word, layer.bx ?? layer.x, layer.by ?? spot.word.by);
    const half = spot.word.size / 2;
    items.push({ obj: home.get(spot.letters[0]), at: along(spot.word), side: v < -half || (v < half && u < 0) ? -1 : 1, word: layer });
  }
  const out = new Map([...doomed].map((obj) => [obj, [] as LayerWord[]]));
  for (const { obj, word } of items.sort((a, b) => a.at - b.at || a.side - b.side)) out.get(obj!)?.push(word);
  return out;
}
