import { beforeAll, describe, expect, it } from 'vitest';
import { bendOf, type Foot } from '@/core/scan/bend';
import { withPdfium } from '@/core/pdfium';
import { retype } from '@/core/scan/retype';
import { scanned } from '@/core/scanned';
import { installNodeEnv } from './node-env';
import { apart, H, shoot, snap, swap, text, W, type Line } from './snapped';

/** У корешка книги и на мятом листе строки гнутся, и новое слово должно идти вместе со своей строкой */

beforeAll(installNodeEnv);

/** Случайные числа от −1 до 1, у которых каждый запуск одинаков */
const dice = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 31 - 1;
};
/** Лист из строк по десять слов. at — на какой высоте лежит точка строки, off — промах распознавателя */
const page = (at: (x: number, y: number) => number, { rows = 14, off = 0 } = {}): Foot[][] => {
  const next = dice(5);
  return Array.from({ length: rows }, (_, r) => Array.from({ length: 10 }, (_, i): Foot => {
    const x = 60 + i * 50 + next() * 12;
    return { x, y: at(x, 80 + r * 16) + next() * off, size: 11 };
  }));
};
/** Край листа у корешка приподнят */
const spine = (x: number, y: number) => y + 0.01 * x - 14 * Math.exp(-x / 90);
const steep = (x: number) => 0.01 + (14 / 90) * Math.exp(-x / 90);

describe('изгиб строк', () => {
  it('у корешка наклон строки меняется от слова к слову, и виден он по всем соседним строкам', () => {
    const bend = bendOf(page(spine, { off: 0.15 }))!;
    for (const x of [60, 110, 200, 350, 510]) expect(Math.abs(bend(x, 170)! - steep(x)), `${x}`).toBeLessThan(0.012);
  });

  it('у номера внизу страницы соседних строк нет, и его наклон видно по тем, что выше, а вдали от всех слов ответа нет', () => {
    const bend = bendOf(page(spine, { off: 0.15 }))!;
    expect(Math.abs(bend(110, 800)! - steep(110))).toBeLessThan(0.012);
    expect(bend(1100, 170)).toBeNull();
  });

  it.each([
    ['ровный', page((_, y) => y)], ['лежит криво', page((x, y) => y + x * 0.03)], ['снят сбоку, и строки расходятся веером', page((x, y) => y + x * (y - 200) * 0.0002)],
    ['ровный, а распознаватель промахивается', page((_, y) => y, { off: 1.2 })], ['ровный, и строк всего две', page((_, y) => y, { rows: 2, off: 1.2 })],
  ])('лист %s: изгиба нет', (_, rows) => expect(bendOf(rows)).toBeNull());
});

const TEXT = ['Поставщик передаёт, а', 'Общество принимает по', '«Каталог», и товар по', 'Накладная подписана', 'сторонами в двух', 'экземплярах, по одному', 'для каждой стороны, и', 'действует до полного', 'исполнения договора'];
const REST = ['Покупатель принимает оборудование', 'описи мебель, технику и посуду, а', 'описи сдаёт на склад, где его ждут', 'и передана в бухгалтерию в срок', 'подлинных и одинаковых по силе', 'для архива и для бухгалтерии, а', 'копия остаётся у нотариуса до', 'расчёта между сторонами и до', 'в полном объёме и в указанный'];
const lines = (o: Record<string, string> = {}): Line[] => TEXT.map((t, i): Line => [Object.entries(o).reduce((s, [a, b]) => s.replace(a, b), `${t} ${REST[i]}`), 30, 60 + i * 16, 11]);
const curl = { bent: (x: number) => -9 * Math.exp(-x / 60), seed: 'корешок' };

describe('правка у корешка книги', () => {
  it('каждое слово знает наклон своей строки в этом месте', async () => {
    const lean = await withPdfium(await snap(lines(), curl), async (d) => {
      const s = await scanned(d, 0);
      const row = s.rows.find((r) => r.was.some((w) => w.text === 'Общество'))!;
      return s.see([row.was[0], row.was.at(-1)!]).patches.map((p) => p.lean ?? 0);
    });
    expect(lean[0]).toBeGreaterThan(0.05);
    expect(Math.abs(lean[1])).toBeLessThan(0.012);
  });

  it.each([['Общество', 'Компания', 1], ['«Каталог»,', '«Перечень»,', 2], ['Накладная', 'Квитанция', 3], ['Поставщик', 'Продавец', 0]])('%s → %s: лист такой же, как если бы новое слово стояло на нём сразу', async (from, to, n) => {
    const [now, want] = [await swap(await snap(lines(), curl), from, to), await snap(lines({ [from]: to }), curl)];
    expect((await text(now)).map((w) => w.text)).toEqual((await text(want.bytes)).map((w) => w.text));
    const [a, b] = [await shoot(now), await shoot(want.bytes)];
    // На ровном листе такие же замены отличаются от настоящих на 4,4–5,8
    expect(apart(a, b, { x: 20, y: 60 + n * 16 - 14, w: 90, h: 18 })).toBeLessThan(8);
    expect(apart(a, b, { x: 0, y: 0, w: W, h: H })).toBeLessThan(0.4);
  });

  it('строка у корешка наклонена, а буквы стоят прямо: и у короткого слова, и у переехавшего дальше', async () => {
    await withPdfium(await snap(lines(), curl), async (d) => {
      const { rows } = await scanned(d, 0);
      for (const [from, to] of [['и', 'но'], ['Общество', 'Компания и филиал']]) {
        const word = rows.flatMap((r) => r.was).find((w) => w.text === from)!;
        const typed = (await (await retype(d, 0, [word]))(new Map([[word, to]]))).flatMap((p) => (p.as ? [p.as] : []));
        expect(typed).toHaveLength(to.split(' ').length);
        for (const { text, lean, angle } of typed) expect(Math.abs(lean + Math.tan((angle * Math.PI) / 180)), `${text} ${angle}`).toBeLessThan(0.012);
      }
    });
  });

  it('вместо слова встают четыре, и каждое наклонено так, как строка идёт под ним, а соседнее, уехав вправо, тоже идёт вместе с ней', async () => {
    const row = (first: string): Line[] => [...lines(), [`${first} подписана в срок`, 30, 220, 11]];
    const [now, want] = [await swap(await snap(row('Опись'), curl), 'Опись', 'Накладная с описью тоже'), await snap(row('Накладная с описью тоже'), curl)];
    const [a, b] = [await shoot(now), await shoot(want.bytes)];
    const off = (x: number, w: number) => apart(a, b, { x, y: 220 - 14, w, h: 18 });
    for (const x of [30, 71, 112]) expect(off(x, 41), `${x}`).toBeLessThan(9);
    // Буквы соседа не поворачивали и не размывали, поэтому каждая стоит на строке с точностью до точки
    expect(off(153, 60)).toBeLessThan(13);
  });
});
