import { describe, expect, it } from 'vitest';
import { toLine, type Line, type Word } from '@/core/layout';
import type { Erase } from '@/core/pdfium';
import { findRule, itemsOf, pickAll, pickRange, spotAt, wordAround } from '@/editor/words';

const word = (text: string, x: number, y: number): Word => ({ text, x, y, w: text.length * 6, h: 12, by: y + 10, size: 12, font: 'Arial', bold: false, italic: false, serif: false, mono: false, color: '#000000', angle: 0 });
const lines: Line[] = [
  toLine([word('Первая', 50, 100), word('строка', 92, 100), word('текста', 134, 100)]),
  toLine([word('Вторая', 50, 116), word('строка', 92, 116)]),
];

describe('выделение текста', () => {
  it('от середины слова до следующей строки', () => {
    const a = spotAt(lines, [50 + 18, 105])!;
    const b = spotAt(lines, [92 + 12, 120])!;
    const r = pickRange(lines, 0, a, b);
    expect(r.text).toBe('вая строка текста\nВторая ст');
    expect(r.boxes).toEqual([{ x: 68, y: 100, w: 102, h: 12 }, { x: 50, y: 116, w: 54, h: 12 }]);
    expect(pickRange(lines, 0, b, a)).toEqual(r);
  });

  it('щелчок мимо строк текстом не считается, а в поле у строки — считается', () => {
    expect(spotAt(lines, [60, 400], 20)).toBeNull();
    expect(spotAt(lines, [30, 106], 25)).toEqual({ line: 0, word: 0, at: 0 });
    expect(spotAt(lines, [500, 106])).toEqual({ line: 0, word: 2, at: 6 });
  });

  it('выделение до конца не длиннее последнего слова', () => {
    const r = pickRange(lines, 0, { line: 1, word: 1, at: 2 }, { line: 1, word: 1, at: Infinity });
    expect(r).toEqual({ page: 0, text: 'рока', boxes: [{ x: 104, y: 116, w: 24, h: 12 }] });
    expect(pickAll(lines, 0).boxes[1]).toEqual({ x: 50, y: 116, w: 78, h: 12 });
  });

  it('двойной щелчок берёт слово', () => {
    expect(wordAround(lines, 3, spotAt(lines, [100, 106])!)).toEqual({ page: 3, text: 'строка', boxes: [{ x: 92, y: 100, w: 36, h: 12 }] });
  });
});

describe('что можно взять со страницы', () => {
  it('стёртое больше не предлагается, мелкое лежит поверх крупного', () => {
    const image = { index: 0, box: { x: 0, y: 0, w: 500, h: 500 }, width: 10, height: 10, filter: '', place: { x: 0, y: 0, w: 500, h: 500, angle: 0, flipY: false } };
    const all = itemsOf([], lines, [image], undefined, 'line');
    expect(all.map((i) => i.key[0])).toEqual(['i', 't', 't']);
    expect(itemsOf([], lines, [image], { images: [0], text: [lines[0]] }, 'line')).toHaveLength(1);
    expect(itemsOf([], lines, [], undefined, 'word')).toHaveLength(5);
  });

  it('взятое слово в строку не возвращается, а строка делится на куски вокруг него', () => {
    const texts = (erase: Erase, by: 'line' | 'word' | 'block') => itemsOf([], lines, [], erase, by).map((i) => i.lines!.map((l) => l.text).join(' ')).sort();
    const middle = lines[0].words[1];
    expect(texts({ text: [middle] }, 'line')).toEqual(['Вторая строка', 'Первая', 'текста']);
    // Слово скана закрывает полоска бумаги, а его место в слое записано отдельно
    expect(texts({ scan: [{ x: middle.x - 2, y: 90, w: middle.w + 4, h: 30, word: middle }] }, 'word')).toEqual(['Вторая', 'Первая', 'строка', 'текста']);
    expect(texts({ text: [lines[0].words[2]] }, 'block')).toEqual(['Вторая строка', 'Первая строка']);
  });
});

describe('слова, которые подвинулись на снимке вслед за исправленным соседом', () => {
  const [first, middle, last] = lines[0].words;
  const next = { ...last, word: last, to: { dx: 14, dy: 2 } };

  it('берутся там, где их видно', () => {
    const items = itemsOf([], lines, [], { scan: [{ ...middle, word: middle }] }, 'word', [next]);
    const item = items.find((i) => i.lines![0].text === 'текста')!;
    expect(item.box).toEqual({ x: last.x + 14, y: last.y + 2, w: last.w, h: last.h });
    // Само слово остаётся таким, каким записано в файле: по нему его находят на снимке
    expect(item.lines![0].words).toEqual([last]);
    expect(item.shift).toEqual({ dx: 14, dy: 2 });
    expect(items.find((i) => i.lines![0].text === 'Первая')).toMatchObject({ box: { x: first.x, y: first.y } });
    expect(items.find((i) => i.lines![0].text === 'Первая')!.shift).toBeUndefined();
  });
});

describe('черта бланка', () => {
  const k = 3;
  const sheet = (paint: (x: number, y: number) => boolean) => {
    const [w, h] = [240 * k, 26 * k];
    const d = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (paint(x, y)) d.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
    return findRule(d, w, h, 360, k);
  };
  it('находит сплошную и пунктир', () => {
    expect(sheet((x, y) => y === 40 && x > 100 && x < 600)).toEqual({ y: 40, x0: 101, x1: 599 });
    expect(sheet((x, y) => y === 40 && x > 100 && x < 600 && x % 9 < 3)?.y).toBe(40);
  });
  it('короткую черту и строку текста не принимает', () => {
    expect(sheet((x, y) => y === 40 && x > 340 && x < 400)).toBeNull();
    expect(sheet((x, y) => y > 20 && y < 50 && (x * 7 + y * 3) % 5 < 2)).toBeNull();
  });
});
