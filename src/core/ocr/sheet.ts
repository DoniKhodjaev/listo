/**
 * Чтение одного листа. Строки находит нейросеть, каждую сначала читает Tesseract, а сомнительные места перечитывает
 * вторая нейросеть. Здесь решается, с какой стороны читать лист, о чём её спросить и где в итоге стоят слова.
 */
import { breather } from '../breath';
import { BACKWARDS } from '../layout';
import type { LayerWord } from '../ops/text';
import { alphabet, scriptOf, type Model, type Script } from './alphabets';
import { doubts, ghosts, homeOf, modelFor } from './ask';
import { beside } from './beside';
import { blend, type ReadWord } from './blend';
import { phrases, signsOf, stoodUp, tongues } from './han';
import type { Letter } from './letters';
import { place } from './place';
import { flipped, inky, longest, onTurned, piece, type Gray, type Strip } from './strips';
import { bared } from './underline';

/** Слово, как его прочёл Tesseract */
export interface Heard {
  text: string;
  letters: Letter[];
}

/** Те, кто работает с самим снимком. В программе они сидят в отдельных потоках */
export interface Hands {
  /** Найти строки. side — большая их часть идёт сверху вниз */
  find(page: Gray): Promise<{ strips: Strip[]; side: boolean }>;
  /** Tesseract со словарями этих языков */
  hear(strips: Strip[], langs: string[]): Promise<Heard[][]>;
  /** Нейросеть: места букв считаются от левого края куска */
  see(parts: Gray[], kind: Model): Promise<Letter[][]>;
}

export interface Sheet {
  words: LayerWord[];
  /** Средняя уверенность, 0..100 */
  trust: number;
  /** На сколько градусов по часовой стрелке повернуть лист, чтобы он встал прямо. Слова стоят уже на повёрнутом */
  turn: number;
}

/** Если чтец увереннее, лист не перевёрнут, и проверять незачем */
const FINE = 0.7;

/** На испорченных листах чтецы ошибаются вместе, и ошибок там во столько раз больше, чем обещает вероятность отдельных букв */
const DOUBT = 3;

const mean = (letters: Letter[]) => letters.reduce((s, l) => s + l.p, 0) / Math.max(1, letters.length);
const weighed = (w: Heard): ReadWord => ({ ...w, trust: mean(w.letters) });
/** Грязь на скане Tesseract превращает в одиночные знаки, но не уверен в них */
const believed = ({ text, letters, trust }: ReadWord) => letters.length > 0 && trust > (/[\p{L}\p{N}]/u.test(text) ? 0.25 : 0.55);
const middle = (l: Letter) => (l.x0 + l.x1) / 2;
const steep = ({ cells: [{ line }] }: Strip) => Math.abs(line.uy) > Math.abs(line.ux);

/** scale — сколько точек снимка в одном пункте. Без turn лист остаётся как лежит, а слова ложатся вдоль своих строк */
export async function readSheet(page: Gray, langs: string[], scale: number, by: Hands, o: { turn: boolean }): Promise<Sheet> {
  const found = await by.find(page);
  const { han, rest } = tongues(langs);
  const plain = (s: Strip) => bared(s, langs);
  const lines = found.strips.filter(inky).map(plain);
  const whole = (list: Strip[]) => by.see(list.map((s) => piece(s, 0, s.w)), 'han');
  const { parts, hear } = beside(by, rest);
  const reader = !han ? (list: Strip[]) => by.hear(list, langs) : rest.length ? hear : async (list: Strip[]) => (await whole(list)).map((letters, i) => phrases(letters, list[i]));
  const { strips, heard, turn } = await rightWay(lines, found.side, reader, plain, han && found.side && (await columns(longest(lines.filter(steep)), whole, by)));
  const scripts = [...new Set(rest.map(scriptOf))];
  const both = rest.length > 0 && scripts.every((s) => s !== '');
  const usual = heard.map((list, i) => apart(list.filter((w) => !parts.get(strips[i])?.words.includes(w))));
  const known = both
    ? await together(strips.map((s) => parts.get(s)?.bare ?? s), usual, scripts, alphabet(rest), by)
    : usual.map((list) => list.map(weighed).filter(believed));
  const words = known.map((list, i) => {
    const signs = parts.get(strips[i])?.words ?? [];
    return signs.length ? [...list, ...signs.map(weighed)].sort((a, b) => a.letters[0].x0 - b.letters[0].x0) : list;
  });
  const letters = words.flat().flatMap((w) => w.letters);
  return {
    words: place(o.turn && turn ? onTurned(strips, turn, page) : strips, words, scale),
    trust: letters.length ? Math.max(0, 1 - (1 - mean(letters)) * (both ? DOUBT : 1)) * 100 : 0,
    turn: o.turn ? turn : 0,
  };
}

/**
 * Место знака Tesseract порой называет вместе с соседним, а то и во всю строку. Границу между соседями ставим там, где
 * кончился один или начался другой: верен тот край, при котором они ближе по ширине. Знак, который по порядку букв там
 * стоять не может или оторвался от своего слова, возвращаем на пустое место между его соседями.
 */
function apart(words: Heard[]): Heard[] {
  const rows = words.map((w) => w.letters.map((l) => ({ ...l })));
  const all = rows.flat();
  const wide = all.map((l) => l.x1 - l.x0).sort((a, b) => a - b)[all.length >> 1];
  const calm = (l: Letter) => l.x1 - l.x0 <= wide * 2.2;
  const lost = new Set(words.flatMap((w, n) => (BACKWARDS.test(w.text) ? [] : rows[n].filter((l, k) => {
    if (calm(l)) return false;
    const i = all.indexOf(l);
    const from = Math.max(l.x0, all.slice(0, i).reverse().find(calm)?.x1 ?? l.x0);
    const to = Math.min(l.x1, all.slice(i).find(calm)?.x0 ?? l.x1);
    const [left, right] = [rows[n][k - 1], rows[n][k + 1]];
    return to - from < wide * 0.3 || (left && calm(left) && from - left.x1 > wide) || (right && calm(right) && right.x0 - to > wide);
  }))));
  const known = all.filter((l) => !lost.has(l));
  known.slice(1).forEach((b, i) => {
    const a = known[i];
    if (a.x1 <= b.x0) return;
    const uneven = (x: number) => Math.abs(x - a.x0 - (b.x1 - x));
    const [x] = [b.x0, a.x1].filter((v) => v > a.x0 && v < b.x1).sort((p, q) => uneven(p) - uneven(q));
    if (x !== undefined) a.x1 = b.x0 = x;
  });
  return words.map((w, n) => {
    const letters = rows[n];
    const others = (list: Letter[][]) => list.flat().filter((l) => !lost.has(l));
    const [before, after] = [others(rows.slice(0, n)).at(-1), others(rows.slice(n + 1))[0]];
    for (let a = 0; a < letters.length; a++) if (known.length && lost.has(letters[a])) {
      let b = a;
      while (lost.has(letters[b])) b++;
      // Соседи по слову стоят вплотную, а от чужих слов держимся подальше
      let [from, to] = [letters[a - 1]?.x1, letters[b]?.x0];
      const need = wide * (b - a);
      if (from === undefined && to === undefined) from = before && after ? (before.x1 + after.x0 - need) / 2 : before ? before.x1 + wide / 2 : after.x0 - wide / 2 - need;
      from ??= Math.max(to! - need, before?.x1 ?? 0);
      to ??= Math.min(from + need, after?.x0 ?? Infinity);
      const step = Math.max(1, (to - from) / (b - a));
      for (let i = a; i < b; i++) Object.assign(letters[i], { x0: from + step * (i - a), x1: from + step * (i - a + 1) });
      a = b;
    }
    return { ...w, letters };
  });
}

const clarity = (letters: Letter[]) => letters.reduce((n, l) => n + (/[\p{L}\p{N}]/u.test(l.c) ? l.p ** 2 : 0), 0);

/** Не столбцы ли это: лист стоит прямо, а пишут на нём сверху вниз */
async function columns(probe: Strip[], whole: (list: Strip[]) => Promise<Letter[][]>, by: Hands): Promise<boolean> {
  const lying = await whole(probe);
  const stood = await by.see(probe.map((s, i) => stoodUp(s, lying[i])), 'han');
  return clarity(signsOf(stood.flat())) > clarity(signsOf(lying.flat())) / 2;
}

/** Полоса вырезана вдоль строки, но с какого конца её читать, по снимку не видно. Верный конец — тот, с которого чтец увереннее */
async function rightWay(strips: Strip[], side: boolean, by: (list: Strip[]) => Promise<Heard[][]>, plain: (s: Strip) => Strip, upright: boolean): Promise<{ strips: Strip[]; heard: Heard[][]; turn: number }> {
  const done = new Map<Strip, Heard[]>();
  const hear = async (list: Strip[]) => {
    const fresh = list.filter((s) => !done.has(s));
    if (fresh.length) (await by(fresh)).forEach((words, i) => done.set(fresh[i], words));
  };
  const others = new Map<Strip, Strip>();
  const other = (s: Strip) => others.get(s) ?? others.set(s, plain(flipped(s))).get(s)!;
  const clear = (list: Strip[]) => clarity(list.flatMap((s) => done.get(s)!.flatMap((w) => w.letters)));
  const backwards = async (list: Strip[]) => {
    const back = list.map(other);
    await hear([...list, ...back]);
    return clear(back) > clear(list) * 1.3;
  };
  const main = strips.filter((s) => steep(s) === side);
  // Прямой лист почти всегда прямой, поэтому сначала читаем его, а сомневаемся потом
  if (!side) await hear(main);
  const back = !upright && main.length > 0 && (side || mean(main.flatMap((s) => done.get(s)!.flatMap((w) => w.letters))) < FINE) && (await backwards(longest(main)));
  // Подписи поперёк листа: у таблиц так пишут названия узких колонок
  const cross = strips.filter((s) => steep(s) !== side);
  await hear([...cross, ...cross.map(other)]);
  const right = strips.map((s) => ((steep(s) === side ? back : clear([other(s)]) > clear([s]) * 1.3) ? other(s) : s));
  await hear(right);
  return { strips: right, heard: right.map((s) => done.get(s)!), turn: upright ? 0 : side ? (back ? 90 : 270) : back ? 180 : 0 };
}

/** Свести чтение Tesseract с тем, что в сомнительных местах прочла нейросеть */
async function together(strips: Strip[], heard: Heard[][], scripts: Script[], letters: Set<string>, by: Hands): Promise<ReadWord[][]> {
  const tess = heard.map((list) => list.filter((w) => w.letters.length).map((w) => w.letters.flatMap(single)));
  const tongue = { scripts, letters, home: homeOf(tess, scripts) };
  const gone = ghosts(strips, tess);
  const live = strips.map((s) => s.cells.filter((c) => !gone.has(c)));
  const inside = (i: number) => (l: Letter) => live[i].some((c) => middle(l) >= c.x && middle(l) < c.x + c.w);
  const known = tess.map((list, i) => list.filter((w) => w.every(inside(i))));
  const spans = strips.map((s, i) => (live[i].length ? doubts(s.look, known[i], tongue.home).filter(([a, b]) => live[i].some((c) => b > c.x && a < c.x + c.w)) : []));
  const parts = strips.flatMap((s, i) => spans[i].map((span) => ({ i, from: span[0], part: piece(s, ...span), kind: modelFor(span, known[i], tongue.home) })));
  const net = strips.map((): Letter[] => []);
  for (const kind of new Set(parts.map((p) => p.kind))) {
    const own = parts.filter((p) => p.kind === kind);
    (await by.see(own.map((p) => p.part), kind)).forEach((letters, k) => net[own[k].i].push(...letters.map((l) => ({ ...l, x0: l.x0 + own[k].from, x1: l.x1 + own[k].from }))));
  }
  // На сотню строк уходят десятые доли секунды, а делается это там же, где рисуется окно
  const rest = breather();
  const out: ReadWord[][] = [];
  for (const [i, s] of strips.entries()) {
    out.push(live[i].length ? blend(spaced(known[i]), net[i].filter(inside(i)), s.look, tongue, spans[i]) : []);
    await rest();
  }
  return out;
}

/** Tesseract иногда отдаёт два знака как один: «fi», «№». Делим место поровну */
const single = (l: Letter): Letter[] => {
  const all = [...l.c];
  const step = (l.x1 - l.x0) / all.length;
  return all.map((c, i) => ({ c, p: l.p, x0: l.x0 + step * i, x1: l.x0 + step * (i + 1) }));
};

const spaced = (words: Letter[][]): Letter[] => words.flatMap((w, i) => (i ? [{ c: ' ', p: 0.9, x0: words[i - 1][words[i - 1].length - 1].x1, x1: w[0].x0 }, ...w] : w));
