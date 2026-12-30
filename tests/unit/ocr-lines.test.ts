import { describe, expect, it } from 'vitest';
import { linesOf, spot, turned, type TextLine, type TextMap } from '@/core/ocr/lines';
import { inkGaps, sightOf, stripsOf, toPage, type Gray } from '@/core/ocr/strips';

/** Карта, на которой пятна нарисованы функцией: попала ли точка в строку */
function mapOf(width: number, height: number, hit: (x: number, y: number) => boolean, k = 2): TextMap {
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (hit(x + 0.5, y + 0.5)) data[y * width + x] = 0.9;
  return { data, width, height, kx: k, ky: k };
}
const box = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const any = (...list: ((x: number, y: number) => boolean)[]) => (x: number, y: number) => list.some((f) => f(x, y));
/** Полоса толщиной tall вокруг линии y = f(x) */
const around = (x0: number, x1: number, tall: number, f: (x: number) => number) => (x: number, y: number) => x >= x0 && x <= x1 && Math.abs(y - f(x)) <= tall / 2;
const degrees = (l: TextLine) => (Math.atan2(l.uy, l.ux) * 180) / Math.PI;

describe('Строки на снимке', () => {
  it('две строки видит порознь и ставит на свои места', () => {
    const lines = linesOf(mapOf(400, 200, any(box(20, 40, 300, 50), box(20, 80, 360, 90)))).sort((a, b) => spot(a, 0)[1] - spot(b, 0)[1]);
    expect(lines).toHaveLength(2);
    const [x, y] = spot(lines[0], (lines[0].from + lines[0].to) / 2);
    expect(x).toBeCloseTo(320, 0);
    expect(y).toBeCloseTo(90, 0);
    // Модель рисует середину строки, сама строка выше пятна раза в два
    expect(lines[0].tall).toBeGreaterThan(40);
    expect(lines[0].tall).toBeLessThan(60);
  });

  it('идёт за наклоном листа', () => {
    const [line] = linesOf(mapOf(500, 300, around(40, 460, 10, (x) => 100 + x * 0.1)));
    expect(degrees(line)).toBeCloseTo(5.71, 0);
    expect(spot(line, (line.from + line.to) / 2)[1]).toBeCloseTo(250, -0.5);
  });

  it('повторяет изгиб страницы у корешка книги', () => {
    const curve = (x: number) => 100 + ((x - 250) / 210) ** 2 * 18;
    const [line] = linesOf(mapOf(500, 300, around(40, 460, 10, curve)));
    for (const x of [60, 150, 250, 350, 440]) {
      const u = (x * 2 - 500) * line.ux + 500 * line.ux + 0; // ось почти горизонтальна
      const [px, py] = spot(line, u);
      expect(Math.abs(py / 2 - curve(px / 2))).toBeLessThan(1.6);
    }
  });

  it('узкую цифру в ячейке ведёт туда же, куда и соседние строки', () => {
    const lines = linesOf(mapOf(400, 200, any(box(20, 40, 200, 50), box(260, 38, 264, 52), box(20, 80, 360, 90))));
    expect(lines).toHaveLength(3);
    for (const l of lines) expect(Math.abs(degrees(l))).toBeLessThan(3);
  });

  it('на листе, лежащем на боку, ведёт все строки в одну сторону', () => {
    const lean = (x0: number, d: number) => (x: number, y: number) => y >= 20 && y <= 360 && Math.abs(x - x0 - (y - 190) * d) <= 5;
    const lines = linesOf(mapOf(300, 400, any(lean(60, 0.004), lean(120, -0.004), lean(180, 0.002), lean(240, -0.002))));
    expect(lines).toHaveLength(4);
    for (const l of lines) expect(l.uy).toBeGreaterThan(0.99);
  });

  it('одинокую цифру, которую модель видит слабо, берёт, если она стоит в ряду найденной строки', () => {
    const m = mapOf(400, 200, any(box(60, 40, 300, 50), box(60, 80, 360, 90)));
    const dim = (x0: number, y0: number, x1: number, y1: number, p: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) (m.data as Float32Array)[y * 400 + x] = p; };
    dim(20, 82, 24, 88, 0.3); // цифра в первой колонке второй строки
    dim(330, 42, 334, 48, 0.12); // совсем бледное пятно в ряду первой
    dim(30, 120, 34, 126, 0.3); // соринка под таблицей
    dim(150, 92, 154, 97, 0.3); // хвост «у» под второй строкой
    const lines = linesOf(m).sort((a, b) => a.to - b.to);
    expect(lines).toHaveLength(3);
    const [x, y] = spot(lines[0], (lines[0].from + lines[0].to) / 2);
    expect([x, y].map(Math.round)).toEqual([44, 170]);
    // Пятно меньше цифры, поэтому рост берём у соседней строки
    expect(lines[0].tall).toBeCloseTo(lines[2].tall, 0);
    expect(lines[0].to - lines[0].from).toBeGreaterThan(20);
  });

  it('слабые пятна строками не считает', () => {
    const m = mapOf(200, 100, box(20, 40, 150, 50));
    for (let i = 0; i < m.data.length; i++) (m.data as Float32Array)[i] *= 0.35;
    expect(linesOf(m)).toHaveLength(0);
  });

  it('перевёрнутая строка — та же самая, только с другого конца', () => {
    const [line] = linesOf(mapOf(500, 300, around(40, 460, 10, (x) => 100 + ((x - 250) / 210) ** 3 * 14)));
    const back = turned(line);
    for (const u of [line.from, (line.from * 2 + line.to) / 3, line.to]) {
      const [a, b] = [spot(line, u, 5), spot(back, -u, -5)];
      expect(b[0]).toBeCloseTo(a[0], 3);
      expect(b[1]).toBeCloseTo(a[1], 3);
    }
    expect(turned(back)).toEqual(line);
  });
});

/** Лист, залитый функцией яркости */
function sheet(width: number, height: number, at: (x: number, y: number) => number): Gray {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = at(x + 0.5, y + 0.5);
  return { data, width, height };
}
const straight = (from: number, to: number, y: number, tall = 40): TextLine => ({ ux: 1, uy: 0, from, to, bend: [y], tall });
/** Где по высоте лежит краска в столбце полосы */
function inkOf(s: { lum: Uint8Array; w: number; h: number }, x: number): number[] {
  const out: number[] = [];
  for (let y = 0; y < s.h; y++) if (s.lum[y * s.w + x] < 128) out.push(y);
  return out;
}

describe('Полосы для чтения', () => {
  it('ячейки одного ряда кладёт в одну полосу слева направо, а соседнюю строку оставляет отдельно', () => {
    const lines = [straight(400, 500, 100), straight(20, 200, 103), straight(20, 480, 160), straight(260, 320, 98)];
    const strips = stripsOf(sheet(520, 220, () => 240), lines);
    expect(strips.map((s) => s.cells.map((c) => c.from)).sort((a, b) => b.length - a.length)).toEqual([[20, 260, 400], [20]].map((l) => l.map((v) => expect.closeTo(v, -1.5))));
    for (const s of strips) for (const [i, c] of s.cells.entries()) if (i) expect(c.x).toBeGreaterThan(s.cells[i - 1].x + s.cells[i - 1].w);
  });

  it('строку, разрезанную на куски, сшивает без повторов: каждая буква попадает в полосу один раз', () => {
    // Буквы шириной 12 через каждые 20, а между 180 и 220 — промежуток между словами
    const ink = (x: number) => x > 20 && x < 400 && x % 20 < 12 && !(x > 192 && x < 220);
    const page = sheet(500, 200, (x, y) => (ink(x) && Math.abs(y - 100) < 12 ? 10 : 245));
    // Куски заходят друг на друга, как их и находит модель
    for (const [end, start] of [[214, 198], [206, 206], [198, 214]]) {
      const [s, ...rest] = stripsOf(page, [straight(12, end, 100), straight(start, 410, 100)]);
      expect(rest).toHaveLength(0);
      const letters = inkGaps(s).length + 1;
      expect(letters).toBe(18);
      expect(sightOf(s).walls).toHaveLength(0);
      const [c0, c1] = s.cells;
      expect(c1.x).toBe(c0.x + c0.w);
      expect(toPage(s, c1.x, s.h / 2)[0]).toBeGreaterThan(192);
      expect(toPage(s, c1.x, s.h / 2)[0]).toBeLessThan(221);
    }
  });

  /** Буквы шириной 12 через каждые 20: high — рост, foot — где они стоят */
  const letters = (from: number, to: number, foot: number, high: (i: number) => number) => (x: number, y: number) => x > from && x < to && (x - from) % 20 < 12 && y < foot && y > foot - high(Math.floor((x - from) / 20));

  it('строки соседних колонок, стоящие на разной высоте, вместе не кладёт', () => {
    // Слева и справа набраны две колонки с шагом 40, правая ниже на полстроки
    const rows = [0, 1, 2, 3].flatMap((i) => [letters(20, 380, 60 + i * 40, (k) => (k % 4 ? 14 : 20)), letters(420, 780, 80 + i * 40, (k) => (k % 5 ? 14 : 20))]);
    const page = sheet(800, 240, (x, y) => (rows.some((f) => f(x, y)) ? 10 : 245));
    // Середину строки модель находит неточно: по ней эти колонки стоят почти вровень
    const lines = [0, 1, 2, 3].flatMap((i) => [straight(14, 384, 55 + i * 40, 36), straight(414, 784, 63 + i * 40, 36)]);
    const strips = stripsOf(page, lines);
    expect(strips).toHaveLength(8);
    // И чужих букв ни в одной нет: краска кончается там же, где кончаются свои
    for (const s of strips) expect(Math.max(...s.look.bottom.filter((_, x) => s.look.top[x] !== 255)) - Math.min(...s.look.top)).toBeLessThan(45);
  });

  it('ячейки одного ряда держит вместе, даже если в одной только строчные, а в другой только заглавные', () => {
    const rows = [letters(20, 200, 100, () => 14), letters(300, 380, 100, () => 21), letters(500, 516, 101, () => 21)];
    const page = sheet(600, 200, (x, y) => (rows.some((f) => f(x, y)) ? 10 : 245));
    // Рамку модель ставит по самим буквам, поэтому середина у строчных ниже
    const strips = stripsOf(page, [straight(14, 206, 93, 26), straight(294, 386, 89.5, 34), straight(494, 518, 90.5, 34)]);
    expect(strips).toHaveLength(1);
    expect(strips[0].cells).toHaveLength(3);
  });

  it('хвосты соседней строки за буквы не принимает', () => {
    const ink = (x: number) => x > 20 && x < 300 && x % 20 < 12;
    const alone = sheet(400, 200, (x, y) => (ink(x) && Math.abs(y - 100) < 10 ? 10 : 245));
    const tight = sheet(400, 200, (x, y) => (ink(x) && (Math.abs(y - 100) < 10 || (x % 40 < 8 && y < 87)) ? 10 : 245));
    const [a, b] = [alone, tight].map((page) => sightOf(stripsOf(page, [straight(12, 310, 100, 24)])[0]));
    expect(Math.min(...b.top)).toBeGreaterThanOrEqual(Math.min(...a.top) - 1);
  });

  it('линейку таблицы у края полосы за верх или низ букв не принимает, а запятую оставляет', () => {
    const ink = (x: number, y: number) => (x > 20 && x < 300 && x % 20 < 12 && Math.abs(y - 100) < 10) || (x > 152 && x < 157 && y > 107 && y < 113.5);
    const alone = sheet(400, 200, (x, y) => (ink(x, y) ? 10 : 245));
    for (const at of [86.4, 113.6]) {
      // Линейка идёт не совсем вдоль строки: на косом фото это обычное дело
      const ruled = sheet(400, 200, (x, y) => (ink(x, y) || Math.abs(y - at - (x - 160) * 0.004 * Math.sign(100 - at)) < 0.8 ? 10 : 245));
      const [a, b] = [alone, ruled].map((page) => sightOf(stripsOf(page, [straight(12, 310, 100, 24)])[0]));
      const off = [...a.top.keys()].filter((x) => Math.abs(a.top[x] - b.top[x]) > 2 || Math.abs(a.bottom[x] - b.bottom[x]) > 2);
      expect(off.length, `линейка на ${at}`).toBeLessThan(a.top.length * 0.03);
    }
  });

  it('изогнутую строку выпрямляет', () => {
    const curve = (x: number) => 100 + ((x - 250) / 230) ** 2 * 30;
    const line: TextLine = { ux: 1, uy: 0, from: 20, to: 480, bend: [100, 0, 30], tall: 40 };
    const [s] = stripsOf(sheet(500, 220, (x, y) => (Math.abs(y - curve(x)) < 5 ? 20 : 235)), [line]);
    for (const x of [30, 200, 400, s.w - 30]) {
      const ink = inkOf(s, x);
      expect((ink[0] + ink.at(-1)!) / 2).toBeCloseTo(s.h / 2, -0.5);
    }
  });

  it('тень на бумаге убирает, буквы делает чёрными', () => {
    const [s] = stripsOf(sheet(500, 200, (x, y) => (x % 20 < 6 && Math.abs(y - 100) < 10 ? 60 : 250) * (0.45 + (0.55 * x) / 500)), [straight(20, 480, 100)]);
    const at = (x: number, y: number) => s.lum[y * s.w + x];
    const mid = s.h >> 1;
    for (let x = 40; x < s.w - 80; x += 7) {
      const ink = [...Array(33).keys()].map((d) => at(x + d, mid));
      expect(Math.min(...ink)).toBeLessThan(60);
      expect(Math.max(...ink)).toBeGreaterThan(200);
      expect(at(x, 4)).toBeGreaterThan(225);
    }
  });

  it('белые буквы на тёмном превращает в чёрные на белом', () => {
    const [s] = stripsOf(sheet(500, 200, (x, y) => (x % 20 < 6 && Math.abs(y - 100) < 10 ? 245 : 50)), [straight(20, 480, 100)]);
    expect(s.lum[4 * s.w + 100]).toBeGreaterThan(225);
    const row = s.lum.subarray((s.h >> 1) * s.w + 40, ((s.h >> 1) + 1) * s.w - 40);
    // Буква занимает шесть точек из каждых двадцати
    expect(row.filter((v) => v < 128).length / row.length).toBeCloseTo(0.3, 1);
  });

  it('помнит, насколько краска темнее бумаги: у просвета с оборота она бледная', () => {
    const page = sheet(500, 300, (x, y) => (x % 20 < 6 && Math.abs(y - 100) < 10 ? 25 : x % 20 < 6 && Math.abs(y - 200) < 10 ? 190 : 250));
    const force = stripsOf(page, [straight(20, 480, 100), straight(20, 480, 200)]).map((s) => s.cells[0].force);
    expect(force[0]).toBeCloseTo(0.9, 1);
    expect(force[1]).toBeCloseTo(0.24, 1);
    const [inverse] = stripsOf(sheet(500, 200, (x, y) => (x % 20 < 6 && Math.abs(y - 100) < 10 ? 245 : 50)), [straight(20, 480, 100)]);
    expect(inverse.cells[0].force).toBeCloseTo(0.8, 1);
  });

  it('помнит, где на листе лежит каждая точка полосы', () => {
    const line: TextLine = { ux: Math.cos(0.1), uy: Math.sin(0.1), from: 40, to: 460, bend: [120, 0, 6], tall: 36 };
    const [mx, my] = spot(line, 300, 4);
    const [s] = stripsOf(sheet(520, 300, (x, y) => (Math.hypot(x - mx, y - my) < 3 ? 0 : 240)), [line]);
    let [sx, sy, n] = [0, 0, 0];
    for (let i = 0; i < s.lum.length; i++) if (s.lum[i] < 128) { sx += (i % s.w) + 0.5; sy += Math.floor(i / s.w) + 0.5; n++; }
    const [px, py] = toPage(s, sx / n, sy / n);
    expect(px).toBeCloseTo(mx, 0);
    expect(py).toBeCloseTo(my, 0);
  });

  it('находит просветы между буквами', () => {
    const [s] = stripsOf(sheet(300, 200, (x, y) => ((x > 60 && x < 100) || (x > 130 && x < 200)) && Math.abs(y - 100) < 12 ? 10 : 245), [straight(50, 210, 100)]);
    const gaps = inkGaps(s);
    expect(gaps).toHaveLength(1);
    expect(toPage(s, gaps[0][0], 0)[0]).toBeCloseTo(100, -0.5);
    expect(toPage(s, gaps[0][1], 0)[0]).toBeCloseTo(130, -0.5);
  });

  it('рассказывает, где на полосе краска и где кончаются ячейки', () => {
    const [s] = stripsOf(sheet(520, 200, (x, y) => ((x > 60 && x < 100) || (x > 330 && x < 400)) && Math.abs(y - 100) < 12 ? 10 : 245), [straight(50, 110, 100), straight(320, 410, 100)]);
    const { top, bottom, walls } = sightOf(s);
    const x = s.cells[0].x + s.cells[0].w / 2;
    expect((top[Math.round(x)] + bottom[Math.round(x)]) / 2).toBeCloseTo(s.h / 2, -0.5);
    expect(top[2]).toBe(255);
    expect(walls).toHaveLength(1);
    expect(walls[0]).toBeGreaterThan(s.cells[0].x + s.cells[0].w);
    expect(walls[0]).toBeLessThan(s.cells[1].x);
  });
});
