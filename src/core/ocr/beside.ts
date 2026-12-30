/**
 * Лист, где рядом с иероглифами стоит другое письмо. Иероглифы берём у своей модели, а полосы без них отдаём тем, кто знает
 * остальное. Модель большая, и на листе, где иероглифов почти нет, ей достаются только места, на которых запнулся Tesseract.
 */
import { doubts } from './ask';
import { bitten, parted, signsOf } from './han';
import type { Letter } from './letters';
import type { Hands, Heard } from './sheet';
import { inky, longest, piece, TALL, type Strip } from './strips';

interface Spot { s: Strip; from: number; to: number }
const middle = (l: Letter) => (l.x0 + l.x1) / 2;

export function beside(by: Hands, rest: string[]) {
  /** Надписи иероглифами и полоса без них */
  const parts = new Map<Strip, { words: Heard[]; bare: Strip }>();

  const see = async (spots: Spot[]): Promise<Letter[][]> => {
    const all = spots.length ? await by.see(spots.map(({ s, from, to }) => piece(s, from, to)), 'han') : [];
    return all.map((letters, i) => letters.map((l) => ({ ...l, x0: l.x0 + spots[i].from, x1: l.x1 + spots[i].from })));
  };

  async function hear(list: Strip[]): Promise<Heard[][]> {
    const seen = new Map(list.map((s): [Strip, Letter[]] => [s, []]));
    const add = async (spots: Spot[]) => (await see(spots)).forEach((letters, i) => seen.get(spots[i].s)!.push(...letters));
    const full = (s: Strip): Spot => ({ s, from: 0, to: s.w });
    const words = new Map<Strip, Heard[]>();

    const probe = longest(list);
    await add(probe.map(full));
    const others = list.filter((s) => !probe.includes(s));
    if (signsOf(probe.flatMap((s) => seen.get(s)!)).length > 2) await add(others.map(full));
    else {
      (await by.hear(list, rest)).forEach((heard, i) => words.set(list[i], heard));
      await add(others.flatMap((s) => doubts(s.look, words.get(s)!.filter((w) => w.letters.length).map((w) => w.letters), null).map(([from, to]) => ({ s, from, to }))));
    }
    await again(seen);

    for (const s of list) parts.set(s, parted(seen.get(s)!, s));
    const left = list.filter((s) => inky(parts.get(s)!.bare) && (parts.get(s)!.words.length || !words.has(s)));
    const heard = await by.hear(left.map((s) => parts.get(s)!.bare), rest);
    left.forEach((s, i) => words.set(s, heard[i]));
    return list.map((s) => [...(inky(parts.get(s)!.bare) ? words.get(s)! : []), ...parts.get(s)!.words]);
  }

  /** Перечитать надписи, в которых модель пропустила знак. Добавляем только его: чужие буквы рядом она и во второй раз не знает */
  async function again(seen: Map<Strip, Letter[]>): Promise<void> {
    const spots = [...seen].flatMap(([s, letters]) => parted(letters, s).words.flatMap((w): Spot[] => {
      const at = bitten(w, s);
      return at ? [{ s, from: at[0], to: at[1] }] : [];
    }));
    const near = (a: Letter, b: Letter) => Math.abs(middle(a) - middle(b)) < TALL * 0.3;
    (await see(spots)).forEach((letters, i) => {
      const { s } = spots[i];
      const known = seen.get(s)!;
      const lost = signsOf(letters).filter((l) => l.p > 0.75 && !signsOf(known).some((x) => near(x, l)));
      if (lost.length) seen.set(s, [...known.filter((x) => !lost.some((l) => near(x, l))), ...lost].sort((a, b) => a.x0 - b.x0));
    });
  }

  return { parts, hear };
}
