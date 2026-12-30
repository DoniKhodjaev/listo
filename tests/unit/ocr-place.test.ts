import { describe, expect, it } from 'vitest';
import { dotted, place } from '@/core/ocr/place';
import { HIGH, read, sheet as laid, STEP, WIDE, type Row } from './ocr-page';

/** Точек снимка в пункте: 300 точек на дюйм */
const SCALE = 300 / 72;
const sheet = (rows: Row[]) => {
  const { strips } = laid(rows);
  return { strips, words: strips.map((s) => read(s, rows)) };
};
const near = (got: number | undefined, px: number, by = 1.5) => expect(Math.abs(got! * SCALE - px), `${(got! * SCALE).toFixed(1)} вместо ${px}`).toBeLessThan(by);

describe('Место слов на странице', () => {
  it('рамка кончается вместе с краской, базовая линия идёт под буквами без хвостов', () => {
    const { strips, words } = sheet([{ text: 'Договор первый', x: 100, y: 200 }]);
    const [a, b] = place(strips, words, SCALE);
    expect([a.text, b.text]).toEqual(['Договор', 'первый']);
    near(a.x, 100);
    near(a.w, 6 * STEP + WIDE, 2);
    near(b.x, 100 + 8 * STEP);
    for (const w of [a, b]) near(w.by, 200);
    near(a.y, 200 - HIGH, 2);
    near(a.h, HIGH + 10, 3);
    expect(a.angle).toBeUndefined();
    // Рост заглавных — около 0,69 кегля
    expect(a.size).toBeCloseTo(HIGH / 0.69 / SCALE, 0);
  });

  it('на чуть наклонённом листе слова остаются прямыми, но стоят на своей высоте', () => {
    const turn = 3;
    const { strips, words } = sheet([{ text: 'Договор первый Договор первый', x: 100, y: 200, turn }]);
    const list = place(strips, words, SCALE);
    const slope = Math.tan((turn * Math.PI) / 180);
    for (const w of list) {
      expect(w.angle).toBeUndefined();
      near(w.by, 200 + (w.x * SCALE + (w.w * SCALE) / 2 - 100) * slope, 2.5);
    }
  });

  it('строке, которая идёт сверху вниз, даёт угол и начало первой буквы', () => {
    const { strips, words } = sheet([{ text: 'Договор первый', x: 600, y: 100, turn: 90 }]);
    const [a] = place(strips, words, SCALE);
    expect(a.angle).toBeCloseTo(90, 0);
    near(a.bx, 600, 2);
    near(a.by, 100, 2);
    expect(a.h).toBeGreaterThan(a.w * 2);
    near(a.x, 600 - 10, 3);
  });

  it('слово, которое пишут справа налево, занимает своё место, а не нулевую ширину', () => {
    const { strips, words } = sheet([{ text: 'Договор первый', x: 100, y: 200 }]);
    // Буквы идут в порядке чтения: первая стоит правее всех
    const back = [words[0].map((w) => ({ ...w, letters: [...w.letters].reverse() })).reverse()];
    const [b, a] = place(strips, back, SCALE);
    near(a.x, 100);
    near(a.w, 6 * STEP + WIDE, 2);
    near(b.x, 100 + 8 * STEP);
    near(b.w, 5 * STEP + WIDE, 2);
  });

  it('кружок в начале пункта узнаёт по форме, даже если его прочли буквой или не прочли вовсе', () => {
    const { strips, words } = sheet([{ text: 'Договор первый', x: 160, y: 200, dot: 40 }, { text: 'Договор первый', x: 160, y: 300, dot: 40 }]);
    const cell = strips[0].cells[0];
    const x0 = cell.x + (120 - cell.from) / cell.k;
    words[0].unshift({ text: '®', letters: [{ c: '®', p: 0.5, x0, x1: x0 + 17 }], trust: 0.5 });
    const list = place(strips, words, SCALE);
    expect(list.map((w) => w.text)).toEqual(['•', 'Договор', 'первый', '•', 'Договор', 'первый']);
    near(list[0].x, 120, 2);
    near(list[3].x, 120, 2);
    near(list[0].by, 200);
    expect(list[0].size).toBeCloseTo(list[1].size!, 3);
  });

  it('запятую, букву «о» и одинокую точку за кружок не принимает', () => {
    const { strips, words } = sheet([{ text: 'о договоре', x: 100, y: 200 }]);
    expect(place(strips, words, SCALE).map((w) => w.text)).toEqual(['о', 'договоре']);
  });

  it('иероглиф занимает почти весь кегль и опускается чуть ниже базовой линии', () => {
    const { strips, words } = sheet([{ text: '本契約書田中一郎', x: 100, y: 200 }]);
    const [a] = place(strips, words, SCALE);
    const em = HIGH / 0.92;
    expect(a.size! * SCALE).toBeCloseTo(em, -0.5);
    near(a.by, 200 - em * 0.08, 2);
  });

  it('размеры, которые отличаются от обычного только из-за измерения, приводит к нему', () => {
    // В одних строчных рост заглавных виден только по догадке, поэтому средняя строка сама по себе вышла бы другого размера
    const rows = [{ text: 'ДОГОВОР первый', x: 100, y: 200 }, { text: 'второй срок', x: 100, y: 300 }, { text: 'ДОГОВОР третий', x: 100, y: 400 }];
    const { strips, words } = sheet(rows);
    const alone = strips.map((s, i) => place([s], [words[i]], SCALE)[0].size!);
    expect(Math.max(...alone) - Math.min(...alone)).toBeGreaterThan(0.1);
    expect(new Set(place(strips, words, SCALE).map((w) => w.size!.toFixed(2))).size).toBe(1);
  });

  it('точки оглавления, стёртые перед чтением, возвращает в свою строку', () => {
    const { strips, words } = sheet([{ text: 'Глава первая', x: 100, y: 200 }, { text: 'Глава вторая', x: 100, y: 300 }]);
    const list = place(strips, words, SCALE);
    const all = dotted(list, [{ x: 400, y: 194, w: 300, h: 6, count: 25 }, { x: 400, y: 594, w: 300, h: 6, count: 25 }], SCALE);
    expect(all).toHaveLength(5);
    expect(all[4]).toMatchObject({ text: '.'.repeat(25), size: list[0].size, by: list[0].by });
    near(all[4].x, 400);
  });
});
