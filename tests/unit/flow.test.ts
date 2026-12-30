import { describe, expect, it } from 'vitest';
import { flowed, marginOf, type Block, type Piece } from '@/core/scan/flow';

/** Слово шириной по 10 точек на букву. Новые слова пишем в скобках: их можно сузить. */
const widthOf = (word: string) => word.replace(/[[\]]/g, '').length * 10;
/** Абзац: строки по словам, просвет 10, начало на 100, края набора на 100 и 400. gaps — просветы, если они другие */
function block(lines: string[], o: { align?: Block['align']; right?: number; wall?: number; spare?: number; gaps?: Record<number, number[]>; left?: number; torn?: number } = {}) {
  const gaps = lines.map((l, r) => o.gaps?.[r] ?? l.split(' ').slice(1).map(() => 10));
  const rows = lines.map((l, r) => {
    const words = l.split(' ').map(widthOf);
    return { from: 100, to: 100 + [...words, ...gaps[r]].reduce((s, w) => s + w, 0), first: words[0], gaps: gaps[r], edge: [o.left ?? 100, o.right ?? 400] as [number, number], wall: [20, o.wall ?? 600] as [number, number], torn: r === o.torn };
  });
  return { b: { size: 30, align: o.align ?? 'left', rows, spare: o.spare ?? 0 } as Block, gaps };
}
/** Где в итоге стоят слова: номер строки, начало и конец */
function spots({ b, gaps }: ReturnType<typeof block>, lines: string[]) {
  const pieces = lines.map((l, r) => l.split(' ').map((w, i): Piece => ({ width: widthOf(w), gap: gaps[r][i], ...(w[0] === '[' && { typed: true }) })));
  return flowed(b, pieces).map((l) => l.map((p) => [p.row, Math.round(p.x), Math.round(p.x + p.width)]));
}

describe('строка после замены слова', () => {
  it('что стоит левее, остаётся на месте, остальное сдвигается следом', () => {
    const b = block(['один два три', 'дальше']);
    expect(spots(b, ['один [новое] три', 'дальше'])).toEqual([[[0, 100, 140], [0, 150, 200], [0, 210, 240]], [[1, 100, 160]]]);
    expect(spots(b, ['один [а] три', 'дальше'])[0]).toEqual([[0, 100, 140], [0, 150, 160], [0, 170, 200]]);
  });

  it('просветы между прежними словами остаются такими, какими были', () => {
    const b = block(['один два три раз'], { gaps: { 0: [16, 10, 23] } });
    expect(spots(b, ['один [новое] три раз'])[0]).toEqual([[0, 100, 140], [0, 156, 206], [0, 216, 246], [0, 269, 299]]);
  });

  it('число в столбце держит правый край, заголовок — середину', () => {
    const right = block(['12 345'], { align: 'right', left: 40 });
    expect(spots(right, ['[1012] 345'])[0]).toEqual([[0, 80, 120], [0, 130, 160]]);
    const middle = block(['дом два'], { align: 'center', left: 40 });
    expect(spots(middle, ['дом [длинный]'])[0]).toEqual([[0, 80, 110], [0, 120, 190]]);
  });

  it('строка, выровненная по обоим краям, раздаёт разницу просветам', () => {
    const b = block(['раз один два три четыре пять', 'конец'], { align: 'justify', right: 380 });
    const [first] = spots(b, ['раз один [дваа] три четыре пять', 'конец']);
    expect(first[0][1]).toBe(100);
    expect(first.at(-1)![2]).toBe(380);
    const gaps = first.slice(1).map((p, i) => p[1] - first[i][2]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
  });

  it('не лезет на чужую краску: сначала тесней ставит слова, потом сужает только новые', () => {
    const b = block(['один два три'], { wall: 262, right: 230 });
    const [line] = spots(b, ['один [новоеслово] три']);
    expect(line[0]).toEqual([0, 100, 140]);
    expect(line[2][2]).toBeLessThanOrEqual(262);
    expect(line[2][2] - line[2][1]).toBe(30);
    expect(line[1][2] - line[1][1]).toBeGreaterThan(90 * 0.75);
    for (const i of [1, 2]) expect(line[i][1] - line[i - 1][2]).toBeGreaterThanOrEqual(5);
  });

  it('если места нет совсем, слова всё равно не налезают друг на друга', () => {
    const b = block(['один два три'], { wall: 232, right: 230 });
    const [line] = spots(b, ['один [оченьдлинноеслово] три']);
    expect(line[2][2]).toBeLessThanOrEqual(232);
    for (const i of [1, 2]) expect(line[i][1]).toBeGreaterThan(line[i - 1][2]);
  });
});

describe('абзац после замены слова', () => {
  const text = ['один два три четыре пять шесть', 'семь восемь девять десять', 'конец абзаца'];

  it('слово, которому не хватило места, переходит на следующую строку', () => {
    const out = spots(block(text), ['один [длинноеслово] три четыре пять шесть', ...text.slice(1)]);
    // «пять шесть» ушли вниз, оттуда ушло «десять», а последней строке места хватило
    expect(out[0].map((p) => p[0])).toEqual([0, 0, 0, 0, 1, 1]);
    expect(out[0].at(-1)).toEqual([1, 150, 200]);
    expect(out[1].map((p) => p[0])).toEqual([1, 1, 1, 2]);
    expect(out[2]).toEqual([[2, 170, 220], [2, 230, 290]]);
    for (const p of out.flat()) expect(p[2]).toBeLessThanOrEqual(400);
  });

  it('если строка стала короче, следующее слово поднимается на освободившееся место', () => {
    const out = spots(block(text), ['один два три [ч] пять шесть', ...text.slice(1)]);
    expect(out[0].map((p) => p[0])).toEqual([0, 0, 0, 0, 0, 0]);
    expect(out[1].slice(0, 2)).toEqual([[0, 360, 400], [1, 100, 160]]);
    expect(out[2]).toEqual([[1, 310, 360], [2, 100, 160]]);
  });

  it('строки, до которых сдвиг не дошёл, не трогает', () => {
    const out = spots(block(text, { gaps: { 1: [12, 9, 17], 2: [13] } }), ['один [дв] три четыре пять шесть', ...text.slice(1)]);
    expect(out[0].at(-1)).toEqual([0, 340, 390]);
    expect(out[1]).toEqual([[1, 100, 140], [1, 152, 212], [1, 221, 281], [1, 298, 358]]);
    expect(out[2]).toEqual([[2, 100, 150], [2, 163, 223]]);
  });

  it('поле у рваного края: не левее самой длинной строки и не правее места, где поместилось бы перенесённое слово', () => {
    const rows = (...list: [to: number, first: number][]) => list.map(([to, first]) => ({ to, first }));
    // Строка на 400, а «семьсот» на неё не поместилось: поле где-то между 400 и 478. Полторы буквы вправо никто не заметит.
    expect(marginOf([rows([400, 40], [390, 70], [200, 60])], 0, 30)).toBeCloseTo(445, 0);
    // «Я» поместилась бы уже на 418
    expect(marginOf([rows([400, 40], [390, 10], [200, 60])], 0, 30)).toBeCloseTo(414.5, 0);
    // Короткая строка перед абзацем оборвана нарочно и ни о чём не говорит
    expect(marginOf([rows([400, 40], [390, 70]), rows([150, 40], [200, 10])], 0, 30)).toBeCloseTo(445, 0);
    // Одинокой строке подсказывает левое поле листа, но спорить с перенесёнными словами оно не может
    expect(marginOf([rows([250, 40])], 480, 30)).toBe(480);
    expect(marginOf([rows([250, 40]), rows([400, 40], [390, 70])], 480, 30)).toBeCloseTo(474.5, 0);
    expect(marginOf([rows([400, 40])], 380, 30)).toBe(445);
  });

  it('слова, пришедшие сверху, не выталкивают строку за край, даже если она была короткой', () => {
    const lines = ['один два три четыре пять шесть', 'семь восемь девять десять', 'я тут'];
    const out = spots(block(lines), ['один [оченьдлинноеслово] три четыре пять шесть', ...lines.slice(1)]);
    expect(out.map((l) => l.at(-1)![0])).toEqual([1, 2, 2]);
    for (const p of out.flat()) expect(p[2]).toBeLessThanOrEqual(400);
  });

  it('строку, оборванную нарочно, не продолжает', () => {
    const address = ['ООО Ветер', 'улица Мира дом пять', 'город Ташкент'];
    const out = spots(block(address), ['ООО [В]', ...address.slice(1)]);
    expect(out[0]).toEqual([[0, 100, 130], [0, 140, 150]]);
    expect(out[1][0]).toEqual([1, 100, 150]);
    // И слово, которому тесно, вниз не уходит: там уже другая строка адреса
    expect(spots(block(address, { right: 200 }), ['ООО [СеверныйВетер]', ...address.slice(1)])[0].map((p) => p[0])).toEqual([0, 0]);
  });

  it('когда последней строке не хватило места, добавляет строку, если под абзацем пусто', () => {
    const two = ['один два три четыре пять шесть', 'семь восемь девять десять один'];
    const longer = ['один [длинноеслово] три четыре пять шесть', two[1]];
    const squeezed = spots(block(two), longer);
    expect(squeezed.flat().every((p) => p[0] < 2)).toBe(true);
    const free = spots(block(two, { spare: 1 }), longer);
    expect(free.flat().some((p) => p[0] === 2)).toBe(true);
    for (const p of free.flat()) expect(p[2]).toBeLessThanOrEqual(400);
  });

  it('если новой строке места нет, новые слова сужает ровно настолько, чтобы заполнить весь абзац', () => {
    // В последней строке свободно 50, а новое слово длиннее прежнего на 90
    const two = ['один два три четыре пять шесть', 'семь восемь девять десять'];
    const out = spots(block(two), ['один [длинноеслово] три четыре пять шесть', two[1]]);
    const [first, typed, ...rest] = out.flat();
    expect(first).toEqual([0, 100, 140]);
    expect(typed[2] - typed[1]).toBeGreaterThan(120 * 0.7);
    for (const p of [typed, ...rest]) expect(p[2]).toBeLessThanOrEqual(410);
    // За край строка выходит разве что на треть буквы. Прежние слова остались прежней ширины, а часть их ушла вниз
    expect(rest.map((p) => p[2] - p[1])).toEqual([30, 60, 40, 50, 40, 60, 60, 60]);
    expect(rest.filter((p) => p[0] === 1).length).toBeGreaterThan(4);
  });

  it('чуть выйти за край лучше, чем сильно сжать буквы, но не на чужую краску и не к краю листа', () => {
    const one = ['один два три четыре пять шесть'];
    const long = ['один [длинноеслово] три четыре пять шесть'];
    const [free] = spots(block(one), long);
    expect(free.at(-1)![2]).toBeGreaterThan(405);
    expect(free.at(-1)![2]).toBeLessThanOrEqual(445);
    const [held] = spots(block(one, { wall: 410 }), long);
    expect(held.at(-1)![2]).toBeLessThanOrEqual(410);
    expect(held[1][2] - held[1][1]).toBeLessThan(free[1][2] - free[1][1]);
    for (const line of [free, held]) for (const i of [1, 2, 3, 4, 5]) expect(line[i][1] - line[i - 1][2]).toBeGreaterThanOrEqual(5);
  });

  it('в абзаце, выровненном по ширине, все строки кроме последней доходят до края', () => {
    const lines = ['один два три четыре пять шесть', 'семь восемь девять десять сто', 'конец'];
    const out = spots(block(lines, { align: 'justify', gaps: { 1: [12.5, 12.5, 12.5, 12.5] } }), ['один [длинноеслово] три четыре пять шесть', ...lines.slice(1)]).flat();
    for (const r of [0, 1]) {
      const own = out.filter((p) => p[0] === r);
      expect(Math.max(...own.map((p) => p[2]))).toBe(400);
      expect(Math.min(...own.map((p) => p[1]))).toBe(100);
    }
    expect(out.filter((p) => p[0] === 2).length).toBeGreaterThan(1);
  });

  it('у абзаца с широкими просветами сжимает и растягивает их, а слова оставляет в своих строках', () => {
    // В первую строку поместилось бы и «семь», но его туда не поставили: значит, абзац набран свободно
    const lines = ['один два три четыре', 'семь восемь девять', 'конец'];
    const loose = block(lines, { align: 'justify', gaps: { 0: [46, 47, 47], 1: [70, 70] } });
    for (const word of ['[да]', '[длинноеслово]']) {
      const out = spots(loose, [`один ${word} три четыре`, ...lines.slice(1)]);
      expect(out[0].map((p) => p[0])).toEqual([0, 0, 0, 0]);
      expect(out[0].at(-1)![2]).toBe(400);
      expect(out.slice(1)).toEqual(spots(loose, lines).slice(1));
    }
    // А тут слова уже не поместились бы даже с самыми узкими просветами. У новой строки просветы одинаковые, у последней обычные.
    const out = spots(loose, ['один [оченьдлинноеслово] три четыре', ...lines.slice(1)]).flat();
    expect(out.filter((p) => p[0] === 0).at(-1)![2]).toBe(400);
    const second = out.filter((p) => p[0] === 1);
    expect(second[0][2] - second[0][1]).toBe(60);
    const gaps = second.slice(1).map((p, i) => p[1] - second[i][2]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
  });

  it('строка с переносом в конце тоже доходит до края, а половины слова не разлучаются', () => {
    const lines = ['один два три четыре пя-', 'ть шесть семь восемь', 'конец'];
    const b = block(lines, { align: 'justify', gaps: { 0: [27, 28, 27, 28], 1: [43, 43, 44] }, torn: 0 });
    for (const word of ['[да]', '[длинноеслово]']) {
      const out = spots(b, [`один ${word} три четыре пя-`, ...lines.slice(1)]);
      expect(out.map((l) => l.map((p) => p[0]))).toEqual([[0, 0, 0, 0, 0], [1, 1, 1, 1], [2]]);
      expect(out[0].at(-1)![2]).toBe(400);
    }
  });
});
