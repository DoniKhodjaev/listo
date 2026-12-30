import { describe, expect, it } from 'vitest';
import { footOf, groundOf, spansOf, spareOf, type Track, wallOf } from '@/core/scan/strip';

const [W, H] = [400, 200];
const size = 40;
/** Лист с закрашенными прямоугольниками: x, верх и низ от базовой линии, ширина */
function sheet(slope: number, by: number, blocks: [x: number, top: number, low: number, w: number][]) {
  const ink = new Uint8Array(W * H);
  const track: Track = { size, slope, base: (x) => by + slope * (x - W / 2) };
  for (const [x, top, low, w] of blocks) for (let u = x; u < x + w; u++) for (let v = top; v < low; v++) {
    const y = Math.round(track.base(u)) + v;
    if (y >= 0 && y < H && u >= 0 && u < W) ink[y * W + u] = 1;
  }
  return { page: { width: W, height: H, ink }, track };
}
/** Буквы слова: столбики по 8 точек через 3 */
const word = (x: number, n: number): [number, number, number, number][] => Array.from({ length: n }, (_, i) => [x + i * 11, -20, 0, 8]);
const ends = (list: { from: number; to: number }[]) => list.map((s) => [s.from, s.to]);

describe('границы слов по краске', () => {
  it('рамка уже или шире слова не мешает найти его края', () => {
    // Слова занимают 40–92 и 104–145
    const { page, track } = sheet(0, 100, [...word(40, 5), ...word(104, 4)]);
    for (const [a, b] of [[[40, 92], [104, 145]], [[44, 80], [104, 145]], [[40, 100], [110, 150]], [[36, 86], [98, 140]]]) {
      const got = spansOf(page, track, [{ from: a[0], to: a[1] }, { from: b[0], to: b[1] }]);
      expect(ends(got)).toEqual([[40, 92], [104, 145]]);
      expect(got[0].right).toBeCloseTo(98, 0);
      expect(got[1].left).toBe(got[0].right);
    }
  });

  it('линейка под строкой и соринки слова не соединяют', () => {
    const { page, track } = sheet(0, 100, [...word(40, 5), ...word(104, 4), [30, 4, 7, 200], [97, -11, -10, 1]]);
    expect(ends(spansOf(page, track, [{ from: 40, to: 92 }, { from: 104, to: 145 }]))).toEqual([[40, 92], [104, 145]]);
  });

  it('на наклонной строке столбцы идут вслед за буквами', () => {
    const { page, track } = sheet(0.06, 100, [...word(40, 5), ...word(104, 4), ...word(300, 4)]);
    const got = spansOf(page, track, [{ from: 42, to: 90 }, { from: 106, to: 143 }, { from: 302, to: 340 }]);
    for (const [i, [from, to]] of [[40, 92], [104, 145], [300, 341]].entries()) {
      expect(Math.abs(got[i].from - from)).toBeLessThanOrEqual(2);
      expect(Math.abs(got[i].to - to)).toBeLessThanOrEqual(2);
    }
  });

  it('тонкая единица, которую рамка не захватила, остаётся в своём числе', () => {
    // Просвет после единицы шире обычного, но до соседнего слова ещё дальше
    const { page, track } = sheet(0, 100, [...word(40, 5), [104, -20, 0, 4], ...word(116, 4)]);
    expect(ends(spansOf(page, track, [{ from: 40, to: 92 }, { from: 116, to: 157 }]))).toEqual([[40, 92], [104, 157]]);
    const left = sheet(0, 100, [...word(40, 4), [89, -20, 0, 4], ...word(105, 4)]);
    expect(ends(spansOf(left.page, left.track, [{ from: 40, to: 81 }, { from: 105, to: 146 }]))).toEqual([[40, 93], [105, 146]]);
  });

  it.each([['ровный лист', 0], ['наклонный', 0.06], ['наклон в другую сторону', -0.05]])('вертикальная линейка таблицы не относится ни к одному слову: %s', (_, slope) => {
    // Линейка наклонена вместе с листом. Слева от неё просвет широкий, а до слова справа меньше, чем до соседней буквы у единицы.
    const rule = (x: number): [number, number, number, number][] => Array.from({ length: 100 }, (_, i) => [x - Math.round((i - 60) * slope), i - 60, i - 59, 2]);
    const { page, track } = sheet(slope, 100, [...word(60, 2), ...rule(104), ...word(111, 4), ...rule(159)]);
    const [a, b] = spansOf(page, track, [{ from: 60, to: 79 }, { from: 111, to: 152 }]);
    for (const [got, want] of [[a.from, 60], [a.to, 79], [b.from, 111], [b.to, 152]]) expect(Math.abs(got - want)).toBeLessThanOrEqual(1);
    expect(a.right).toBeLessThan(104);
    expect(b.left).toBeGreaterThan(105);
    expect(b.right).toBeLessThan(159);
  });

  it('краска, которая стоит отдельно, к слову не относится', () => {
    // Между словами незамеченное тире: просветы вокруг него шире, чем между буквами
    const { page, track } = sheet(0, 100, [...word(40, 5), [104, -12, -8, 20], ...word(136, 4)]);
    expect(ends(spansOf(page, track, [{ from: 40, to: 92 }, { from: 136, to: 177 }]))).toEqual([[40, 92], [136, 177]]);
  });

  it('скобка, которая стоит внутри рамки поодаль от букв, остаётся в своём слове', () => {
    // Между фигурными скобками просветы шире, чем между буквами, а сами они узкие
    const { page, track } = sheet(0, 100, [[40, -28, 6, 6], [58, -28, 6, 6], ...word(72, 3), [112, -28, 6, 6], [130, -28, 6, 6], ...word(152, 4)]);
    expect(ends(spansOf(page, track, [{ from: 38, to: 138 }, { from: 152, to: 193 }]))).toEqual([[40, 136], [152, 193]]);
  });

  it('подчёркивание, о котором уже известно, просветов не закрывает, даже когда строка у корешка поднята', () => {
    // «1. Предмет соглашения»: у левого края лист изогнут, и там черта заходит в те ряды, где ищем буквы
    const rise = (x: number) => -Math.round(8 * (Math.max(0, 150 - x) / 110) ** 2);
    const bent = (list: [number, number, number, number][]) => list.map(([x, a, b, w]): [number, number, number, number] => [x, a + rise(x + w / 2), b + rise(x + w / 2), w]);
    const line = Array.from({ length: 236 }, (_, i): [number, number, number, number] => [38 + i, 1, 5, 1]);
    const { page, track } = sheet(0, 100, bent([...word(40, 1), [51, -5, 0, 5], ...word(72, 6), ...word(150, 11), ...line]));
    const words = [[46, 60], [66, 128], [152, 266]].map(([from, to]) => ({ from, to, line: 101 + rise(from) }));
    expect(ends(spansOf(page, track, words, []))).toEqual([[40, 56], [72, 135], [150, 268]]);
  });

  it('запятая, от которой над строкой ничего не видно, остаётся у своего слова', () => {
    // На изогнутом листе конец слова бывает на пару точек ниже, чем думает строка
    const { page, track } = sheet(0, 100, [...word(40, 4), [84, -14, -6, 8], [95, 0, 8, 4], ...word(110, 4)]);
    const [a, b] = spansOf(page, track, [{ from: 40, to: 98, text: '«слово»,' }, { from: 110, to: 151, text: 'и' }]);
    expect(ends([a, b])).toEqual([[40, 99], [110, 151]]);
    expect(a.right).toBeCloseTo(104.5, 0);
    // Черта под строкой запятой не становится, и слову без запятой чужая краска снизу не нужна
    const lined = sheet(0, 100, [...word(40, 5), [30, 3, 6, 250], ...word(110, 4)]);
    expect(ends(spansOf(lined.page, lined.track, [{ from: 40, to: 98, text: 'слово,' }, { from: 110, to: 151, text: 'и' }]))).toEqual([[40, 92], [110, 151]]);
    expect(ends(spansOf(page, track, [{ from: 40, to: 92, text: 'слово' }, { from: 110, to: 151, text: 'и' }]))).toEqual([[40, 92], [110, 151]]);
  });

  it('пустая рамка остаётся как есть', () => {
    const { page, track } = sheet(0, 100, word(40, 3));
    const [, dots] = spansOf(page, track, [{ from: 40, to: 70 }, { from: 90, to: 130 }]);
    expect(Math.abs(dots.from - 90)).toBeLessThan(1);
    expect(dots.to).toBe(130);
  });
});

describe('место строки на листе', () => {
  it('базовая линия уточняется по низам букв, а не по линейке', () => {
    const { page, track } = sheet(0.03, 100, [...word(40, 8), ...word(150, 8), [30, 3, 5, 260]]);
    for (const off of [-3, 0, 4]) {
      const guess = { ...track, base: (x: number) => track.base(x) - off };
      expect(Math.abs(groundOf(page, guess, [{ from: 40, to: 125 }, { from: 150, to: 235 }]) - off)).toBeLessThan(0.6);
    }
  });

  it('подчёркивание, о котором уже известно, строку вниз не тянет, даже если она чуть изогнута', () => {
    // Строка опускается вправо, а мы об этом не знаем: черта под словом нигде не ложится в один ряд точек
    for (const gap of [0, 1, 3]) for (const slope of [-0.025, 0.02]) {
      const { page, track } = sheet(slope, 100, [...word(60, 14), [58, gap, gap + 4, 156]]);
      const flat = { ...track, slope: 0, base: () => track.base(136) - 1 };
      const span = { from: 60, to: 211, text: 'соглашения' };
      const bend = Math.abs(slope) * 76;
      expect(Math.abs(groundOf(page, flat, [{ ...span, line: track.base(136) + gap - bend }], 1) - 1), `${gap} ${slope}`).toBeLessThan(bend + 0.5);
    }
  });

  it('строка растёт до чужой краски и не дальше края листа', () => {
    const { page, track } = sheet(0, 100, [...word(40, 5), [250, -60, 30, 2]]);
    expect(wallOf(page, track, 92, 1)).toBeCloseTo(240, 0);
    expect(wallOf(page, track, 40, -1)).toBeCloseTo(size * 0.6, 0);
    expect(wallOf(page, track, 260, 1)).toBeCloseTo(W - size * 0.6, 0);
  });

  it('под строкой считает только те места, где новой строке ничего не помешает', () => {
    const lead = 46;
    const far = sheet(0, 40, [...word(40, 5), ...word(40, 5).map(([x, a, b, w]): [number, number, number, number] => [x, a + 140, b + 140, w])]);
    expect(spareOf(far.page, far.track, 40, 300, lead, 5)).toBe(1);
    const near = sheet(0, 40, [...word(40, 5), ...word(40, 5).map(([x, a, b, w]): [number, number, number, number] => [x, a + 60, b + 60, w])]);
    expect(spareOf(near.page, near.track, 40, 300, lead, 5)).toBe(0);
    // Чужая краска в стороне от абзаца не в счёт
    const aside = sheet(0, 40, [...word(40, 5), [350, 20, 60, 30]]);
    expect(spareOf(aside.page, aside.track, 40, 300, 30, 5)).toBe(2);
  });
});

describe('где у слова низ', () => {
  /** Стойки букв, их ноги в рядах −3…−1 и черта в рядах 1…3. Снимок мутный, и просвета между ногами и чертой нет. */
  const at = (_: number, x: number, v: number) => {
    const u = (x - 100) % 18;
    if (x < 100 || x > 190 || v > 3) return 0;
    return v > 0 || u < (v < -3 ? 6 : 10) || (!v && u < 12) ? 1 : 0;
  };
  const foot = (text: string) => footOf([{ from: 100, to: 191, text }], { size: 30, thick: 6, reach: 9 }, at).foot;
  it('подчёркивание под одним словом за низ букв не принимает', () => {
    for (const text of ['Итого', 'Срок', '751', 'Total']) expect(foot(text), text).toBeLessThan(2);
  });
  it('у широких букв сплошной ряд ног и есть их низ', () => {
    for (const text of ['ШИШ', 'НАЛИЧИИ']) expect(foot(text), text).toBe(4);
  });
});
