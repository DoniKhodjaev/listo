import { beforeAll, describe, expect, it } from 'vitest';
import { FontBook, newPdf, savePdf, type Face } from '@/core/doc';
import type { Raster } from '@/core/env';
import { Painter } from '@/core/painter';
import { placeForm } from '@/core/doc';
import { withPdfium } from '@/core/pdfium';
import { alike, blurred, drawn, traced, type Pose } from '@/core/scan/type';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);

const K = 200 / 72;
const [W, H] = [120, 40];
let book: FontBook;
const faces: Record<string, Face> = {};
beforeAll(async () => {
  book = new FontBook(await newPdf());
  for (const id of ['times', 'arial']) for (const bold of [false, true]) faces[id + (bold ? ' bold' : '')] = await book.face(id, { bold });
});

/** Слово, нарисованное движком PDFium: им проверяем свою отрисовку */
async function shot(text: string, id: string, size: number, o: { bold?: boolean; angle?: number; x?: number; y?: number } = {}): Promise<{ r: Raster; w: number; h: number }> {
  const doc = await newPdf();
  const page = doc.addPage([W, H]);
  const own = new FontBook(doc);
  const face = await own.face(id, { bold: o.bold });
  const p = new Painter(doc, W, H);
  const [x, y] = [o.x ?? 10, o.y ?? 25];
  p.rotated(o.angle ?? 0, x, y, () => p.text(face, text, x, y, size));
  placeForm(page, p.toForm(), { x: 0, y: 0, w: W, h: H });
  // Втрое мельче и с усреднением: движок сам округляет положение букв до точек
  const big = await withPdfium({ name: 'x', bytes: await savePdf(doc) }, (d) => d.render(0, K * 3));
  const [w, h] = [Math.floor(big.width / 3), Math.floor(big.height / 3)];
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let sum = 0;
    for (let v = 0; v < 3; v++) for (let u = 0; u < 3; u++) sum += big.data[((j * 3 + v) * big.width + i * 3 + u) * 4];
    data.fill(sum / 9, (j * w + i) * 4, (j * w + i) * 4 + 3);
  }
  return { r: { width: w, height: h, data }, w, h };
}
/** Насколько закрашена каждая точка */
const dark = (r: Raster) => Float32Array.from({ length: r.width * r.height }, (_, i) => 1 - r.data[i * 4] / 255);
const pose = (p: Partial<Pose>): Pose => ({ x: 10 * K, y: 25 * K, size: 12 * K, stretch: 1, grow: 0, lean: 0, sx: 0, sy: 0, crisp: 1, angle: 0, ...p });
const off = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.reduce((s, v) => s + v, 0);

describe('буквы снимка', () => {
  it.each([['times', 'Кравцов, д. 18'], ['arial', 'Лампа 9 Вт, йё']])('буквы ложатся туда же, куда их ставит движок (%s)', async (id, text) => {
    const { r, w, h } = await shot(text, id, 12);
    expect(off(dark(r), drawn(traced(faces[id], text), pose({}), w, h))).toBeLessThan(0.08);
  });

  it('наклонная строка идёт под тем же углом', async () => {
    const { r, w, h } = await shot('Андреевич', 'times', 12, { angle: 4 });
    expect(off(dark(r), drawn(traced(faces.times, 'Андреевич'), pose({ angle: (4 * Math.PI) / 180 }), w, h))).toBeLessThan(0.1);
    expect(off(dark(r), drawn(traced(faces.times, 'Андреевич'), pose({}), w, h))).toBeGreaterThan(0.4);
  });

  it('толщина штриха растёт на столько, на сколько просили, а просветы букв сужаются', () => {
    const bar = traced(faces.arial, 'I');
    const width = (grow: number) => {
      const row = drawn(bar, pose({ grow, size: 40 }), 200, 90).subarray(200 * 55, 200 * 56);
      return row.reduce((s, v) => s + v, 0);
    };
    expect(width(1) - width(0)).toBeCloseTo(2, 1);
    expect(width(0) - width(-0.5)).toBeCloseTo(1, 1);
    const hole = (grow: number) => {
      const row = drawn(traced(faces.arial, 'O'), pose({ grow, size: 40 }), 200, 90).subarray(200 * 55, 200 * 56);
      const [first, last] = [row.findIndex((v) => v > 0.5), row.findLastIndex((v) => v > 0.5)];
      return row.subarray(first, last).reduce((s, v) => s + 1 - v, 0);
    };
    expect(hole(0) - hole(1)).toBeCloseTo(2, 0);
  });

  it('по мутному шумному слову находятся место, размер, мягкость и толщина', async () => {
    const { r, w, h } = await shot('Рустамовны', 'times', 11, { x: 14, y: 24 });
    const soft = blurred(dark(r), w, h, 1.3, 1.3);
    let seed = 5;
    const noisy = soft.map((v) => v * 0.7 + (((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5) * 0.12);
    // Начинаем с промахом: на две точки вбок, на две вниз, на три процента по размеру
    const got = alike(noisy, w, h, traced(faces.times, 'Рустамовны'), pose({ x: 14 * K + 2, y: 24 * K + 2, size: 11.3 * K, sx: 0.8, sy: 0.8 }));
    // Похожесть портит только шум: лучше настоящего рисунка всё равно не найти
    const dot = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + v * b[i], 0);
    const best = dot(noisy, soft) / Math.sqrt(dot(noisy, noisy) * dot(soft, soft));
    expect(got.match).toBeGreaterThan(best - 0.005);
    expect(Math.abs(got.pose.y - 24 * K)).toBeLessThan(0.35);
    expect(Math.abs(got.pose.size * got.pose.stretch - 11 * K)).toBeLessThan(0.35);
    expect(Math.abs(got.pose.sx - 1.3)).toBeLessThan(0.3);
    expect(Math.abs(got.pose.grow)).toBeLessThan(0.25);
    expect(Math.abs(got.force - 0.7)).toBeLessThan(0.08);
  });

  it('буквы, снятые сбоку, находятся вместе со своим завалом', () => {
    const [w, h] = [180, 80];
    for (const lean of [-0.08, 0.05, 0.11]) {
      const seen = drawn(traced(faces.times, 'Рустамовны'), pose({ x: 14 * K, y: 24 * K, size: 11 * K, lean, sx: 1, sy: 1 }), w, h);
      const got = alike(seen, w, h, traced(faces.times, 'Рустамовны'), pose({ x: 14 * K + 1, y: 24 * K + 1, size: 11 * K, sx: 1, sy: 1 }));
      expect(Math.abs(got.pose.lean - lean)).toBeLessThan(0.02);
      expect(got.match).toBeGreaterThan(0.995);
    }
  });

  // Рядом идут другие проверки, и время скачет: одного верного замера достаточно
  it('крупное слово находится так же точно, как мелкое, и почти так же быстро', { retry: 3 }, () => {
    const face = traced(faces['arial bold'], 'Договор');
    /** Подобрать слово такого размера, в точках, начав с промаха */
    const find = (size: number) => {
      const [w, h] = [Math.ceil(size * 5), Math.ceil(size * 1.8)];
      const own = pose({ x: size * 0.4, y: size * 1.2, size, sx: 0.9, sy: 0.7, crisp: 1.4, grow: 0.3 });
      let seed = 5;
      const seen = drawn(face, own, w, h).map((v) => v * 0.85 + (((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5) * 0.06);
      const start = performance.now();
      const got = alike(seen, w, h, face, pose({ x: own.x + size * 0.05, y: own.y - size * 0.04, size: size * 1.05, sx: 0.4 + size * 0.012, sy: 0.4 + size * 0.012 }));
      const time = performance.now() - start;
      for (const k of ['x', 'y', 'size', 'sx', 'sy', 'grow'] as const) expect(Math.abs(got.pose[k] - own[k]), `${k} у ${size}: ${got.pose[k]}`).toBeLessThan(0.25);
      expect(off(drawn(face, own, w, h), drawn(face, got.pose, w, h)), String(size)).toBeLessThan(0.02);
      expect(Math.abs(got.force - 0.85)).toBeLessThan(0.02);
      return time;
    };
    const quick = Math.min(...[1, 2, 3].map(() => find(40)));
    // Точек у него в двадцать пять раз больше
    expect(Math.min(find(200), find(200)) / quick).toBeLessThan(16);
  });

  it('резкость, которую добавил копир, находится вместе с мягкостью', () => {
    const [w, h] = [180, 80];
    const face = traced(faces.times, 'Рустамовны');
    const soft = drawn(face, pose({ x: 14 * K, y: 24 * K, size: 11 * K, sx: 1.5, sy: 1.5 }), w, h);
    // Копир растягивает серое между белым и чёрным: середина края остаётся на месте, а сам край становится втрое круче
    const copied = soft.map((v) => Math.min(1, Math.max(0, (v - 0.5) * 3 + 0.5)));
    const from = pose({ x: 14 * K + 1, y: 24 * K + 1, size: 11 * K, sx: 1, sy: 1 });
    const got = alike(copied, w, h, face, from);
    expect(got.match).toBeGreaterThan(0.998);
    expect(off(copied, drawn(face, got.pose, w, h).map((v) => v * got.force))).toBeLessThan(0.05);
    // Там, где копира не было, резкость не выдумывается
    expect(alike(soft, w, h, face, from).pose.crisp).toBeLessThan(1.15);
  });

  it('своё семейство и своя жирность похожи больше чужих', async () => {
    for (const [id, bold] of [['times', false], ['times', true], ['arial', false], ['arial', true]] as const) {
      const { r, w, h } = await shot('Поставщик', id, 11, { bold });
      const soft = blurred(dark(r), w, h, 1, 1);
      const list = Object.entries(faces).map(([name, face]) => ({ name, ...alike(soft, w, h, traced(face, 'Поставщик'), pose({ size: 11 * K, sx: 1, sy: 1 })) }));
      expect(list.sort((a, b) => b.match - a.match)[0].name).toBe(id + (bold ? ' bold' : ''));
    }
  });
});
