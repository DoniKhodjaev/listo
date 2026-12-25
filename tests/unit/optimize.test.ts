import { beforeAll, describe, expect, it } from 'vitest';
import { env, silentCtx as ctx } from '@/core/env';
import { embedImage, loadPdf, savePdf } from '@/core/doc';
import { withPdfium } from '@/core/pdfium';
import * as opt from '@/core/ops/optimize';
import { merge } from '@/core/ops/organize';
import { rasterize } from '@/core/ops/decorate';
import { installNodeEnv } from './node-env';
import { darkness, inspect, makePdf, samplePng } from './fixtures';

beforeAll(installNodeEnv);

/** Похоже на фотографию: плавные переходы и лёгкий шум */
const photo = async (w: number, h: number) => {
  const data = new Uint8ClampedArray(w * h * 4);
  let s = 1;
  for (let i = 0; i < w * h; i++) {
    s = (s * 16807) % 2147483647;
    const n = (s & 15) - 8;
    const [x, y] = [i % w, Math.floor(i / w)];
    data.set([120 + 100 * Math.sin(x / 90) + n, 120 + 90 * Math.cos(y / 70) + n, 140 + 60 * Math.sin((x + y) / 120) + n, 255], i * 4);
  }
  return env().encodeImage({ width: w, height: h, data }, 'image/jpeg', 0.96);
};
const withPhoto = async () => {
  const jpg = await photo(1600, 1200);
  return makePdf({ pages: 1, draw: async (d) => d.getPage(0).drawImage(await embedImage(d, jpg), { x: 60, y: 200, width: 400, height: 300 }) });
};

describe('сжатие', () => {
  it('уменьшает картинки до нужной плотности, текст не трогает', async () => {
    const f = await withPhoto();
    const [r] = await opt.compress(f, { level: 'medium' }, ctx);
    expect(r.bytes.length).toBeLessThan(f.bytes.length * 0.5);
    expect(r.note).toMatch(/меньше на \d+%/);
    const i = await inspect(r.bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0]).toContain('Настоящий договор');
    const m = await withPdfium({ name: 'x', bytes: r.bytes }, (d) => d.images(0)[0]);
    expect(m.width).toBeGreaterThan(780);
    expect(m.width).toBeLessThan(860);
  });

  it('подгоняет под размер', async () => {
    const f = await withPhoto();
    const [r] = await opt.compress(f, { level: 'target', targetMb: 0.06 }, ctx);
    expect(r.bytes.length).toBeLessThan(0.06 * 1024 * 1024);
    expect((await inspect(r.bytes)).ok).toBe(true);
  });

  it('PNG с прозрачностью остаётся прозрачным', async () => {
    const w = 900;
    const data = new Uint8ClampedArray(w * w * 4);
    for (let i = 0; i < w * w; i++) data.set([200, (i % w) / 4, i % 251, i % w < w / 2 ? 0 : 255], i * 4);
    const png = await env().encodeImage({ width: w, height: w, data }, 'image/png');
    const f = await makePdf({ pages: 1, draw: async (d) => d.getPage(0).drawImage(await embedImage(d, png), { x: 100, y: 100, width: 200, height: 200 }) });
    const [r] = await opt.compress(f, { level: 'strong' }, ctx);
    expect(r.bytes.length).toBeLessThan(f.bytes.length);
    expect(await darkness(r.bytes, 0, 0.18, 0.66, 0.14, 0.2, 250)).toBe(0);
    expect(await darkness(r.bytes, 0, 0.36, 0.66, 0.12, 0.2, 250)).toBeGreaterThan(0.9);
  });

  it('скан раскладывает на слои: буквы резкие, файл маленький', async () => {
    const lines = Array.from({ length: 28 }, (_, i) => `${i + 1}. Строка договора с обычным текстом средней длины.`);
    const [scan] = await rasterize(await makePdf({ pages: 1, text: () => lines }), { dpi: 200, look: 'scan', quality: 0.9, keepText: true, noise: 0.3, tilt: 0.2 }, ctx);
    const [plain] = await opt.compress({ name: 'с.pdf', bytes: scan.bytes }, { level: 'medium' }, ctx);
    const [layered] = await opt.compress({ name: 'с.pdf', bytes: scan.bytes }, { level: 'medium', scans: true }, ctx);
    expect(layered.bytes.length).toBeLessThan(plain.bytes.length * 0.6);
    const i = await inspect(layered.bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0]).toContain('Строка договора');
    const a = await darkness(scan.bytes, 0, 0.08, 0.06, 0.6, 0.5, 120);
    const b = await darkness(layered.bytes, 0, 0.08, 0.06, 0.6, 0.5, 120);
    expect(Math.abs(a - b)).toBeLessThan(a * 0.6);
  });

  it('одинаковые шрифты и картинки хранит один раз', async () => {
    const f = await withPhoto();
    const [m] = await merge([f, { ...f, bytes: f.bytes.slice() }, { ...f, bytes: f.bytes.slice() }], { bookmarks: false, padOdd: false }, ctx);
    const doc = await loadPdf({ name: 'x', bytes: m.bytes });
    expect(opt.dedupe(doc)).toBeGreaterThan(1);
    const bytes = await savePdf(doc);
    expect(bytes.length).toBeLessThan(f.bytes.length * 1.2);
    const i = await inspect(bytes);
    expect(i).toMatchObject({ ok: true, pages: 3 });
    expect(i.text[2]).toContain('Настоящий договор');
  });

  it('не увеличивает уже сжатый файл', async () => {
    const f = await makePdf({ pages: 1 });
    const [r] = await opt.compress(f, { level: 'light' }, ctx);
    expect(r.bytes.length).toBeLessThanOrEqual(f.bytes.length);
  });
});

describe('ремонт', () => {
  it('чинит файл с битой таблицей ссылок', async () => {
    const f = await makePdf({ pages: 3 });
    const doc = await loadPdf(f);
    const raw = await savePdf(doc, false);
    const broken = raw.slice(0, raw.length - 180);
    const [r] = await opt.repair({ name: 'б.pdf', bytes: broken });
    expect(await inspect(r.bytes)).toMatchObject({ ok: true, pages: 3 });
    expect(r.note).toMatch(/починен|восстановлен/);
    await expect(opt.repair({ name: 'мусор.pdf', bytes: new TextEncoder().encode('это не пдф') })).rejects.toThrow();
  });
  it('готовит к быстрому просмотру', async () => {
    const [r] = await opt.linearize(await makePdf({ pages: 3 }));
    expect(new TextDecoder('latin1').decode(r.bytes.subarray(0, 1200))).toContain('/Linearized');
    void samplePng;
  });
});
