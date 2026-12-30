import { degrees } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { withPdfium } from '@/core/pdfium';
import { toGray } from '@/core/pixels';
import { decode, type Letter } from '@/core/ocr/letters';
import { findStrips, readLetters } from '@/core/ocr/net';
import { toPage } from '@/core/ocr/strips';
import { makePdf } from './fixtures';
import { installNodeEnv } from './node-env';

const said = (list: Letter[]) => list.map((l) => l.c).join('');

describe('Ответ нейросети по буквам', () => {
  // Столбцы ответа: пусто, а, б, пробел
  const chars = ['а', 'б'];
  const answer = (rows: number[][]) => Float32Array.from(rows.flat());

  it('повторы одной буквы склеивает, а разделённые пустотой оставляет', () => {
    const list = decode(answer([[0.1, 0.9, 0, 0], [0.2, 0.7, 0.1, 0], [0.9, 0.1, 0, 0], [0, 0.8, 0.2, 0], [0, 0.1, 0.9, 0], [0, 0, 0.1, 0.9]]), 6, 4, chars, 10);
    expect(said(list)).toBe('ааб ');
    expect(list[0]).toMatchObject({ p: expect.closeTo(0.9), x0: 0, x1: 20 });
    expect(list[1]).toMatchObject({ p: expect.closeTo(0.8), x0: 30, x1: 40 });
  });

  it('помнит, что ещё могло стоять на месте буквы', () => {
    const [l] = decode(answer([[0.05, 0.55, 0.4, 0]]), 1, 4, chars, 8);
    expect(l.c).toBe('а');
    expect(l.also).toEqual([['б', expect.closeTo(0.4)]]);
  });
});

describe('Поиск и чтение строк', () => {
  beforeAll(installNodeEnv);
  const text = ['Счёт на оплату № 1836 от 09.10.2026', 'Поставщик обязуется передать товар в собственность', 'Покупателя, а Покупатель принять и оплатить его.', 'Order confirmation: 24 items, total £4,850.00'];
  const shot = async (scale: number) => withPdfium(await makePdf({ pages: 1, text: () => text }), (d) => d.render(0, scale));

  it('находит на странице все строки и читает их без ошибок', async () => {
    const r = await shot(200 / 72);
    const { strips, side } = await findStrips({ data: toGray(r), width: r.width, height: r.height });
    expect(side).toBe(false);
    expect(strips).toHaveLength(4);
    const sorted = [...strips].sort((a, b) => toPage(a, 0, 40)[1] - toPage(b, 0, 40)[1]);
    const read = await readLetters(sorted.map((s) => ({ data: s.lum, width: s.w, height: s.h })), 'cyrillic');
    expect(read.map(said)).toEqual(text);
    // Буква стоит там же, где на листе: первая у левого поля, 60 точек от края
    const first = read[1][0];
    expect(toPage(sorted[1], (first.x0 + first.x1) / 2, 40)[0] / (200 / 72)).toBeCloseTo(64, -1);
  });

  it('видит, что лист лежит на боку', async () => {
    const r = await shot(150 / 72);
    const g = toGray(r);
    const data = new Uint8Array(g.length);
    for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) data[x * r.height + r.height - 1 - y] = g[y * r.width + x];
    const { strips, side } = await findStrips({ data, width: r.height, height: r.width });
    expect(side).toBe(true);
    expect(strips).toHaveLength(4);
  });

  it('план с вертикальными размерами и обложку с припиской вдоль поля на бок не кладёт', async () => {
    const lying = async (rows: [text: string, x: number, y: number, size: number, turn?: number][]) => {
      const file = await makePdf({ pages: 1, text: () => [], draw: async (doc, book) => {
        const font = await book.file('LiberationSans-Regular.ttf');
        for (const [text, x, y, size, turn] of rows) doc.getPage(0).drawText(text, { x, y: 840 - y, size, font, rotate: degrees(turn ?? 0) });
      } });
      const r = await withPdfium(file, (d) => d.render(0, 150 / 72));
      return (await findStrips({ data: toGray(r), width: r.width, height: r.height })).side;
    };
    const sizes = ['4200 мм', '3150 мм', '2800 мм', '5400 мм', '1200 мм', '3600 мм'];
    expect(await lying([['План 1 этажа', 60, 60, 12], ['3000', 120, 715, 10], ['2500', 230, 715, 10], ['4100', 340, 715, 10], ...sizes.map((t, i): [string, number, number, number, number] => [t, 80 + (i % 2) * 440, 230 + i * 90, 10, 90])])).toBe(false);
    expect(await lying([['ОТЧЁТ', 220, 120, 28], ['за 2026 год', 230, 160, 18], ['Не подлежит копированию и передаче третьим лицам без согласия общества', 40, 700, 10, 90]])).toBe(false);
  });

  it('на пустом листе строк не находит', async () => {
    expect(await findStrips({ data: new Uint8Array(800 * 1100).fill(250), width: 800, height: 1100 })).toEqual({ strips: [], side: false });
  });
});
