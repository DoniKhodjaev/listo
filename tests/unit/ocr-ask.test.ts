import { describe, expect, it } from 'vitest';
import { doubts, ghosts, homeOf, modelFor } from '@/core/ocr/ask';
import type { Sight } from '@/core/ocr/ink';
import type { Letter } from '@/core/ocr/letters';

/** Слова, какими их отдаёт Tesseract: по 20 точек на букву, между словами пустая клетка */
function words(text: string, p = 0.95, own: Record<number, number> = {}): Letter[][] {
  let x = 0;
  return text.split(' ').map((w, i) => {
    const list = [...w].map((c, j) => ({ c, p: own[i] ?? p, x0: (x + j) * 20 + 2, x1: (x + j) * 20 + 18 }));
    x += list.length + 1;
    return list;
  });
}
function sight(text: string): Sight {
  const w = text.length * 20;
  const [top, bottom] = [new Uint8Array(w).fill(255), new Uint8Array(w)];
  const gaps: [number, number][] = [];
  [...text].forEach((c, i) => { if (c !== ' ') { top.fill(30, i * 20 + 2, i * 20 + 18); bottom.fill(60, i * 20 + 2, i * 20 + 18); } });
  for (let x = 2, from = -1; x < w - 2; x++) {
    if (top[x] === 255 && from < 0) from = x;
    if (top[x] !== 255 && from >= 0) { gaps.push([from, x]); from = -1; }
  }
  return { gaps, top, bottom, walls: [] };
}
const TEXT = 'раз два три четыре пять';
/** Какие слова целиком попали в кусок */
const inside = (list: Letter[][], [a, b]: [number, number]) => list.filter((w) => w[0].x0 >= a && w[w.length - 1].x1 <= b).map((w) => w.map((l) => l.c).join('')).join(' ');

describe('Что показать нейросети', () => {
  it('на чистой строке не спрашивает ничего', () => {
    expect(doubts(sight(TEXT), words(TEXT), 'cyrillic')).toEqual([]);
  });

  it('сомнительное слово показывает вместе с соседями и не режет их пополам', () => {
    const text = `${TEXT} шесть семь восемь`;
    const list = words(text, 0.95, { 3: 0.6 });
    const spans = doubts(sight(text), list, 'cyrillic');
    expect(spans).toHaveLength(1);
    expect(inside(list, spans[0])).toBe('три четыре пять');
    for (const x of spans[0]) expect(list.flat().every((l) => x <= l.x0 || x >= l.x1)).toBe(true);
  });

  it('если сомнений больше половины строки, показывает её всю', () => {
    expect(doubts(sight(TEXT), words(TEXT, 0.6), 'cyrillic')).toEqual([[0, TEXT.length * 20]]);
  });

  it('находит краску, мимо которой Tesseract прошёл', () => {
    const list = words(TEXT);
    const spans = doubts(sight(TEXT), [list[0], list[1], list[4]], 'cyrillic');
    expect(spans).toHaveLength(1);
    expect(inside(list, spans[0])).toContain('три четыре');
  });

  it('и вокруг такой краски слова пополам не режет', () => {
    // Букву у разреза прочтут оба, и в слове она встанет дважды
    const text = 'поставка оборудования производится продавцом полностью вовремя';
    const torn = words(text);
    const [end, start] = [torn[1].at(-1)!, torn[2][0]];
    end.x1 = end.x0;
    start.x0 += 15;
    // Место букв Tesseract меряет неточно: здесь всё слово стоит на букву левее, чем краска
    const moved = words(text).map((w, i) => (i === 1 ? w.map((l) => ({ ...l, x0: l.x0 - 20, x1: l.x1 - 20 })) : w));
    for (const list of [torn, moved]) {
      const spans = doubts(sight(text), list, 'cyrillic');
      expect(spans).toHaveLength(1);
      expect(spans[0].filter((x) => words(text).some((w) => x > w[0].x0 && x < w.at(-1)!.x1))).toEqual([]);
    }
  });

  it('число проверяет всегда: ошибку в нём по смыслу не заметить', () => {
    for (const number of ['8,0', '13.03.2085', '3', '000', '(15)']) {
      const text = `лист длинный номер ${number} всего будет много слов`;
      const list = words(text);
      const spans = doubts(sight(text), list, 'cyrillic');
      expect(spans.map((s) => inside(list, s)), number).toEqual([`номер ${number} всего`]);
      // Большая модель ищет одни иероглифы, и чисел ей не показывают
      expect(doubts(sight(text), list, null), number).toEqual([]);
    }
  });

  it('слово на чужом письме, код и подозрительный знак проверяет, даже если Tesseract уверен', () => {
    for (const odd of ['yn.', 'КЗ80', 'м?', '|', '<адрес>', '[а]', '{а}', 'а^б']) expect(doubts(sight(`одно слово и ещё ${odd} потом ещё слова`), words(`одно слово и ещё ${odd} потом ещё слова`), 'cyrillic'), odd).toHaveLength(1);
    expect(doubts(sight('plain words here'), words('plain words here'), 'latin')).toEqual([]);
    expect(doubts(sight('Shartnoma Ne 12 tuzildi bugun ertalab'), words('Shartnoma Ne 12 tuzildi bugun ertalab'), 'latin')).toHaveLength(1);
  });
});

describe('Какой модели показать кусок', () => {
  it('на латинском листе русским считает кусок, где есть буква, которой в латинице нет', () => {
    const model = (text: string, home: 'cyrillic' | 'latin', to = 1000) => modelFor([0, to], words(text), home);
    expect(model('Buyer товар', 'latin')).toBe('cyrillic');
    expect(model('plain words', 'cyrillic')).toBe('cyrillic');
    // В английской формуле Tesseract принимает «a» и «c» за русские буквы
    expect(model('S = а*b + с*d', 'latin')).toBe('latin');
    // Русское слово стоит дальше, чем кончается кусок
    expect(model('Buyer товар', 'latin', 100)).toBe('latin');
  });
});

describe('Просвет с оборота', () => {
  const cell = (force: number, w = 400) => ({ force, w, x: 0 });
  it('бледную строку, которую не прочесть, выбрасывает', () => {
    const [real, back] = [cell(0.9), cell(0.24)];
    expect([...ghosts([{ cells: [real] }, { cells: [back] }], [words(TEXT), words('тээн атоон', 0.4)])]).toEqual([back]);
  });

  it('бледный, но чёткий текст оставляет: это серая подпись, а не просвет', () => {
    expect(ghosts([{ cells: [cell(0.9)] }, { cells: [cell(0.3)] }], [words(TEXT), words('серая подпись', 0.94)]).size).toBe(0);
  });

  it('на короткой записке просвета больше, чем текста, и он всё равно отсеивается', () => {
    const [note, back] = [cell(0.9, 300), cell(0.24, 700)];
    expect([...ghosts([{ cells: [note] }, { cells: [back] }], [words(TEXT), words('тээн атоон', 0.4)])]).toEqual([back]);
  });

  it('на бледном листе бледным считает только то, что бледнее остального', () => {
    expect(ghosts([{ cells: [cell(0.3)] }, { cells: [cell(0.28)] }], [words(TEXT, 0.5), words(TEXT, 0.5)]).size).toBe(0);
  });

  it('пятно, на котором краски почти нет, выбрасывает всегда', () => {
    const spot = cell(0.05, 60);
    expect([...ghosts([{ cells: [cell(0.9)] }, { cells: [spot] }], [words(TEXT), words('тт', 0.95)])]).toEqual([spot]);
  });
});

describe('Письмо листа', () => {
  it('узнаёт по уверенно прочитанным буквам', () => {
    expect(homeOf([words('Счёт на оплату invoice')], ['cyrillic', 'latin'])).toBe('cyrillic');
    expect(homeOf([words('Invoice for services счёт')], ['cyrillic', 'latin'])).toBe('latin');
    expect(homeOf([words('Счёт', 0.3), words('Invoice', 0.9)], ['cyrillic', 'latin'])).toBe('latin');
    expect(homeOf([], ['latin'])).toBe('latin');
  });
});
