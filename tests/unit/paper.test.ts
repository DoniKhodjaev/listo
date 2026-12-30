import { describe, expect, it } from 'vitest';
import type { Raster } from '@/core/env';
import { relaid } from '@/core/scan/lay';
import { paperOf, type Hole } from '@/core/scan/paper';
import { copy, K, sheet as made } from './scan-page';

const [W, H] = [420, 260];
const sheet = (o?: Parameters<typeof made>[2]) => made(W, H, o);

/** Строки «букв»: столбики с мягкими краями, как у снятого текста */
function type(r: Raster, lines: number[], ink = [40, 38, 34]): void {
  for (const top of lines) for (let x = 20; x < W - 24; x++) {
    const at = (x - 20) % 62;
    if (at > 50) continue;
    const cover = [0.35, 0.9, 1, 0.6, 0.1][at % 7] ?? 0;
    for (let y = top; y < top + 16; y++) for (let c = 0; c < 3; c++) {
      const i = (y * W + x) * 4 + c;
      r.data[i] += (ink[c] - r.data[i]) * cover;
    }
  }
}

const LINES = [30, 67, 104, 141, 178, 215];
/** Слово третьей строки вместе с полями */
const HOLE: Hole = { x: 142, y: 98, w: 56, h: 28, ink: [40, 38, 34] };

/** Среднее, разброс и сходство соседних точек внутри рамки, по зелёному каналу, если вычесть тень листа */
function grain(r: Raster, shade: Raster, b: Hole) {
  const v: number[][] = [];
  for (let y = b.y + 3; y < b.y + b.h - 3; y++) v.push(Array.from({ length: b.w - 6 }, (_, i) => r.data[(y * W + b.x + 3 + i) * 4 + 1] - shade.data[(y * W + b.x + 3 + i) * 4 + 1]));
  const all = v.flat();
  const mean = all.reduce((s, x) => s + x, 0) / all.length;
  const power = all.reduce((s, x) => s + (x - mean) ** 2, 0) / all.length;
  const pairs = v.flatMap((row) => row.slice(1).map((x, i) => (x - mean) * (row[i] - mean)));
  return { mean, spread: Math.sqrt(power), alike: pairs.reduce((s, x) => s + x, 0) / pairs.length / power };
}

describe('бумага под стёртым словом', () => {
  const clean = sheet();
  const smooth = sheet({ grain: 0 });

  it('на месте слова та же тень и то же зерно, что и вокруг', () => {
    const r = copy(clean);
    type(r, LINES);
    expect(relaid(r, [HOLE], K).boxes).toHaveLength(1);
    const [now, was] = [grain(r, smooth, HOLE), grain(clean, smooth, HOLE)];
    expect(Math.abs(now.mean - was.mean)).toBeLessThan(1.5);
    expect(now.spread / was.spread).toBeGreaterThan(0.8);
    expect(now.spread / was.spread).toBeLessThan(1.25);
    expect(Math.abs(now.alike - was.alike)).toBeLessThan(0.15);
  });

  it('дальше ряби от сжатия вокруг букв не меняется ни одна точка', () => {
    const r = copy(clean);
    type(r, LINES);
    const was = copy(r);
    relaid(r, [HOLE], K);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x >= HOLE.x - 12 && x < HOLE.x + HOLE.w + 12 && y >= HOLE.y - 12 && y < HOLE.y + HOLE.h + 12) continue;
      expect(r.data[(y * W + x) * 4], `${x},${y}`).toBe(was.data[(y * W + x) * 4]);
    }
    // Соседние слова не задеты и вблизи
    for (const i of was.data.keys()) if (i % 4 === 0) {
      const [x, y] = [(i / 4) % W, Math.floor(i / 4 / W)];
      const inside = x >= HOLE.x && x < HOLE.x + HOLE.w && y >= HOLE.y && y < HOLE.y + HOLE.h;
      if (!inside && was.data[i] < 110) expect(r.data[i], `${x},${y}`).toBe(was.data[i]);
    }
  });

  it('два раза подряд выходит одно и то же: на экране и в файле лист одинаков', () => {
    const [a, b] = [copy(clean), copy(clean)];
    for (const r of [a, b]) {
      type(r, LINES);
      relaid(r, [HOLE], K);
    }
    expect(Buffer.compare(Buffer.from(a.data), Buffer.from(b.data))).toBe(0);
  });

  it('у ровного листа хватает одного цвета, и картинка не нужна', () => {
    const r = sheet({ grain: 0, from: 246, to: 246 });
    type(r, LINES);
    const was = copy(r);
    const flat = relaid(r, [HOLE], K).flat!;
    expect(flat).toHaveLength(1);
    flat[0].forEach((v, c) => expect(Math.abs(v - clamp(246 * [1, 0.97, 0.9][c]))).toBeLessThan(1.5));
    expect(Buffer.compare(Buffer.from(r.data), Buffer.from(was.data))).toBe(0);
  });

  it('под белыми буквами на тёмной плашке остаётся тёмная плашка', () => {
    const r = sheet({ from: 60, to: 52, tone: [0.4, 0.7, 1.1], grain: 3 });
    const truth = copy(r);
    type(r, LINES, [250, 250, 250]);
    relaid(r, [{ ...HOLE, ink: [250, 250, 250] }], K);
    const [now, was] = [grain(r, truth, HOLE), grain(truth, truth, HOLE)];
    expect(Math.abs(now.mean - was.mean)).toBeLessThan(1.5);
  });

  it.each([
    ['тёмные на листе с тенью', clean, [40, 38, 34]],
    ['белые на тёмной плашке', sheet({ from: 60, to: 52, tone: [0.4, 0.7, 1.1], grain: 3 }), [250, 250, 250]],
  ])('под крупными буквами, у которых штрих толще клетки, остаётся та же бумага: %s', (_, bare, ink) => {
    const r = copy(bare);
    // Заголовок в 45 пунктов: штрихи шире девяти пунктов, просветы между ними уже
    for (let x = 46; x < 350; x++) if ((x - 46) % 48 < 27) for (let y = 72; y < 162; y++) for (let c = 0; c < 3; c++) r.data[(y * W + x) * 4 + c] = ink[c];
    relaid(r, [{ x: 32, y: 47, w: 340, h: 150, ink }], K, true);
    let worst = 0;
    for (let y = 60; y + 16 <= 172; y += 8) for (let x = 40; x + 16 <= 360; x += 8) {
      let off = 0;
      for (let v = 0; v < 16; v++) for (let u = 0; u < 16; u++) off += r.data[((y + v) * W + x + u) * 4 + 1] - bare.data[((y + v) * W + x + u) * 4 + 1];
      worst = Math.max(worst, Math.abs(off) / 256);
    }
    expect(worst).toBeLessThan(5);
  });

  it.each([
    ['чёрные на белом листе', sheet({ grain: 3, from: 250, to: 246, tone: [1, 1, 1] }), [4, 4, 4]],
    ['тёмные на листе с тенью', clean, [40, 38, 34]],
    ['бледные на сером листе', sheet({ from: 224, to: 210, tone: [1, 1, 1] }), [150, 150, 150]],
    ['белые на тёмной плашке', sheet({ from: 60, to: 52, tone: [0.4, 0.7, 1.1], grain: 3 }), [250, 250, 250]],
  ])('под жирными подчёркнутыми буквами краски больше, чем просветов, но бумага там прежняя: %s', (_, bare, ink) => {
    const r = copy(bare);
    // Прописные в 14 пунктов: штрихи закрывают три четверти строки, и черта идёт вплотную под ними
    const put = (x: number, y: number) => { for (let c = 0; c < 3; c++) r.data[(y * W + x) * 4 + c] = ink[c]; };
    for (let x = 40; x < 360; x++) {
      if ((x - 40) % 18 < 14) for (let y = 100; y < 127; y++) put(x, y);
      for (let y = 129; y < 134; y++) put(x, y);
    }
    const { shade } = paperOf(r, K, [{ x: 36, y: 92, w: 328, h: 36, ink }]);
    let worst = 0;
    for (let y = 92; y < 128; y++) for (let x = 36; x < 364; x++) worst = Math.max(worst, Math.abs(shade[(y * W + x) * 3 + 1] - bare.data[(y * W + x) * 4 + 1]));
    expect(worst).toBeLessThan(30);
  });

  /** Полоса другого цвета стоит рядом со словом, на девяти разных расстояниях: край попадает в разные места клетки. Ответ — самая испорченная строка точек, а если полоса сбоку, то столбец. */
  function smudge(bare: Raster, paint: (v: number, c: number) => number, side: 'снизу' | 'сверху' | 'справа' | 'слева'): number {
    const along = side === 'снизу' || side === 'сверху';
    return Math.max(...Array.from({ length: 9 }, (_, i) => {
      const from = { снизу: HOLE.y + HOLE.h - 2 + i, сверху: HOLE.y - 38 - i, справа: HOLE.x + HOLE.w + i, слева: HOLE.x - 90 - i }[side];
      const truth = copy(bare);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (along ? y >= from && y < from + 40 : x >= from && x < from + 90) for (let c = 0; c < 3; c++) truth.data[(y * W + x) * 4 + c] = paint(truth.data[(y * W + x) * 4 + c], c);
      type(truth, LINES.filter((y) => y !== 104 && !(along && y + 16 >= from && y <= from + 40)));
      const r = copy(truth);
      type(r, [104]);
      relaid(r, [HOLE], K, true);
      const [x0, y0, w, h] = along ? [HOLE.x, HOLE.y - 14, HOLE.w, HOLE.h + 28] : [HOLE.x - 9, HOLE.y, HOLE.w + 16, HOLE.h];
      const sums = new Float64Array(along ? h : w);
      for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
        const q = ((y0 + v) * W + x0 + u) * 4 + 1;
        sums[along ? v : u] += r.data[q] - truth.data[q];
      }
      return Math.max(...sums.map((n) => Math.abs(n / (along ? w : h))));
    }));
  }
  const white = { from: 250, to: 250, tone: [1, 1, 1] };
  // Зерно под словом случайное, и на фото строка точек уходит на пять-шесть ступеней и без ошибки
  it.each<[string, Raster, (v: number, c: number) => number, number]>([
    ['тёмная полоса на фото', clean, (v, c) => [22, 50, 82][c] + (v % 7), 7],
    ['серая полоса на фото', clean, (v) => v - 45, 7],
    ['серая строка на чистом скане', sheet({ ...white, grain: 0 }), (v) => v - 25, 1.5],
    ['бледная строка на чистом скане', sheet({ ...white, grain: 0 }), (v) => v - 13, 1.5],
    ['бледная строка на скане с лёгким зерном', sheet({ ...white, grain: 2 }), (v) => v - 13, 2],
  ])('%s не пачкает бумагу под соседним словом', (_, bare, paint, limit) => {
    for (const side of ['снизу', 'сверху'] as const) expect(smudge(bare, paint, side), side).toBeLessThan(limit);
    // Столбец короче строки, и рябь бумаги в нём заметнее
    for (const side of ['справа', 'слева'] as const) expect(smudge(bare, paint, side), side).toBeLessThan(limit * 2.5);
  });

  it('синяя печать поверх чёрного слова остаётся', () => {
    const r = copy(clean);
    type(r, LINES);
    const blue = [58, 84, 190];
    // Дуга печати идёт через слово наискосок
    const arc = Array.from({ length: HOLE.h }, (_, i) => [HOLE.x + 20 + Math.round(i * 0.6), HOLE.y + i]);
    const bare = arc.filter(([x, y]) => r.data[(y * W + x) * 4 + 1] > 150);
    for (const [x, y] of arc) for (let u = -1; u < 3; u++) for (let c = 0; c < 3; c++) r.data[(y * W + x + u) * 4 + c] = Math.min(r.data[(y * W + x + u) * 4 + c], blue[c]);
    relaid(r, [HOLE], K);
    const kept = bare.filter(([x, y]) => r.data[(y * W + x) * 4 + 2] - r.data[(y * W + x) * 4] > 60);
    expect(bare.length).toBeGreaterThan(6);
    expect(kept.length / bare.length).toBeGreaterThan(0.9);
  });
});

const clamp = (v: number) => Math.max(0, Math.min(255, v));
