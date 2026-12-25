import { describe, expect, it } from 'vitest';
import { pageBlocks, type Paragraph, type TableBlock } from '@/core/layout';
import type { Glyph } from '@/core/pdfium';

/** Строка из букв одинаковой ширины: половина кегля на букву */
const type = (text: string, x: number, by: number, size = 11, bold = false): Glyph[] => [...text].map((c, i) => ({
  c, x: x + i * size * 0.5, y: by - size * 0.75, w: size * 0.5, h: size, bx: x + i * size * 0.5, by, adv: size * 0.5, size, angle: 0, bold, italic: false, serif: false, mono: false, font: 'Arial', color: '#000000',
}) as unknown as Glyph);
const put = (lines: [text: string, x: number, by: number, size?: number, bold?: boolean][]) => lines.flatMap((l) => [...type(...l), ...type(' ', l[1] + l[0].length * (l[3] ?? 11) * 0.5, l[2], l[3])]);
const texts = (g: Glyph[]) => pageBlocks(g, 595).map((b) => (b.kind === 'table' ? (b as TableBlock).rows.map((r) => r.cells.map((c) => c.text)) : (b as Paragraph).lines.map((l) => l.text).join(' / ')));

describe('короткие колонки', () => {
  const columns: Parameters<typeof put>[0] = [
    ['Come and see how a sheet of paper is', 57, 264], ['The tour lasts forty minutes and starts', 311, 264],
    ['made. Our masters will show every step,', 57, 281], ['every hour. Children are welcome with their', 311, 281],
    ['from wet pulp to the finished sheet. You', 57, 298], ['parents. Admission is free, but please book', 311, 298],
    ['can make one yourself and take it home', 57, 315], ['a place in advance.', 311, 315],
    ['today.', 57, 332],
  ];
  it('четыре строки рядом читаются по колонкам, а таблица под ними остаётся таблицей', () => {
    const [left, right, title, table] = texts(put([
      ...columns, ['Program', 57, 380, 16, true],
      ['Time', 66, 416], ['What happens', 137, 416], ['Where', 422, 416],
      ['10:00', 66, 446], ['Opening and a short tour', 137, 446], ['Main hall', 422, 446],
      ['11:30', 66, 476], ['How watermarks are made', 137, 476], ['Second floor', 422, 476],
    ]));
    expect(left).toMatch(/^Come and see .* \/ today\.$/);
    expect(right).toMatch(/^The tour lasts .* \/ a place in advance\.$/);
    expect(title).toBe('Program');
    expect(table).toEqual([['Time', 'What happens', 'Where'], ['10:00', 'Opening and a short tour', 'Main hall'], ['11:30', 'How watermarks are made', 'Second floor']]);
  });
  it('таблица с ячейками в две строки за колонки не сходит', () => {
    const rows = (y: number, a: [string, string], b: [string, string]): Parameters<typeof put>[0] => [[a[0], 57, y], [b[0], 311, y], [a[1], 57, y + 14], [b[1], 311, y + 14]];
    const got = texts(put([
      ...rows(200, ['The supplier delivers the goods to the', 'warehouse of the buyer'], ['The buyer pays for the goods within the', 'five days after delivery']),
      ...rows(250, ['The supplier replaces every sheet that', 'turned out to be damaged'], ['The buyer checks the goods on the day', 'when they have arrived']),
    ]));
    expect(got.filter((x) => typeof x === 'string' && x.includes('/ The supplier'))).toEqual([]);
  });
});

describe('перенос строки', () => {
  it('заголовок в три строки и абзац с рваным краем не рвутся', () => {
    expect(texts(put([
      ['День открытых', 57, 81, 27, true], ['дверей в бумажной', 57, 111, 27, true], ['мастерской', 57, 141, 27, true],
      ['Приходите посмотреть, как делают', 57, 200], ['бумагу. Мастера покажут каждый шаг: от', 57, 217], ['мокрой массы до готового листа.', 57, 234],
      ['Мастерская стоит в десяти минутах ходьбы от вокзала, за зданием есть парковка.', 57, 290],
    ])).slice(0, 2)).toEqual(['День открытых / дверей в бумажной / мастерской', 'Приходите посмотреть, как делают / бумагу. Мастера покажут каждый шаг: от / мокрой массы до готового листа.']);
  });
  it('список без точек и цифр остаётся списком', () => {
    expect(texts(put([
      ['бумага А4', 57, 200], ['картон для обложек', 57, 217], ['краска', 57, 234], ['клей и нитки', 57, 251],
      ['Всё это лежит на складе и отпускается по накладной в тот же день, когда пришла оплата.', 57, 290],
    ])).slice(0, 4)).toEqual(['бумага А4', 'картон для обложек', 'краска', 'клей и нитки']);
  });
});
