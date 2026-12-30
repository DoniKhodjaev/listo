import { beforeAll, describe, expect, it, vi } from 'vitest';
import { pageWords, type Word } from '@/core/layout';
import { bake } from '@/core/ops/bake';
import { withPdfium, type Patch } from '@/core/pdfium';
import { knownOf, readied, rewrite, type Known, type Rewrite, type Since } from '@/core/scan/retype';
import { installNodeEnv } from './node-env';
import { snap, text, type Line } from './snapped';

beforeAll(installNodeEnv);

const LINE: Line[] = [
  ['Цена товара составит сорок рублей, включая налог.', 50, 100],
  ['Оплата производится в течение десяти дней.', 50, 140],
];

/** Страница глазами человека, который на ней правит */
const editing = async <T>(work: (o: { edit(was: string, now: string): Rewrite; gone(...words: string[]): Patch[]; write(list: Rewrite[], since?: Since): ReturnType<typeof rewrite>; ready(list: Rewrite[]): Promise<void>; known: Known; at(word: string): Word; shots(): number }) => Promise<T>): Promise<T> => withPdfium(await snap(LINE), async (d) => {
  const all = pageWords(d.glyphs(0));
  const at = (t: string) => all.find((w) => w.text === t)!;
  const known = await knownOf(d, 0);
  const shot = vi.spyOn(d, 'shot');
  const frame = (words: Word[]) => ({ x: words[0].x, y: words[0].y, w: words.at(-1)!.x + words.at(-1)!.w - words[0].x, h: words[0].h });
  return work({
    at, known,
    edit(was, now) {
      const words = was.split(' ').map(at);
      return { words, was, now, box: frame(words) };
    },
    gone: (...words) => known.scan.see(words.map(at)).patches,
    // Каждая просьба приходит в движок отдельной посылкой, поэтому слова в ней всегда новые
    write: (list, since) => rewrite(d, 0, structuredClone(list), { known, ...since }),
    ready: (list) => readied(d, 0, structuredClone(list), { known }),
    shots: () => shot.mock.calls.length,
  });
});
const typed = (list: Patch[]) => list.filter((p) => p.as).map((p) => p.as!.text);

describe('всё, что исправили на странице скана, вписывается в снимок вместе', () => {
  it('две правки в одной строке не мешают друг другу', async () => {
    const { patches, loose } = await editing(({ write, edit }) => write([edit('товара', 'топлива'), edit('сорок рублей,', 'сто сорок рублей,')]));
    expect(loose).toEqual([]);
    expect(typed(patches)).toEqual(['топлива', 'сто']);
    const places = patches.map((p) => p.layer!).sort((a, b) => a.x - b.x);
    expect(places.map((w) => w.text)).toEqual(['топлива', 'составит', 'сто', 'сорок', 'рублей,', 'включая', 'налог.']);
    places.slice(1).forEach((w, i) => expect(w.x - places[i].x - places[i].w).toBeGreaterThan(1));
  });

  it('надпись, которая не поместилась, ляжет поверх снимка, а остальные вписываются в него и её обходят', async () => {
    const { patches, loose, at } = await editing(async ({ write, edit, gone, at }) => ({ at, ...(await write([edit('товара', 'высококвалифицированных электрогазосварщиков'), edit('Цена', 'Цены'), edit('налог.', 'сбор.')], { gone: gone('сорок'), busy: gone('сорок') })) }));
    expect(loose).toEqual([0]);
    expect(typed(patches)).toEqual(['Цены', 'сбор.']);
    const { x, w } = patches[0].layer!;
    expect(x + w).toBeLessThan(at('товара').x);
  });

  it('надпись, составленная не из слов снимка, ложится поверх него', async () => {
    const { patches, loose } = await editing(({ write, edit }) => write([{ ...edit('товара', 'топлива'), was: 'товар' }]));
    expect({ patches, loose }).toEqual({ patches: [], loose: [0] });
  });

  it('второй раз то же самое место не рассматривается', async () => {
    const [first, again] = await editing(async ({ write, edit }) => {
      const now = await write([edit('товара', 'топлива')]);
      return [now, await write([edit('товара', 'топлива'), edit('десяти', 'пяти')])];
    });
    expect(typed(again.patches)).toEqual(['топлива', 'пяти']);
    expect(again.patches[0]).toBe(first.patches[0]);
  });

  it('место рассматривают, пока человек набирает: потом остаётся только вписать', async () => {
    const [before, after, { patches }] = await editing(async ({ write, ready, edit, shots }) => {
      await ready([edit('товара', 'товара')]);
      const seen = shots();
      const now = await write([edit('товара', 'топлива')]);
      return [seen, shots(), now] as const;
    });
    expect(before).toBeGreaterThan(0);
    expect(after).toBe(before);
    expect(typed(patches)).toEqual(['топлива']);
  });

  it('в большой надписи заранее рассматривают только то место, которое уже поменяли', async () => {
    const seen = await editing(async ({ ready, edit, shots }) => {
      await ready([edit('Цена товара составит', 'Цена товара составит')]);
      const idle = shots();
      await ready([edit('Цена товара составит', 'Цена топлива составит')]);
      return [idle, shots()];
    });
    expect(seen).toEqual([0, 1]);
  });

  it('заранее рассматривают место последней надписи списка, а остальные только учитывают', async () => {
    const seen = await editing(async ({ ready, write, edit, shots }) => {
      await ready([edit('десяти', 'пяти'), edit('товара', 'товара')]);
      const one = shots();
      // Порядок надписей места не меняет
      await write([edit('товара', 'топлива'), edit('десяти', 'пяти')]);
      return [one, shots()];
    });
    expect(seen).toEqual([1, 2]);
  });

  it('вид слова на том же снимке второй раз не подбирают', async () => {
    const [first, again, grown] = await editing(async ({ write, edit, known }) => {
      const now = await write([edit('товара', 'топлива')]);
      const tried = known.fits.size;
      known.done.clear();
      known.open.clear();
      return [now, await write([edit('товара', 'топлива')]), known.fits.size - tried];
    });
    expect(again).toEqual(first);
    expect(grown).toBe(0);
  });

  it('в файл ложатся и буквы на снимке, и слова для поиска', async () => {
    const { patches } = await editing(({ write, edit }) => write([edit('товара', 'топлива'), edit('десяти', 'пяти')]));
    const out = await text(await bake(await snap(LINE), { objects: [], erase: { 0: { scan: patches } }, assets: {} }, { progress() {} }));
    expect(out.map((w) => w.text).join(' ')).toBe('Цена топлива составит сорок рублей, включая налог. Оплата производится в течение пяти дней.');
    expect(out.every((w) => w.hidden)).toBe(true);
  });
});
