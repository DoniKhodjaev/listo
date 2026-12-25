import { beforeAll, describe, expect, it } from 'vitest';
import { env, silentCtx as ctx, type PdfFile, type Raster } from '@/core/env';
import { sniffImage } from '@/core/light';
import { convertImage, cropImage, hideInImage, markImage, scaleImage, squeezeImage, turnImage, viewImage, type HideOptions, type ScaleOptions, type SqueezeOptions } from '@/core/ops/images';
import { jpegInfo, pngDpi } from '@/core/picture';
import { bareJpeg, exifOf, openShots, tiffPages, writeShot, writeTiff } from '@/core/shot';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);

/** Цветной рисунок без шума: у каждой четверти свой цвет, посередине круг */
function drawing(width = 240, height = 160, alpha = false): Raster {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = (x - width / 2) ** 2 + (y - height / 2) ** 2 < (height / 4) ** 2;
      const c = inside ? [250, 220, 40] : [x < width / 2 ? 200 : 40, y < height / 2 ? 60 : 180, (x * 255) / width];
      data.set([...c, alpha && !inside ? 0 : 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}
const at = (r: Raster, x: number, y: number) => [...r.data.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4)];
const png = async (r = drawing(), name = 'рисунок.png'): Promise<PdfFile> => ({ name, bytes: await env().encodeImage(r, 'image/png') });
const jpg = async (r = drawing(), q = 100, name = 'снимок.jpg'): Promise<PdfFile> => ({ name, bytes: await env().encodeJpeg(r, q) });
const back = async (b: Uint8Array) => (await openShots({ name: 'x', bytes: b }))[0].raster;
const squeeze: SqueezeOptions = { by: 'quality', quality: 0.75, limit: 0, side: 0, format: 'same', exif: false };

/** EXIF с поворотом и названием камеры */
function withCamera(b: Uint8Array, orientation: number): Uint8Array {
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 2, 0x01, 0x0f, 0, 2, 0, 0, 0, 4, 0x43, 0x41, 0x4d, 0, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  return new Uint8Array([...b.subarray(0, 2), 0xff, 0xe1, 0, body.length + 2, ...body, ...b.subarray(2)]);
}

describe('сжатие картинок', () => {
  it('JPEG становится меньше, а картинка остаётся похожей', async () => {
    const f = await jpg();
    const [r] = await squeezeImage(f, squeeze, ctx);
    expect(r).toMatchObject({ name: 'снимок.jpg', mime: 'image/jpeg' });
    expect(r.bytes.length).toBeLessThan(f.bytes.length * 0.7);
    expect(r.note).toMatch(/меньше на \d+%/);
    const [a, b] = [at(await back(f.bytes), 30, 30), at(await back(r.bytes), 30, 30)];
    a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(12));
  });
  it('рисунок в PNG остаётся в PNG с прозрачностью и худеет за счёт палитры', async () => {
    const f = await png(drawing(240, 160, true));
    const [r] = await squeezeImage(f, squeeze, ctx);
    expect(sniffImage(r.bytes)).toBe('png');
    expect(r.bytes.length).toBeLessThan(f.bytes.length);
    expect(at(await back(r.bytes), 2, 2)[3]).toBe(0);
    expect(at(await back(r.bytes), 120, 80)[3]).toBe(255);
  });
  it('уже сжатое второй раз не портит', async () => {
    const f = await jpg(drawing(), 40);
    const [r] = await squeezeImage(f, { ...squeeze, quality: 0.9 }, ctx);
    expect(r.note).toBe('уже сжата, меньше без потери качества не выходит');
    expect([...(await back(r.bytes)).data]).toEqual([...(await back(f.bytes)).data]);
  });
  it('укладывается в нужный размер, а если не выходит качеством, уменьшает саму картинку', async () => {
    const noisy = drawing(600, 400);
    for (let i = 0; i < noisy.data.length; i++) if (i % 4 < 3) noisy.data[i] += ((i * 7919) % 61) - 30;
    const f = await jpg(noisy, 95);
    for (const limit of [60, 12]) {
      const [r] = await squeezeImage(f, { ...squeeze, by: 'size', limit }, ctx);
      expect(r.bytes.length).toBeLessThanOrEqual(limit * 1024);
      expect(r.bytes.length).toBeGreaterThan(limit * 1024 * 0.4);
    }
    expect((await squeezeImage(f, { ...squeeze, by: 'size', limit: 12 }, ctx))[0].note).toMatch(/в точках \d+ × \d+/);
    expect((await squeezeImage(f, { ...squeeze, by: 'size', limit: 5000 }, ctx))[0].note).toBe('уже меньше нужного размера');
    await expect(squeezeImage(f, { ...squeeze, by: 'size', limit: 0 }, ctx)).rejects.toThrow('Укажите, сколько килобайт');
  });
  it('пометки камеры убирает, а по просьбе оставляет; поворот при этом не теряется', async () => {
    const bytes = withCamera((await jpg(drawing(), 60)).bytes, 6);
    expect(jpegInfo(bytes).orientation).toBe(6);
    const bare = bareJpeg(bytes);
    expect(jpegInfo(bare).orientation).toBe(6);
    expect(new TextDecoder('latin1').decode(bare)).not.toContain('CAM');
    const [gone] = await squeezeImage({ name: 'a.jpg', bytes }, { ...squeeze, quality: 0.4 }, ctx);
    expect(exifOf(gone.bytes)).toBeUndefined();
    const [kept] = await squeezeImage({ name: 'a.jpg', bytes }, { ...squeeze, quality: 0.4, exif: true }, ctx);
    expect(new TextDecoder('latin1').decode(exifOf(kept.bytes)!)).toContain('CAM');
    // Точки уже повёрнуты, поэтому поворачивать их ещё раз просмотрщик не должен
    expect(jpegInfo(kept.bytes).orientation).toBe(1);
  });
});

describe('размер и обрезка', () => {
  const scale: ScaleOptions = { by: 'percent', percent: 50, side: 0, w: 0, h: 0, fit: 'inside', grow: false, exif: false };
  const dims = async (o: Partial<ScaleOptions>, r = drawing()) => {
    const [f] = await scaleImage(await png(r), { ...scale, ...o });
    const x = await back(f.bytes);
    return [x.width, x.height];
  };
  it('процент, сторона и точный размер', async () => {
    expect(await dims({})).toEqual([120, 80]);
    expect(await dims({ by: 'side', side: 60 })).toEqual([60, 40]);
    expect(await dims({ by: 'side', side: 600 })).toEqual([240, 160]);
    expect(await dims({ by: 'side', side: 480, grow: true })).toEqual([480, 320]);
    expect(await dims({ by: 'exact', w: 100, h: 100 })).toEqual([100, 67]);
    expect(await dims({ by: 'exact', w: 0, h: 80 })).toEqual([120, 80]);
    expect(await dims({ by: 'exact', w: 100, h: 100, fit: 'cover' })).toEqual([100, 100]);
    expect(await dims({ by: 'exact', w: 100, h: 100, fit: 'pad' })).toEqual([100, 100]);
    expect(await dims({ by: 'exact', w: 300, h: 50, fit: 'stretch' })).toEqual([300, 50]);
    await expect(dims({ by: 'exact', w: 100, h: 0, fit: 'cover' })).rejects.toThrow('Укажите размер');
  });
  it('поля вокруг белые у обычной картинки и прозрачные у прозрачной', async () => {
    const pad = async (alpha: boolean) => at(await back((await scaleImage(await png(drawing(240, 160, alpha)), { ...scale, by: 'exact', w: 100, h: 100, fit: 'pad' }))[0].bytes), 50, 3);
    expect(await pad(false)).toEqual([255, 255, 255, 255]);
    expect((await pad(true))[3]).toBe(0);
  });
  it('вырезает рамку и убирает одноцветные поля', async () => {
    const [a] = await cropImage(await png(), { mode: 'area', area: { x: 0.5, y: 0.5, w: 0.5, h: 0.25 } });
    const r = await back(a.bytes);
    expect([r.width, r.height]).toEqual([120, 40]);
    expect(at(r, 119, 39)).toEqual(at(drawing(), 239, 119));
    const [sq] = await cropImage(await png(), { mode: 'area', area: { x: 0, y: 0, w: 1, h: 0.5 }, ratio: 1 });
    expect([(await back(sq.bytes)).width, (await back(sq.bytes)).height]).toEqual([80, 80]);
    const [padded] = await scaleImage(await png(), { ...scale, by: 'exact', w: 240, h: 240, fit: 'pad' });
    const [b] = await cropImage({ name: 'x.png', bytes: padded.bytes }, { mode: 'trim' });
    expect([(await back(b.bytes)).width, (await back(b.bytes)).height]).toEqual([240, 160]);
  });
  it('поворачивает по часовой и отражает', async () => {
    const src = drawing();
    const turned = await back((await turnImage(await png(), { turn: '90', flip: 'none' }))[0].bytes);
    expect([turned.width, turned.height]).toEqual([160, 240]);
    expect(at(turned, 159, 0)).toEqual(at(src, 0, 0));
    const flipped = await back((await turnImage(await png(), { turn: '0', flip: 'h' }))[0].bytes);
    expect(at(flipped, 0, 5)).toEqual(at(src, 239, 5));
    await expect(turnImage(await png(), { turn: '0', flip: 'none' })).rejects.toThrow('Выберите поворот');
  });
});

describe('форматы', () => {
  it('прозрачное в JPG ложится на выбранный цвет', async () => {
    const [f] = await convertImage(await png(drawing(240, 160, true)), { format: 'jpeg', quality: 0.95, back: '#204060' });
    expect(f).toMatchObject({ name: 'рисунок.jpg', mime: 'image/jpeg' });
    at(await back(f.bytes), 3, 3).forEach((v, i) => expect(Math.abs(v - [32, 64, 96, 255][i])).toBeLessThan(6));
  });
  it('TIFF записывается без потерь, со всеми страницами и разрешением, и читается обратно', async () => {
    const pages = [drawing(300, 700), drawing(90, 40, true)];
    const bytes = writeTiff(pages.map((raster) => ({ raster, dpi: 300 })));
    const list = await tiffPages(bytes);
    expect(list.map((p) => [p.raster.width, p.raster.height, p.dpi, p.torn])).toEqual([[300, 700, 300, false], [90, 40, 300, false]]);
    expect(Buffer.compare(Buffer.from(list[0].raster.data), Buffer.from(pages[0].data))).toBe(0);
    expect(at(list[1].raster, 1, 1)[3]).toBe(0);
    const out = await convertImage({ name: 'скан.tif', bytes }, { format: 'png', quality: 1, back: '#ffffff' });
    expect(out.map((f) => f.name)).toEqual(['скан-1.png', 'скан-2.png']);
    expect(Math.round(pngDpi(out[0].bytes))).toBe(300);
    // Правка TIFF возвращает TIFF с теми же страницами
    const [turned] = await turnImage({ name: 'скан.tif', bytes }, { turn: '180', flip: 'none' });
    expect((await tiffPages(turned.bytes)).length).toBe(2);
  });
  it('архив с картинками просит распаковать, а не падает', async () => {
    await expect(openShots({ name: 'комикс.cbz', bytes: new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]) })).rejects.toThrow('архив с картинками');
  });
  it('для показа отдаёт уменьшенную копию, а размеры называет настоящие', async () => {
    const v = await viewImage(await png(), { side: 100 });
    expect(v).toMatchObject({ width: 240, height: 160, mime: 'image/jpeg', count: 1 });
    expect((await back(v.bytes)).width).toBe(100);
  });
  it('разрешение сканера переживает перезапись', async () => {
    const f = { name: 'a.jpg', bytes: await writeShot(drawing(), 'jpeg', { dpi: 300 }) };
    expect(jpegInfo((await turnImage(f, { turn: '90', flip: 'none' }))[0].bytes).dpi).toBe(300);
  });
});

describe('скрыть и пометить', () => {
  const hide: HideOptions = { areas: [{ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }], look: 'fill', cells: 4, color: '#000000', round: false };
  it('закрашивает только обведённое', async () => {
    const r = await back((await hideInImage(await png(), hide))[0].bytes);
    expect(at(r, 120, 80)).toEqual([0, 0, 0, 255]);
    expect(at(r, 59, 80)).toEqual(at(drawing(), 59, 80));
    expect(at(r, 61, 41)).toEqual([0, 0, 0, 255]);
  });
  it('овал оставляет углы, размытие и клетки хранят только средние цвета', async () => {
    const round = await back((await hideInImage(await png(), { ...hide, round: true }))[0].bytes);
    expect(at(round, 61, 41)).toEqual(at(drawing(), 61, 41));
    expect(at(round, 120, 80)).toEqual([0, 0, 0, 255]);
    const stripes = drawing();
    for (let y = 0; y < 160; y++) for (let x = 0; x < 240; x++) stripes.data.set(x % 4 < 2 ? [0, 0, 0] : [255, 255, 255], (y * 240 + x) * 4);
    for (const look of ['blur', 'pixels'] as const) {
      const r = await back((await hideInImage(await png(stripes), { ...hide, look }))[0].bytes);
      const seen = new Set(Array.from({ length: 100 }, (_, i) => at(r, 70 + i, 80)[0]));
      expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(12);
      expect(at(r, 10, 80)[0]).toBe(255);
    }
    await expect(hideInImage(await png(), { ...hide, areas: [] })).rejects.toThrow('Обведите');
  });
  it('водяной знак меняет картинку только там, где он лежит', async () => {
    const src = drawing(400, 300);
    const [f] = await markImage(await png(src), { kind: 'text', text: 'ОБРАЗЕЦ', font: 'arial', bold: true, color: '#ff0000', layout: 'one', anchor: 'br', size: 0.3, angle: 0, opacity: 1, blend: 'normal', under: false } as never);
    const r = await back(f.bytes);
    expect([r.width, r.height]).toEqual([400, 300]);
    let off = 0;
    for (let y = 0; y < 150; y++) for (let x = 0; x < 200; x++) at(r, x, y).forEach((v, i) => (off = Math.max(off, Math.abs(v - at(src, x, y)[i]))));
    expect(off).toBeLessThanOrEqual(1);
    let red = 0;
    for (let i = 0; i < r.data.length; i += 4) if (r.data[i] > 240 && r.data[i + 1] < 20 && r.data[i + 2] < 20) red++;
    expect(red).toBeGreaterThan(200);
  });
  it('под водяным знаком прозрачное остаётся прозрачным', async () => {
    const [f] = await markImage(await png(drawing(400, 300, true)), { kind: 'text', text: 'ОБРАЗЕЦ', font: 'arial', bold: true, color: '#ff0000', layout: 'one', anchor: 'br', size: 0.3, angle: 0, opacity: 0.5, blend: 'normal', under: false } as never);
    const r = await back(f.bytes);
    expect(at(r, 5, 5)[3]).toBe(0);
    expect(at(r, 200, 150)).toEqual([250, 220, 40, 255]);
  });
});
