import { beforeAll, describe, expect, it } from 'vitest';
import { FontBook, newPdf, type Face } from '@/core/doc';
import { env, type Raster } from '@/core/env';
import type { Box } from '@/core/pdfium';
import { relaid, type Job } from '@/core/scan/lay';
import { traced } from '@/core/scan/type';
import { copy, ink, K, sheet } from './scan-page';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);
let face: Face;
beforeAll(async () => { face = await new FontBook(await newPdf()).face('times'); });

const [W, H] = [420, 200];
/** Место слова кеглем 12 пунктов, с полями: базовая линия на высоте y */
const at = (x: number, y: number, w: number): Box => ({ x, y: y - 30, w, h: 40 });
const dark = [40, 39, 36];
const all = (r: Raster, list: Box[] | null, look: (i: number, x: number, y: number) => void) => {
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) if (!list || list.some((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)) look((y * r.width + x) * 4, x, y);
};
/** Насколько в среднем отличаются два снимка в этом месте */
const apart = (a: Raster, b: Raster, where: Box) => {
  let [sum, n] = [0, 0];
  all(a, [where], (i) => { sum += Math.abs(a.data[i + 1] - b.data[i + 1]); n++; });
  return sum / n;
};
/** Запустить и убедиться, что за рамками ответа не изменилась ни одна точка */
function run(r: Raster, jobs: Job[]): Box[] {
  const was = copy(r);
  const { boxes } = relaid(r, jobs, K);
  expect(boxes).toBeDefined();
  let off = 0;
  all(r, null, (i, x, y) => { if (!boxes!.some((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)) off += +(r.data[i] !== was.data[i]); });
  expect(off).toBe(0);
  return boxes!;
}
const smooth = () => sheet(W, H, { grain: 0 });

describe('слово на снимке', () => {
  it('хвосты букв соседней строки остаются, а своя буква уходит вместе с хвостом', () => {
    const upper = ink(sheet(W, H), face, 'круг, руду', { x: 60, y: 92 });
    const r = ink(copy(upper), face, 'Кругозор', { x: 60, y: 124 });
    // Рамку снизу поджала соседняя строка: хвосты «р» и «у» торчат из неё
    const box = { x: 54, y: 92, w: 140, h: 34 };
    run(r, [{ ...box, ink: dark }]);
    let [tails, off] = [0, 0];
    all(r, [box], (i, x, y) => {
      const own = upper.data[i] < 100;
      tails += +own;
      if (own && y < 100) off += +(Math.abs(r.data[i] - upper.data[i]) > 1);
    });
    expect(tails).toBeGreaterThan(40);
    expect(off).toBe(0);
    expect(apart(r, upper, { x: 54, y: 103, w: 140, h: 34 })).toBeLessThan(8);
    // Без зерна видно, что от букв не осталось ничего
    const even = ink(ink(smooth(), face, 'круг, руду', { x: 60, y: 92 }), face, 'Кругозор', { x: 60, y: 124 });
    run(even, [{ ...box, ink: dark }]);
    expect(apart(even, smooth(), { x: 54, y: 103, w: 140, h: 34 })).toBeLessThan(1.5);
  });

  it('переехавшее слово состоит из своих же точек, а бумага под ним местная', () => {
    const base = smooth();
    const r = ink(copy(base), face, 'Андреевич', { x: 60, y: 110 });
    run(r, [{ ...at(54, 110, 150), ink: dark, move: [130, -3] }]);
    const truth = ink(copy(base), face, 'Андреевич', { x: 190, y: 107 });
    expect(apart(r, truth, at(184, 107, 150))).toBeLessThan(1);
    expect(apart(r, truth, at(54, 110, 120))).toBeLessThan(1);
    // Настоящий лист: под словом нет ни прямоугольника, ни двойного зерна
    const grainy = ink(sheet(W, H), face, 'Андреевич', { x: 60, y: 110 });
    run(grainy, [{ ...at(54, 110, 150), ink: dark, move: [130, -3] }]);
    expect(apart(grainy, truth, at(184, 107, 150))).toBeLessThan(6);
  });

  it('на новом месте строка идёт с другим уклоном: каждая буква встаёт на неё целиком, а черта под словом не рвётся', () => {
    const base = smooth();
    const word = (x: number, y: number, angle: number) => ink(copy(base), face, 'Накладная', { x, y, angle, lean: -Math.tan(angle) });
    // Середина рамки остаётся на своей высоте, а буквы по краям поднимаются и опускаются
    const [frame, there] = [{ x: 34, y: 66, w: 160, h: 48 }, { x: 224, y: 66, w: 160, h: 48 }];
    const moved = (turn: number) => {
      const r = word(40, 100, 0.04);
      run(r, [{ ...frame, ink: dark, move: [190, 0], turn }]);
      return r;
    };
    const truth = word(230, 103, 0);
    expect(apart(moved(0), truth, there)).toBeGreaterThan(8);
    expect(apart(moved(-0.04), truth, there)).toBeLessThan(4);
    // Черта держит столбцы вместе, поэтому слово едет одним куском
    const lined = (x: number) => { const r = word(x, 100, 0); for (let v = 106; v < 109; v++) for (let u = x; u < x + 150; u++) r.data.set(dark, (v * W + u) * 4); return r; };
    const r = lined(40);
    run(r, [{ ...frame, ink: dark, move: [190, 0], turn: -0.04, under: 8 }]);
    expect(apart(r, lined(230), there)).toBeLessThan(1.5);
  });

  it('соседние слова переезжают вместе и не стирают друг друга', () => {
    const r = ink(ink(smooth(), face, 'Илья', { x: 60, y: 110 }), face, 'Андреевич,', { x: 128, y: 110 });
    run(r, [{ ...at(54, 110, 68), ink: dark, move: [40, 0] }, { ...at(122, 110, 150), ink: dark, move: [40, 0] }]);
    const truth = ink(ink(smooth(), face, 'Илья', { x: 100, y: 110 }), face, 'Андреевич,', { x: 168, y: 110 });
    expect(apart(r, truth, at(54, 110, 330))).toBeLessThan(1);
  });

  it('линейка, которая проходит рамку насквозь, остаётся на месте, даже бледная', () => {
    for (const tone of [40, 170]) {
      /** Лист с линейкой в три точки, края у неё мягкие */
      const ruled = () => {
        const r = smooth();
        all(r, [{ x: 70, y: 0, w: 3, h: H }], (i, x) => { for (let c = 0; c < 3; c++) r.data[i + c] += (tone - r.data[i + c]) * (x === 71 ? 1 : 0.5); });
        return r;
      };
      for (const [jobs, x] of [[{ move: [60, 0] as [number, number] }, 156], [{}, 0]] as const) {
        const r = ink(ruled(), face, 'Андреевич', { x: 96, y: 110 });
        run(r, [{ ...at(54, 110, 200), ink: dark, ...jobs }]);
        const truth = x ? ink(ruled(), face, 'Андреевич', { x, y: 110 }) : ruled();
        expect(apart(r, truth, at(54, 110, 300))).toBeLessThan(1);
        expect(apart(r, truth, { x: 66, y: 70, w: 11, h: 60 })).toBeLessThan(2);
      }
    }
  });

  it('линейка остаётся и в крайней строке таблицы, где дальше края ей идти некуда', () => {
    const line = (r: Raster, b: Box) => { all(r, [b], (i) => { for (let c = 0; c < 3; c++) r.data[i + c] = 40; }); return r; };
    for (const edge of [74, 124]) {
      /** Край таблицы и линейка, которая от него отходит. Насквозь через рамку слова она проходит, а через поля вокруг неё — нет. */
      const ruled = () => line(line(smooth(), { x: 0, y: edge, w: W, h: 3 }), { x: 190, y: edge < 100 ? edge : 0, w: 3, h: edge < 100 ? H - edge : edge });
      const r = ink(ruled(), face, 'Дата', { x: 60, y: 110 });
      run(r, [{ ...at(54, 110, 200), ink: dark }]);
      expect(apart(r, ruled(), at(54, 110, 130)), `край на ${edge}`).toBeLessThan(1);
      expect(apart(r, ruled(), { x: 186, y: 80, w: 11, h: 40 }), `край на ${edge}`).toBeLessThan(2);
    }
  });

  it('узкая буква, которая касается линейки под строкой, линейкой не считается', () => {
    /** Клетка таблицы: слово стоит прямо на нижней линейке */
    const cell = () => {
      const r = smooth();
      all(r, [{ x: 0, y: 110, w: W, h: 3 }, { x: 40, y: 0, w: 3, h: H }, { x: 120, y: 0, w: 3, h: H }], (i) => { for (let c = 0; c < 3; c++) r.data[i + c] = 40; });
      return r;
    };
    const r = ink(cell(), face, 'I', { x: 70, y: 111 });
    run(r, [{ x: 54, y: 66, w: 58, h: 44, ink: dark }]);
    expect(apart(r, cell(), { x: 54, y: 66, w: 58, h: 43 })).toBeLessThan(1);
  });

  it('текст, который просвечивает с оборота, остаётся на листе и не цепляет соседние буквы', () => {
    /** Бледные строки по всему листу: одна проходит под словом, другие рядом */
    const haunted = () => ['оформление поставки', 'расчётный счёт банка', 'адрес и телефон'].reduce((r, text, i) => ink(r, face, text, { x: 40 + i * 14, y: 74 + i * 40 }, 0.16), smooth());
    // Рамка слова шире его букв, и в неё попал кусок бледной строки
    const [spot, free, next] = [at(54, 110, 142), { x: 182, y: 84, w: 14, h: 32 }, { x: 196, y: 80, w: 90, h: 40 }];
    expect(apart(haunted(), smooth(), free)).toBeGreaterThan(6);

    const r = ink(ink(haunted(), face, 'Кравцов', { x: 60, y: 110 }), face, '(Илья)', { x: 200, y: 110 });
    const was = copy(r);
    run(r, [{ ...spot, ink: dark }]);
    expect(apart(r, was, next)).toBe(0);
    expect(apart(r, haunted(), free)).toBeLessThan(1);
    // От самого слова не осталось ничего темнее бледной строки
    all(r, [{ ...spot, w: 126 }], (i) => expect(r.data[i]).toBeGreaterThan(150));

    // Слово переезжает без неё
    const moved = ink(haunted(), face, 'Кравцов', { x: 60, y: 110 });
    run(moved, [{ ...spot, ink: dark, move: [160, -3] }]);
    expect(apart(moved, haunted(), free)).toBeLessThan(1);
    expect(apart(moved, haunted(), { ...free, x: free.x + 160 })).toBeLessThan(0.5);
    expect(apart(moved, ink(haunted(), face, 'Кравцов', { x: 220, y: 107 }), at(214, 107, 126))).toBeLessThan(4);

    // Бледное слово рядом с чёрными — тоже слово: если стирают его, оно уходит
    const pale = ink(ink(smooth(), face, 'Кравцов', { x: 60, y: 110 }), face, 'Илья', { x: 200, y: 110 }, 0.25);
    run(pale, [{ ...at(194, 110, 80), ink: [180, 175, 163] }]);
    expect(apart(pale, smooth(), at(194, 110, 80))).toBeLessThan(1);
  });

  it('слово, которое слиплось с соседним, стирается только до своей границы', () => {
    const r = ink(ink(smooth(), face, 'Кравцов', { x: 60, y: 110 }), face, '(Илья)', { x: 182, y: 110 });
    // Грязь на копии соединила последнюю букву со скобкой
    all(r, [{ x: 172, y: 98, w: 16, h: 3 }], (i) => { for (let c = 0; c < 3; c++) r.data[i + c] = Math.min(r.data[i + c], 120); });
    const was = copy(r);
    run(r, [{ ...at(54, 110, 126), ink: dark }]);
    expect(apart(r, was, { x: 181, y: 78, w: 100, h: 44 })).toBeLessThan(0.01);
    expect(apart(r, smooth(), at(54, 110, 122))).toBeLessThan(1);
  });

  it('слово, ушедшее на другую строку, не тянет за собой то, что стоит между ними', () => {
    const r = ink(ink(ink(smooth(), face, 'Илья', { x: 300, y: 60 }), face, 'Андреевич', { x: 60, y: 100 }), face, 'Кравцов', { x: 200, y: 100 });
    const boxes = run(r, [{ ...at(294, 60, 80), ink: dark, move: [-240, 80] }]);
    expect(boxes).toHaveLength(2);
    // Строка между ними в правку не попала
    for (const b of boxes) expect(b.y + b.h <= 78 || b.y >= 104).toBe(true);
    // А соседние слова одной строки закрывает одна полоса
    expect(run(r, [{ ...at(54, 100, 134), ink: dark, move: [0, 1] }, { ...at(194, 100, 130), ink: dark, move: [0, 1] }])).toHaveLength(1);
  });

  it('новое слово темнит лист под собой, а не закрывает его', () => {
    const base = sheet(W, H);
    const r = ink(copy(base), face, 'Кравцов', { x: 60, y: 110 });
    const pose = { x: 60, y: 110, size: 33, stretch: 1, grow: 0, lean: 0, sx: 0.7, sy: 0.7, crisp: 1, angle: 0 };
    run(r, [{ ...at(54, 110, 120), ink: dark, type: { outline: traced(face, 'Константинопольский'), pose, force: [0.8, 0.8, 0.8] } }]);
    const truth = ink(copy(base), face, 'Константинопольский', pose);
    // Справа от старого слова лист прежний до последней точки зерна
    expect(apart(r, truth, at(180, 110, 200))).toBeLessThan(0.8);
    expect(apart(r, truth, at(54, 110, 120))).toBeLessThan(7);
  });

  it('светлые буквы на тёмной плашке остаются светлыми', () => {
    const base = sheet(W, H, { from: 60, to: 52, tone: [0.4, 0.7, 1.1], grain: 0 });
    const white = (r: Raster, text: string, x: number) => ink(r, face, text, { x, y: 110 }, -2.4);
    const r = white(copy(base), 'Итого', 60);
    const pose = { x: 60, y: 110, size: 33, stretch: 1, grow: 0, lean: 0, sx: 0.7, sy: 0.7, crisp: 1, angle: 0 };
    run(r, [{ ...at(54, 110, 100), ink: [200, 200, 220], type: { outline: traced(face, 'Всего'), pose, force: [-2.4, -2.4, -2.4] } }]);
    expect(apart(r, white(copy(base), 'Всего', 60), at(54, 110, 120))).toBeLessThan(1.5);
  });

  it('у факса из двух цветов новых цветов не появляется', () => {
    const r = ink(sheet(W, H, { grain: 0, from: 255, to: 255, tone: [1, 1, 1] }), face, 'Илья Андреевич', { x: 60, y: 110 }, 1);
    all(r, null, (i) => r.data.fill(r.data[i] < 128 ? 0 : 255, i, i + 3));
    const pose = { x: 60, y: 110, size: 33, stretch: 1, grow: 0.2, lean: 0, sx: 0.5, sy: 0.5, crisp: 1, angle: 0 };
    run(r, [{ ...at(54, 110, 68), ink: [0, 0, 0], type: { outline: traced(face, 'Пётр'), pose, force: [1, 1, 1] } }, { ...at(125, 110, 150), ink: [0, 0, 0], move: [12, 0] }]);
    let [other, black] = [0, 0];
    all(r, null, (i) => { other += +(r.data[i] !== 0 && r.data[i] !== 255); black += +(r.data[i] === 0); });
    expect(other).toBe(0);
    expect(black).toBeGreaterThan(900);
  });

  it('вокруг стёртого слова не остаётся ряби от сжатия снимка', async () => {
    const white = sheet(W, H, { grain: 0, from: 255, to: 255, tone: [1, 1, 1] });
    const shot = async (k: number) => env().decodeImage(await env().encodeImage(ink(ink(copy(white), face, 'Кравцов', { x: 60, y: 110 }), face, 'Михаил', { x: 206, y: 110 }), 'image/jpeg', k));
    for (const quality of [0.5, 0.8]) {
      const was = await shot(quality);
      const ripple = (r: Raster) => {
        let far = 0;
        all(r, [{ x: 40, y: 72, w: 146, h: 54 }], (i) => { for (let c = 0; c < 3; c++) far = Math.max(far, 255 - r.data[i + c]); });
        return far;
      };
      expect(ripple(was)).toBeGreaterThan(200);
      const r = copy(was);
      run(r, [{ ...at(57, 110, 118), ink: dark }]);
      expect(ripple(r)).toBeLessThanOrEqual(2);
      // Соседнее слово и то, что сразу вокруг него, прежние
      expect(apart(r, was, { x: 203, y: 80, w: 100, h: 34 })).toBe(0);
    }
  });

  it('на ровном листе чужой хвост в рамке тоже остаётся', () => {
    const even = () => ink(sheet(W, H, { grain: 0, from: 246, to: 246 }), face, 'руду', { x: 60, y: 92 });
    const r = ink(even(), face, 'Кравцов', { x: 60, y: 124 });
    run(r, [{ x: 54, y: 92, w: 140, h: 42, ink: dark }]);
    expect(apart(r, even(), { x: 0, y: 0, w: W, h: H })).toBeLessThan(0.1);
  });
});
