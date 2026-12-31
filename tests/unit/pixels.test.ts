import { describe, expect, it } from 'vitest';
import type { Raster } from '@/core/env';
import { dotLeaders, eraseRules, lettersOnly, removeBackground, skewAngle, whiten } from '@/core/pixels';

function paint(w: number, h: number, color: (x: number, y: number) => number[]): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...color(x, y), 255], (y * w + x) * 4);
  return { width: w, height: h, data };
}
const at = (r: Raster, x: number, y: number) => [...r.data.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4)];
const disc = (x: number, y: number) => Math.hypot(x - 300, y - 200) < 130;

describe('освещение и фон', () => {
  it('неровный свет выравнивается, бумага становится белой', () => {
    const r = whiten(paint(600, 400, (x) => { const v = 250 - x * 0.2; return [v, v * 0.98, v * 0.92]; }));
    for (const x of [10, 300, 590]) expect(Math.min(...at(r, x, 200))).toBeGreaterThan(246);
  });

  it('тень с резким краем уходит', () => {
    const r = whiten(paint(600, 400, (x) => (x < 300 ? [240, 238, 232] : [150, 149, 145])));
    expect(Math.min(...at(r, 60, 200))).toBeGreaterThan(246);
    expect(Math.min(...at(r, 540, 200))).toBeGreaterThan(246);
  });

  it('сплошная заливка логотипа остаётся своей краской', () => {
    const src = paint(600, 400, (x, y) => (disc(x, y) ? [43, 63, 168] : [226, 232, 228]));
    const r = removeBackground(src);
    const [red, green, blue, alpha] = at(r, 300, 200);
    expect(alpha).toBe(255);
    expect(Math.abs(red - 48)).toBeLessThan(10);
    expect(Math.abs(green - 69)).toBeLessThan(10);
    expect(Math.abs(blue - 188)).toBeLessThan(12);
    expect(at(r, 20, 20)[3]).toBe(0);
  });

  it('чёрная плашка на цветной бумаге не превращается в фон', () => {
    const r = removeBackground(paint(600, 400, (x, y) => (disc(x, y) ? [20, 20, 20] : [250, 235, 190])));
    expect(at(r, 300, 200)[3]).toBe(255);
    expect(Math.max(...at(r, 300, 200).slice(0, 3))).toBeLessThan(40);
    expect(at(r, 20, 20)[3]).toBe(0);
  });
});

describe('перекос', () => {
  /** Лист со строками «букв» разной высоты, повёрнутый по часовой стрелке */
  const page = (deg: number) => {
    const [w, h] = [700, 900];
    const [cos, sin] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    const big = deg > 45 && deg < 135 || deg > 225 ? [h, w] : [w, h];
    return paint(big[0], big[1], (px, py) => {
      const [dx, dy] = [px - big[0] / 2, py - big[1] / 2];
      const x = dx * cos + dy * sin + w / 2;
      const y = -dx * sin + dy * cos + h / 2;
      if (x < 70 || x > w - 70 || y < 70 || y > h - 70) return [255, 255, 255];
      const [row, col] = [Math.floor(y / 24), Math.floor(x / 9)];
      const seed = Math.abs(Math.sin(row * 91.7 + col * 47.3)) * 1000 % 1;
      const v = y - row * 24;
      const ink = x - col * 9 > 2 && seed > 0.16 && v > (seed > 0.8 ? 3 : 8) && v < (seed > 0.45 && seed < 0.52 ? 21 : 16);
      return ink ? [20, 20, 20] : [255, 255, 255];
    });
  };
  it('ровный лист не трогает', () => {
    for (const turn of [0, 90, 180, 270]) expect(skewAngle(page(turn)), `поворот ${turn}`).toBe(0);
  });
  it('меряет наклон в обе стороны, даже если лист лежит боком', () => {
    for (const turn of [0, 90, 270]) for (const a of [-3, 1.5, 4]) expect(Math.abs(skewAngle(page((turn + a + 360) % 360)) - a), `поворот ${turn}, наклон ${a}`).toBeLessThan(0.3);
  });
});

describe('подготовка к распознаванию', () => {
  const black = (yes: boolean) => (yes ? [20, 20, 20] : [255, 255, 255]);
  /** Строка оглавления: «слово» из высоких штрихов, отточие, номер */
  const line = (x: number, y: number) => {
    const word = x >= 40 && x < 200 && y >= 60 && y < 94 && (x - 40) % 20 < 6;
    const dot = x >= 220 && x < 700 && y >= 90 && y < 94 && (x - 220) % 14 < 4;
    const number = x >= 720 && x < 740 && y >= 60 && y < 94;
    return word || dot || number;
  };
  it('отточие стирает и запоминает, а буквы и точку в конце предложения не трогает', () => {
    const r = paint(800, 160, (x, y) => black(line(x, y) || (x >= 202 && x < 206 && y >= 90 && y < 94)));
    const [d, ...more] = dotLeaders(r, 300);
    expect(more).toEqual([]);
    expect(d.count).toBe(35);
    expect(d).toMatchObject({ x: 220, y: 90, h: 4 });
    expect(at(r, 221, 91)[0]).toBe(255);
    expect(at(r, 41, 70)[0]).toBe(20);
    expect(at(r, 725, 70)[0]).toBe(20);
    expect(at(r, 203, 91)[0]).toBe(20);
  });
  it('многоточие и пунктир из чёрточек — не отточие', () => {
    expect(dotLeaders(paint(400, 60, (x, y) => black(y >= 30 && y < 34 && x >= 50 && x < 92 && (x - 50) % 14 < 4)), 300)).toEqual([]);
    expect(dotLeaders(paint(800, 60, (x, y) => black(y >= 30 && y < 34 && x >= 50 && x < 750 && (x - 50) % 40 < 24)), 300)).toEqual([]);
  });
  it('запятые в ровном ряду чисел — тоже: между точками отточия пусто, а здесь стоят цифры', () => {
    const digit = (x: number, y: number) => x >= 50 && x < 690 && (x - 50) % 40 < 8 && y >= 26 && y < 60;
    const comma = (x: number, y: number) => x >= 50 && x < 690 && (x - 50) % 40 >= 14 && (x - 50) % 40 < 19 && y >= 55 && y < 64;
    const r = paint(800, 100, (x, y) => black(digit(x, y) || comma(x, y)));
    expect(dotLeaders(r, 300)).toEqual([]);
    expect(at(r, 66, 58)[0]).toBe(20);
  });
  it('точки бланка стирает и под словом, которое на них вписали', () => {
    const dot = (x: number, y: number) => x >= 100 && x < 700 && y >= 90 && y < 94 && (x - 100) % 14 < 4;
    const word = (x: number, y: number) => x >= 300 && x < 480 && y >= 60 && y < 88 && (x - 300) % 20 < 6;
    const r = paint(800, 160, (x, y) => black(dot(x, y) || word(x, y)));
    expect(dotLeaders(r, 300)).toEqual([{ x: 100, y: 90, w: 592, h: 4, count: 43 }]);
    let left = 0;
    for (let x = 0; x < 800; x++) for (let y = 89; y < 95; y++) if (at(r, x, y)[0] < 128) left++;
    expect(left).toBe(0);
    expect(at(r, 302, 70)[0]).toBe(20);
  });
  /** Сколько тёмных точек осталось от линеек и сколько букв пострадало */
  const wiped = (w: number, h: number, rule: (x: number, y: number) => boolean, letter: (x: number, y: number) => boolean, keep = false) => {
    const r = paint(w, h, (x, y) => black(rule(x, y) || letter(x, y)));
    eraseRules(r, 300, keep);
    let [rules, letters] = [0, 0];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dark = at(r, x, y)[0] < 128;
      if (letter(x, y)) letters += dark ? 0 : 1;
      else if (dark) rules++;
    }
    return { rules, letters };
  };
  it('сетку таблицы стирает вместе с перекрестьями, буквы в клетках не трогает', () => {
    for (const deg of [0, 0.8, -2]) for (const keep of [false, true]) {
      const slope = Math.tan((deg * Math.PI) / 180);
      const cell = (x: number, y: number) => {
        const [u, v] = [x + y * slope - 60, y - x * slope - 60];
        return { inside: u >= 0 && u < 604 && v >= 0 && v < 404, u: ((u % 200) + 200) % 200, v: ((v % 100) + 100) % 100 };
      };
      const lost = wiped(760, 560, (x, y) => { const c = cell(x, y); return c.inside && (c.u < 4 || c.v < 4); }, (x, y) => { const c = cell(x, y); return c.inside && c.v >= 34 && c.v < 68 && c.u >= 40 && c.u < 160 && (c.u - 40) % 24 < 6; }, keep);
      expect(lost, `наклон ${deg}`).toEqual({ rules: 0, letters: 0 });
    }
  });
  it('на серой шапке таблицы закрашивает линейки серым: белая полоса сама похожа на черту', () => {
    // Лист белый, шапка серая и в крапинку, под ней ещё одна строка. Одна перегородка идёт через обе, другая только под шапкой
    const grain = (x: number, y: number) => ((x * 7 + y * 13) % 9) - 4;
    const paper = (x: number, y: number) => (x >= 60 && x < 660 && y >= 60 && y < 160 ? 228 + grain(x, y) : 255);
    const rule = (x: number, y: number) => x >= 60 && x < 664 && y >= 60 && y < 264 && (x < 64 || x >= 660 || (x >= 360 && x < 364) || (x >= 500 && x < 504 && y >= 160) || y < 64 || (y >= 160 && y < 164) || y >= 260);
    const letter = (x: number, y: number) => y >= 90 && y < 124 && ((x >= 100 && x < 300) || (x >= 400 && x < 600)) && x % 24 < 6;
    const r = paint(720, 320, (x, y) => (letter(x, y) ? [20, 20, 20] : rule(x, y) ? [150, 150, 150] : [paper(x, y), paper(x, y), paper(x, y)]));
    eraseRules(r, 300);
    const tone = (x0: number, y0: number, w: number, h: number) => {
      let sum = 0;
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) sum += at(r, x, y)[0];
      return sum / (w * h);
    };
    expect(tone(360, 70, 4, 80), 'перегородка внутри шапки').toBeCloseTo(228, -1);
    expect(tone(360, 170, 4, 80), 'она же под шапкой').toBeCloseTo(255, 0);
    // Там, где по одну сторону серое, а по другую белое, цвет меняется постепенно
    expect(tone(100, 59, 200, 1)).toBeGreaterThan(tone(100, 64, 200, 1) + 5);
    // За концами линеек и на перекрестьях пятен не остаётся
    for (const [x, y] of [[358, 50], [498, 266], [658, 50], [50, 158]]) expect(tone(x, y, 8, 6), `пятно у ${x}, ${y}`).toBeGreaterThan(250);
    let marks = 0;
    for (let y = 0; y < 320; y++) for (let x = 0; x < 720; x++) if (!letter(x, y) && at(r, x, y)[0] < 215) marks++;
    expect(marks).toBe(0);
  });
  it('клеточки для букв тоже уходят, а единица внутри остаётся', () => {
    const box = (x: number, y: number) => x >= 40 && x < 644 && y >= 40 && y < 114 && ((x - 40) % 60 < 3 || y < 43 || y >= 111);
    expect(wiped(700, 160, box, (x, y) => x >= 128 && x < 133 && y >= 60 && y < 95)).toEqual({ rules: 0, letters: 0 });
  });
  it('подчёркивание стирает, а хвост буквы, который его пересекает, оставляет', () => {
    const tail = (x: number, y: number) => x >= 100 && x < 106 && y >= 30 && y < 90;
    const { rules, letters } = wiped(500, 120, (x, y) => y >= 76 && y < 80 && x >= 40 && x < 460 && !tail(x, y), tail);
    expect(letters).toBe(0);
    expect(rules).toBeLessThan(20);
  });
  it('подчёркивание под самыми буквами по просьбе оставляет целым: из полосы его вычтут чище', () => {
    // Строка высотой 34 точки: у каждой пятой буквы хвост, который доходит до черты
    const letter = (off: number) => (x: number, y: number) => x >= 60 && x < 640 && (x - 60) % 20 < 13 && (x - 60) % 180 < 150 && y >= 40 && y < ((x - 60) % 100 < 13 ? 74 + off : 74);
    const line = (off: number) => (x: number, y: number) => x >= 60 && x < 640 && y >= 74 + off && y < 78 + off;
    const left = (off: number, keep: boolean) => wiped(700, 140, line(off), letter(off), keep);
    for (const off of [2, 4, 6]) expect(left(off, true), `${off}`).toEqual({ rules: 580 * 4, letters: 0 });
    // Линейка таблицы дальше от строки, и хвосты до неё не достают
    for (const off of [12, 20]) expect(wiped(700, 140, line(off), letter(0), true), `${off}`).toEqual({ rules: 0, letters: 0 });
    expect(left(4, false).rules).toBeLessThan(580);
  });
  it('на листе, который лежит на боку, подчёркивания идут сверху вниз, а поперечные линейки таблицы стираются', () => {
    const letter = (u: number, v: number) => u >= 60 && u < 640 && (u - 60) % 20 < 13 && (u - 60) % 180 < 150 && v >= 40 && v < 74;
    const line = (u: number, v: number) => u >= 60 && u < 640 && v >= 77 && v < 81;
    // Черта между столбцами: на лежащем листе она горизонтальна и проходит у самых букв
    const wall = (u: number, v: number) => u >= 638 && u < 642 && v >= 10 && v < 190;
    for (const turned of [(x: number, y: number) => [y, 139 - x], (x: number, y: number) => [699 - y, x]]) {
      const [on, under] = [letter, line].map((f) => (x: number, y: number) => { const [u, v] = turned(x, y); return f(u, v); });
      expect(wiped(140, 700, under, on, true)).toEqual({ rules: 580 * 4, letters: 0 });
      expect(wiped(140, 700, under, on).rules).toBeLessThan(580);
    }
    const across = (x: number, y: number) => { const [u, v] = [y, 199 - x]; return wall(u, v); };
    expect(wiped(200, 700, across, (x, y) => letter(y, 199 - x), true)).toEqual({ rules: 0, letters: 0 });
  });
  it('тире, пунктир и верхнюю черту индийских букв за линейки не принимает', () => {
    const none = () => false;
    expect(wiped(300, 80, none, (x, y) => y >= 40 && y < 45 && x >= 40 && x < 160).letters).toBe(0);
    expect(wiped(700, 80, none, (x, y) => y >= 40 && y < 44 && x >= 40 && x < 640 && x % 40 < 24).letters).toBe(0);
    expect(wiped(500, 120, none, (x, y) => x >= 40 && x < 400 && ((y >= 40 && y < 45) || (y >= 45 && y < 76 && (x - 40) % 24 < 7))).letters).toBe(0);
  });
  it('перед вторым чтением убирает линейки, буквы между ними оставляет', () => {
    const r = paint(800, 300, (x, y) => black(y % 100 < 3 || x < 3 || (y >= 40 && y < 74 && x >= 60 && x < 200 && (x - 60) % 24 < 8)));
    expect(lettersOnly(r, 300)).toBe(true);
    expect(at(r, 400, 101)[0]).toBe(255);
    expect(at(r, 62, 50)[0]).toBe(20);
    expect(lettersOnly(paint(800, 300, (x, y) => black(y % 100 < 3)), 300)).toBe(false);
  });
});
