import fs from 'node:fs/promises';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { FontBook, newPdf, type Face } from '@/core/doc';
import { env, type Raster } from '@/core/env';
import { mendJpeg, readJpeg, writeJpeg } from '@/core/scan/jpeg';
import { ink, sheet } from './scan-page';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);
let face: Face;
beforeAll(async () => { face = await new FontBook(await newPdf()).face('times'); });

const [W, H] = [203, 117];
/** Цветной лист с буквами: есть и ровные места, и резкие края */
const page = (word = 'Кравцов', w = W, h = H): Raster => {
  const r = ink(ink(sheet(w, h), face, word, { x: 20, y: 60 }), face, 'Илья', { x: 60, y: 98 });
  for (let y = 4; y < 16; y++) for (let x = 120; x < 180; x++) r.data.set([200 - x + y * 4, 60, 40 + x], (y * w + x) * 4);
  return r;
};
const packed = async (r: Raster, o: object = {}): Promise<Uint8Array> => {
  await env().encodeJpeg(r, 80);
  const m = await import('@jsquash/jpeg/encode');
  return new Uint8Array(await m.default(r as ImageData, { quality: 82, ...o }));
};
/** direct — цвета в файле записаны прямо: читалка для проверок об этом сама не догадывается */
const shown = async (bytes: Uint8Array, direct = false): Promise<Raster> => {
  const { width, height, data } = jpeg.decode(bytes, { useTArray: true, colorTransform: direct ? false : undefined });
  return { width, height, data: new Uint8ClampedArray(data) };
};
const cut = (r: Raster, x: number, y: number, w: number, h: number): Raster => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let v = 0; v < h; v++) data.set(r.data.subarray(((y + v) * r.width + x) * 4, ((y + v) * r.width + x + w) * 4), v * w * 4);
  return { width: w, height: h, data };
};
/** Насколько в среднем отличаются два снимка там, где разрешили смотреть */
const apart = (a: Raster, b: Raster, where: (x: number, y: number) => boolean) => {
  let [sum, n] = [0, 0];
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) if (where(x, y)) for (let c = 0; c < 3; c++) {
    sum += Math.abs(a.data[(y * a.width + x) * 4 + c] - b.data[(y * a.width + x) * 4 + c]);
    n++;
  }
  return sum / n;
};

const KINDS: [string, object][] = [
  ['постепенный, цвет вдвое реже', {}],
  ['обычный, цвет вдвое реже', { baseline: true, progressive: false, optimize_coding: false }],
  ['постепенный, цвет в каждой точке', { auto_subsample: false, chroma_subsample: 1 }],
  ['обычный, цвет в каждой точке', { baseline: true, progressive: false, auto_subsample: false, chroma_subsample: 1 }],
  ['серый постепенный', { color_space: 1 }],
  ['серый обычный', { color_space: 1, baseline: true, progressive: false }],
  ['без перевода цвета', { color_space: 2, baseline: true, progressive: false }],
  ['очень сжатый', { quality: 18 }],
  ['почти без сжатия', { quality: 100, auto_subsample: false, chroma_subsample: 1 }],
];

describe('JPEG без пересжатия', () => {
  it.each(KINDS)('%s: прочитанный и записанный заново не меняется ни в одной точке', async (_, o) => {
    const was = await packed(page(), o);
    const j = readJpeg(was)!;
    expect([j.width, j.height]).toEqual([W, H]);
    const now = writeJpeg(j);
    expect((await shown(now)).data).toEqual((await shown(was)).data);
    // Файл не распухает: числа те же, а записаны они не хуже
    expect(now.length).toBeLessThan(was.length * 1.08 + 100);
  });

  it('снимок, записанный другой программой и с метками для сбоев связи, читается так же', async () => {
    const was = new Uint8Array(await fs.readFile(path.join(import.meta.dirname, '../fixtures/restart.jpg')));
    expect((await shown(writeJpeg(readJpeg(was)!))).data).toEqual((await shown(was)).data);
    const plain = await env().encodeImage(page(), 'image/jpeg', 0.7);
    expect((await shown(writeJpeg(readJpeg(plain)!))).data).toEqual((await shown(plain)).data);
  });

  it.each(KINDS)('%s: правка меняет только свои клетки', async (name, o) => {
    const direct = name.startsWith('без перевода');
    const was = await packed(page(), o);
    const old = await shown(was, direct);
    const j = readJpeg(was)!;
    // Место слова целиком: стираем старое и пишем новое
    const box = { x: 14, y: 30, w: 141, h: 41 };
    const gray = name.startsWith('серый');
    const want = page('Орлов');
    if (gray) for (let i = 0; i < want.data.length; i += 4) want.data.fill(want.data[i] * 0.299 + want.data[i + 1] * 0.587 + want.data[i + 2] * 0.114, i, i + 3);
    expect(mendJpeg(j, cut(old, box.x, box.y, box.w, box.h), cut(want, box.x, box.y, box.w, box.h), box)).toBe(true);
    const now = await shown(writeJpeg(j), direct);
    // Клетка 8 на 8, а где цвет реже, то 16 на 16. Ещё точку берёт на себя плавный переход цвета.
    const inside = (x: number, y: number) => x >= (box.x >> 4 << 4) - 1 && x <= ((box.x + box.w + 15) >> 4 << 4) && y >= (box.y >> 4 << 4) - 1 && y <= ((box.y + box.h + 15) >> 4 << 4);
    expect(apart(now, old, (x, y) => !inside(x, y))).toBe(0);
    const mine = (x: number, y: number) => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
    // Новое слово видно не хуже, чем если бы лист сразу сжали вместе с ним
    const once = await shown(await packed(page('Орлов'), o), direct);
    expect(apart(now, want, mine)).toBeLessThan(apart(once, want, mine) * 1.1 + 0.3);
  });

  it('вторая правка не портит первую, а правка на то же самое не меняет ничего', async () => {
    const was = await packed(page());
    const old = await shown(was);
    const once = readJpeg(was)!;
    const word = { x: 16, y: 32, w: 128, h: 32 };
    mendJpeg(once, cut(old, 16, 32, 128, 32), cut(page('Орлов'), 16, 32, 128, 32), word);
    const first = writeJpeg(once);
    const mid = await shown(first);
    const twice = readJpeg(first)!;
    expect(mendJpeg(twice, cut(mid, 48, 80, 96, 32), cut(sheet(W, H), 48, 80, 96, 32), { x: 48, y: 80 })).toBe(true);
    expect(apart(await shown(writeJpeg(twice)), mid, (x, y) => y < 79 || x > 145)).toBe(0);
    const same = readJpeg(was)!;
    expect(mendJpeg(same, cut(old, 5, 5, 100, 60), cut(old, 5, 5, 100, 60), { x: 5, y: 5 })).toBe(true);
    expect((await shown(writeJpeg(same))).data).toEqual(old.data);
  });

  it.each([['чёрных букв на белой копии', 0, 248], ['белых букв на чёрной полосе', 255, 6]])('от %s не остаётся даже лёгкой тени', async (_, word, paper) => {
    const two = page();
    for (let i = 0; i < two.data.length; i += 4) two.data.fill(two.data[i] < 140 ? word : paper, i, i + 3);
    const bytes = await packed(two, { quality: 45 });
    const was = await shown(bytes);
    const now = { ...was, data: was.data.slice() };
    for (let i = 0; i < now.data.length; i += 4) now.data.fill(paper, i, i + 3);
    const j = readJpeg(bytes)!;
    expect(mendJpeg(j, was, now, { x: 0, y: 0 })).toBe(true);
    const { data } = await shown(writeJpeg(j));
    /** Средняя яркость там, где стояли буквы, и там, где всегда была бумага */
    const [letters, rest] = [word, paper].map((v) => {
      const own = [...two.data.keys()].filter((i) => i % 4 === 0 && two.data[i] === v);
      return own.reduce((n, i) => n + data[i], 0) / own.length;
    });
    expect(Math.abs(letters - rest)).toBeLessThan(0.7);
  });

  it('у края листа, где клетка выходит за снимок, правка тоже ложится на место', async () => {
    const was = await packed(page());
    const old = await shown(was);
    const j = readJpeg(was)!;
    const [x, y, w, h] = [W - 37, H - 29, 37, 29];
    const dark = cut(old, x, y, w, h);
    for (let v = 6; v < h; v++) for (let u = 6; u < w; u++) dark.data.fill(40, (v * w + u) * 4, (v * w + u) * 4 + 3);
    mendJpeg(j, cut(old, x, y, w, h), dark, { x, y });
    const now = await shown(writeJpeg(j));
    expect(apart(cut(now, x, y, w, h), dark, () => true)).toBeLessThan(5);
  });

  it('если на листе видно не то, что в снимке, правку не берёт', async () => {
    const was = await packed(page());
    const j = readJpeg(was)!;
    const other = cut(await shown(was), 14, 30, 120, 40);
    // Поверх снимка лежит что-то ещё, или его цвет меняет профиль
    for (let i = 0; i < other.data.length; i += 4) other.data[i] = 255 - other.data[i];
    expect(mendJpeg(j, other, cut(sheet(W, H), 14, 30, 120, 40), { x: 14, y: 30 })).toBe(false);
    expect((await shown(writeJpeg(j))).data).toEqual((await shown(was)).data);
  });

  it('профиль цвета и пометки остаются в файле', async () => {
    const was = await packed(page());
    const note = new TextEncoder().encode('ICC_PROFILE\0\u0001\u0001профиль');
    const seg = new Uint8Array([0xff, 0xe2, 0, note.length + 2, ...note]);
    const file = new Uint8Array([...was.subarray(0, 2), ...seg, ...was.subarray(2)]);
    expect(Buffer.from(writeJpeg(readJpeg(file)!)).includes(Buffer.from(note))).toBe(true);
  });

  it('чужое, необычное и обрезанное не трогает', async () => {
    expect(readJpeg(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(readJpeg(new Uint8Array())).toBeNull();
    const whole = await packed(page(), { baseline: true, progressive: false });
    expect(readJpeg(whole.subarray(0, whole.length >> 1))).toBeNull();
    // Четыре краски вместо трёх цветов, 12 бит на точку, другое сжатие
    const at = whole.findIndex((v, i) => v === 0xff && whole[i + 1] === 0xc0);
    for (const [where, value] of [[9, 4], [4, 12], [1, 0xc9]]) {
      const odd = whole.slice();
      odd[at + where] = value;
      expect(readJpeg(odd)).toBeNull();
    }
    for (let seed = 1; seed < 40; seed++) {
      const bad = whole.slice();
      for (let i = 0; i < 6; i++) bad[(seed * 7919 + i * 104729) % bad.length] ^= 1 << (seed + i) % 8;
      expect(() => readJpeg(bad)).not.toThrow();
    }
  });
});
