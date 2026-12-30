import { describe, expect, it } from 'vitest';
import { airy, barsOf, barUnder, underOf } from '@/core/scan/bars';
import type { Paper } from '@/core/scan/paper';

/** Как отличить черту под словом от всего, что на неё похоже: по одним только закрашенным точкам */

describe('черты в одном ряду точек', () => {
  const find = (dark: (x: number) => boolean) => barsOf(dark, 0, 100, 20);
  it('краска подряд дальше кегля — черта, а короче — буква', () => {
    expect(find((x) => x >= 10 && x <= 60)).toEqual([[10, 60]]);
    expect(find((x) => x >= 10 && x <= 28)).toEqual([]);
  });
  it('частые точки складываются в черту, а редкие хвосты букв нет', () => {
    expect(find((x) => x >= 10 && x <= 60 && x % 4 === 2)).toEqual([[10, 58]]);
    expect(find((x) => x >= 10 && x % 12 === 0)).toEqual([]);
  });
});

describe('черта под словом', () => {
  /** Слово стоит в столбцах 100…160, ряды считаем от его низа */
  const under = (dark: (u: number, v: number) => boolean, open = false) => barUnder(dark, 400, [0, 9], { x: 100, w: 60, h: 20 }, { soft: 1, side: 5, open });
  const long = (u: number) => u >= 50 && u <= 300;
  const inRow = (v: number) => v === 3 || v === 4;
  /** Хвост буквы проходит черту насквозь */
  const tail = (u: number, v: number) => u >= 120 && u <= 122 && v <= 7;

  it('сплошную видно целиком, а столбцы с хвостами букв чистыми не считаются', () => {
    const bar = under((u, v) => (long(u) && inRow(v)) || tail(u, v))!;
    expect(bar).toMatchObject({ top: 3, end: 4, a: 50, b: 300, step: 1 });
    for (let u = 119; u <= 123; u++) expect(bar.clean.has(u), `столбец ${u}`).toBe(false);
    expect([bar.clean.has(118), bar.clean.has(124)]).toEqual([true, true]);
  });

  it('у пунктира находится шаг, даже если половину точек под словом закрыли буквы', () => {
    const dots = (u: number, v: number) => long(u) && inRow(v) && (u - 50) % 5.2 < 2;
    expect(under(dots)!.step).toBeCloseTo(5.2, 1);
    expect(under((u, v) => dots(u, v) || (u >= 100 && u <= 160 && u % 12 < 7 && v <= 6))!.step).toBeCloseTo(5.2, 1);
  });

  it('точки, которые стоят как попало, — не черта', () => {
    const at = new Set<number>();
    for (let u = 50, i = 0; u <= 300; u += 3 + Math.floor(((++i * 0.618) % 1) * 4)) at.add(u);
    expect(under((u, v) => at.has(u) && inRow(v))).toBeNull();
  });

  it('черту под одним словом видно, даже если до неё достают ноги букв: сами они сплошного ряда не дают', () => {
    const word = (u: number) => u >= 100 && u <= 160;
    for (const at of [-1, 0, 1]) for (const wide of [6, 9]) {
      const legs = (u: number, v: number) => word(u) && v < at && (u - 100) % 14 < (v < at - 3 ? 5 : wide);
      const dark = (u: number, v: number) => legs(u, v) || (word(u) && v >= at && v < at + 3);
      expect(under(dark, true), `${at} ${wide}`).toMatchObject({ top: at, end: at + 2, a: 100, b: 160, step: 1 });
      // У широких букв ноги сливаются в такой же ряд, и там чертой считаем только то, что ниже
      if (at < 1) expect(under(dark, false), `${at} ${wide}`).toBeNull();
    }
  });

  it('у каких слов внизу есть просветы', () => {
    expect(['Итого', '751 000,00', 'Срок', 'Total'].filter((t) => airy(t, t.length * 15, 30))).toHaveLength(4);
    expect(['ШИШ', 'НДЦ', 'ИИ', 'MNH', '合計'].filter((t) => airy(t, t.length * 22, 30))).toEqual([]);
  });

  it('низ самих букв, толстая полоса и черта после слова — тоже нет', () => {
    expect(under((u, v) => u >= 100 && u <= 160 && (v === 1 || (v < 1 && u % 6 < 4)))).toBeNull();
    expect(under((u, v) => long(u) && v >= 2)).toBeNull();
    expect(under((u, v) => u >= 165 && u <= 300 && inRow(v))).toBeNull();
  });
});

describe('подчёркивание, которое уходит вместе со словом', () => {
  interface Look { top?: number; under?: number; slant?: number; soft?: number; legs?: number }
  /**
   * Буквы стоят на ряду 30, рамка слова кончается рядом 41. Черта занимает четыре ряда от top и на всём слове опускается на slant,
   * soft — какой след оставляет под ногами букв их мягкий край, legs — сколько столбцов из двенадцати заняты ногами.
   */
  const look = ({ top = 33, under = 9, slant = 0, soft = 0, legs = 5 }: Look) => {
    const [W, H] = [120, 60];
    const data = new Uint8ClampedArray(W * H * 4).fill(255);
    const ink = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 20; x < 100; x++) {
      const [line, leg] = [top + Math.round(((x - 60) / 80) * slant), x % 12 < legs];
      const dark = (y >= line && y < line + 4) || (leg && y >= 15 && y <= 30);
      const part = dark ? 0.8 : leg && y > 30 && y < line ? soft : 0;
      if (dark) ink[y * W + x] = 1;
      for (let c = 0; c < 3; c++) data[(y * W + x) * 4 + c] = 255 * (1 - part);
    }
    return underOf({ width: W, height: H, data }, { bare: new Float32Array(W * H * 3).fill(255), ink, soft: 1 } as Paper, { x: 20, y: 10, w: 80, h: 31, under }, 4, () => 30)!;
  };
  it('видно и тогда, когда рамка отмерила его на точку выше или ниже', () => {
    for (const under of [7, 8, 9]) for (const y of look({ under }).y) expect(y, `${under}`).toBeCloseTo(5);
  });
  it('столбцы, где над чертой стоит буква, в счёт не идут', () => {
    expect(look({ top: 31 }).seen).toBe(46);
  });
  it('мягкий низ букв не поднимает черту и не прибавляет ей краски, даже если просветов между буквами мало', () => {
    const [clean, under] = [look({}), look({ soft: 0.3, legs: 9 })];
    under.y.forEach((y, i) => expect(Math.abs(y - clean.y[i])).toBeLessThan(0.1));
    under.ink.forEach((v, c) => expect(v).toBeCloseTo(clean.ink[c], 1));
  });
  it('на изогнутой строке высота черты у каждого края слова своя', () => {
    const [left, right] = look({ slant: 2, soft: 0.3 }).y;
    expect(Math.abs(left - 4)).toBeLessThan(0.3);
    expect(Math.abs(right - 6)).toBeLessThan(0.3);
  });
});
