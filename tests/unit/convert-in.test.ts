import { beforeAll, describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { env, silentCtx as ctx, type Raster } from '@/core/env';
import { withPdfium } from '@/core/pdfium';
import { loadPdf, newPdf, placeForm, savePdf } from '@/core/doc';
import { Painter } from '@/core/painter';
import { embedBits } from '@/core/ccitt';
import { readOutline } from '@/core/outline';
import * as inp from '@/core/ops/convert-in';
import { extractImages } from '@/core/ops/convert-out';
import { installNodeEnv } from './node-env';
import { darkness, inspect, pixel, samplePng } from './fixtures';

beforeAll(installNodeEnv);

const base: inp.ImagesToPdfOptions = { paper: 'A4', orientation: 'auto', margin: 10, fit: 'contain', look: 'none', perPage: 1, separate: false };

/** Картинка, где левый верхний угол красный, а остальное белое */
const corner = async (w: number, h: number, exif?: number) => {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h / 2; y++) for (let x = 0; x < w / 2; x++) data.set([220, 20, 20, 255], (y * w + x) * 4);
  const jpg = await env().encodeImage({ width: w, height: h, data }, 'image/jpeg', 0.95);
  if (!exif) return jpg;
  const app1 = Uint8Array.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, exif, 0, 0, 0, 0, 0, 0]);
  const out = new Uint8Array(jpg.length + app1.length);
  out.set(jpg.subarray(0, 2));
  out.set(app1, 2);
  out.set(jpg.subarray(2), 2 + app1.length);
  return out;
};

describe('картинки в PDF', () => {
  it('подбирает ориентацию листа под картинку', async () => {
    const [r] = await inp.imagesToPdf([{ name: 'широкая.png', bytes: samplePng(400, 200) }, { name: 'узкая.png', bytes: samplePng(200, 400) }], base, ctx);
    const i = await inspect(r.bytes);
    expect(i).toMatchObject({ ok: true, sizes: [[842, 595], [595, 842]] });
    expect(r.name).toBe('широкая + ещё 1.pdf');
  });

  it('лист по размеру картинки', async () => {
    const [r] = await inp.imagesToPdf([{ name: 'a.png', bytes: samplePng(400, 200) }], { ...base, paper: 'fit', margin: 0 }, ctx);
    expect((await inspect(r.bytes)).sizes[0]).toEqual([842, 421]);
  });

  // Куда должен попасть красный угол после поворота по EXIF: доли листа
  it.each([[1, 0.25, 0.25], [2, 0.75, 0.25], [3, 0.75, 0.75], [4, 0.25, 0.75], [5, 0.25, 0.25], [6, 0.75, 0.25], [7, 0.75, 0.75], [8, 0.25, 0.75]])('учитывает поворот телефона, EXIF %i', async (o, x, y) => {
    const [r] = await inp.imagesToPdf([{ name: 'фото.jpg', bytes: await corner(300, 200, o) }], { ...base, paper: 'fit', margin: 0 }, ctx);
    const [w, h] = (await inspect(r.bytes)).sizes[0];
    expect(w > h).toBe(o < 5);
    const at = await pixel(r.bytes, 0, w * x, h * y);
    expect(at[0]).toBeGreaterThan(200);
    expect(at[1]).toBeLessThan(60);
    expect((await pixel(r.bytes, 0, w * (1 - x), h * (1 - y)))[1]).toBeGreaterThan(240);
  });

  it('вид можно задать каждой картинке отдельно', async () => {
    const [r] = await inp.imagesToPdf([{ name: 'цвет.jpg', bytes: await corner(300, 200) }, { name: 'чб.jpg', bytes: await corner(300, 200), look: 'bw' }], { ...base, paper: 'fit', margin: 0 }, ctx);
    const [w, h] = (await inspect(r.bytes)).sizes[0];
    const [color, bw] = [await pixel(r.bytes, 0, w * 0.25, h * 0.25), await pixel(r.bytes, 1, w * 0.25, h * 0.25)];
    expect(color[0] - color[1]).toBeGreaterThan(150);
    expect(new Set(bw.slice(0, 3)).size).toBe(1);
  });

  it('по четыре на лист, отдельные файлы и CBZ', async () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ name: `${i}.png`, bytes: samplePng(100, 140) }));
    expect((await inspect((await inp.imagesToPdf(five, { ...base, perPage: 4 }, ctx))[0].bytes)).pages).toBe(2);
    expect(await inp.imagesToPdf(five, { ...base, separate: true }, ctx)).toHaveLength(5);
    const cbz = zipSync({ 'стр 10.png': samplePng(50, 80), 'стр 2.png': samplePng(80, 50), 'readme.txt': new Uint8Array(3) });
    const [c] = await inp.imagesToPdf([{ name: 'комикс.cbz', bytes: cbz }], base, ctx);
    expect((await inspect(c.bytes)).sizes).toEqual([[842, 595], [595, 842]]);
    await expect(inp.imagesToPdf([{ name: 'x.png', bytes: new Uint8Array([1, 2, 3]) }], base, ctx)).rejects.toThrow(/не похож/);
  });
});

describe('факсовое сжатие G4', () => {
  it.each([[64, 40], [203, 77], [2600, 30]])('восстанавливается точка в точку, %i×%i', async (w, h) => {
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w;) {
        const run = Math.floor(rnd() ** 4 * w * 0.9) + 1;
        const black = rnd() < 0.5;
        // Часть строк повторяет прошлую: так проверяются вертикальные режимы
        for (let k = 0; k < run && x < w; k++, x++) {
          const p = (y * w + x) * 4;
          const v = y % 3 && rnd() > 0.05 ? data[((y - 1) * w + x) * 4] : black ? 0 : 255;
          data[p] = data[p + 1] = data[p + 2] = v;
        }
      }
    }
    const src: Raster = { width: w, height: h, data };
    const doc = await newPdf();
    const page = doc.addPage([w, h]);
    const img = embedBits(doc, src);
    placeForm(page, new Painter(doc, w, h).image(img, 0, 0, w, h).toForm(), { x: 0, y: 0, w, h });
    const [out] = await extractImages({ name: 'x.pdf', bytes: await savePdf(doc) }, { minSize: 1 }, ctx);
    const back = await env().decodeImage(out.bytes);
    expect([back.width, back.height]).toEqual([w, h]);
    let bad = 0;
    for (let i = 0; i < data.length; i += 4) if (Math.abs(back.data[i] - data[i]) > 40) bad++;
    expect(bad).toBe(0);
  });
});

describe('готовая вёрстка', () => {
  it('рисует текст, фон, картинку, ссылку и оглавление', async () => {
    const bytes = await inp.renderDisplay({
      title: 'Письмо', images: { a: samplePng(40, 40) }, footer: 'numbers',
      outline: [{ title: 'Начало', page: 0, children: [] }],
      attachments: [{ name: 'счёт.txt', bytes: new Uint8Array([49]) }],
      pages: [{ width: 400, height: 500, items: [
        { t: 'rect', x: 0, y: 0, w: 400, h: 60, fill: '#2b3fa8' },
        { t: 'text', x: 20, y: 100, w: 160, size: 16, text: 'Здравствуйте, Анна', font: 'arial', bold: true, color: '#1d2321', under: true },
        { t: 'image', x: 20, y: 150, w: 80, h: 80, id: 'a' },
        { t: 'link', x: 20, y: 90, w: 100, h: 16, url: 'https://example.com' },
      ] }],
    }, ctx);
    const i = await inspect(bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0]).toContain('Здравствуйте, Анна');
    expect(await pixel(bytes, 0, 200, 30)).toEqual([43, 63, 168]);
    const doc = await loadPdf({ name: 'x', bytes });
    expect(readOutline(doc)[0].title).toBe('Начало');
    expect(doc.getAttachments()[0].name).toBe('счёт.txt');
    expect(await withPdfium({ name: 'x', bytes }, (d) => d.annotCount(0))).toBe(1);
  });

  it('строку, выровненную по ширине, раздвигает пробелами, а не буквами', async () => {
    const text = 'Reed Bindery №18 has agreed as follows.';
    const letters = async (w: number, spread: boolean) => {
      const bytes = await inp.renderDisplay({ images: {}, pages: [{ width: 500, height: 100, items: [{ t: 'text', x: 20, y: 50, w, size: 12, text, font: 'times', color: '#000000', spread }] }] }, ctx);
      return (await withPdfium({ name: 'x', bytes }, (d) => d.glyphs(0))).filter((g) => g.c > ' ' || !g.gen);
    };
    const [plain, wide] = [await letters(0, false), await letters(260, true)];
    // Пробелы настоящие и по одному: движок ничего не додумывает
    expect(wide.map((g) => g.c).join('')).toBe(text);
    // Строка доходит до края, каждому пробелу досталось поровну
    expect(wide.at(-1)!.bx + wide.at(-1)!.adv!).toBeCloseTo(280, 0);
    const extra = (wide.at(-1)!.bx - plain.at(-1)!.bx) / 6;
    let words = 0;
    plain.forEach((g, i) => {
      expect(wide[i].w, `ширина «${g.c}»`).toBeCloseTo(g.w, 1);
      expect(wide[i].bx - g.bx, `место «${g.c}»`).toBeCloseTo(extra * words, 1);
      if (g.c === ' ') words++;
    });
  });
});

describe('невидимые знаки', () => {
  it('мягкий перенос и пробел нулевой ширины слово не рвут', async () => {
    const letters = async (text: string) => {
      const bytes = await inp.renderDisplay({ images: {}, pages: [{ width: 400, height: 100, items: [{ t: 'text', x: 20, y: 50, w: 0, size: 12, text, font: 'times', color: '#000000' }] }] }, ctx);
      return (await withPdfium({ name: 'x', bytes }, (d) => d.glyphs(0))).filter((g) => !g.gen);
    };
    const [plain, soft] = [await letters('Книга о бумаге'), await letters('Кни\u00adга о бу\u200bма\u2060ге')];
    expect(soft.map((g) => g.c).join('')).toBe('Книга о бумаге');
    expect(soft.at(-1)!.bx).toBeCloseTo(plain.at(-1)!.bx, 2);
  });
});

describe('бумага', () => {
  it.each(['grid', 'lines', 'slant', 'dots', 'mm', 'iso', 'music', 'cornell', 'checklist', 'blank'] as const)('%s', async (kind) => {
    const [r] = await inp.paper({ kind, paper: 'A4', landscape: false, count: 2, step: 5, margin: 10, color: '#7a90c8' });
    const i = await inspect(r.bytes);
    expect(i).toMatchObject({ ok: true, pages: 2 });
    const ink = await darkness(r.bytes, 1, 0, 0, 1, 1, 250);
    if (kind === 'blank') expect(ink).toBe(0);
    else expect(ink).toBeGreaterThan(0.005);
    // Поля остаются чистыми
    expect(await darkness(r.bytes, 1, 0, 0, 0.03, 1, 250)).toBe(0);
  });
  it('календарь: дни на своих местах', async () => {
    const [r] = await inp.paper({ kind: 'calendar', paper: 'A4', landscape: true, count: 1, step: 5, margin: 12, color: '#9aa19d', month: '2027-02' });
    const i = await inspect(r.bytes);
    expect(i.pages).toBe(1);
    expect(i.text[0]).toContain('Февраль');
    expect(i.text[0]).toMatch(/28/);
    expect(i.text[0]).not.toMatch(/29/);
    // 1 февраля 2027 года — понедельник: первая колонка
    const x = await withPdfium({ name: 'x', bytes: r.bytes }, (d) => d.findRegex(0, /(?<!\d)1(?!\d)/)[0]?.boxes[0].x);
    expect(x).toBeLessThan(60);
    const [y] = await inp.paper({ kind: 'calendar', paper: 'A4', landscape: true, count: 1, step: 5, margin: 12, color: '#9aa19d', month: '2027' });
    expect((await inspect(y.bytes)).pages).toBe(12);
  });
});
