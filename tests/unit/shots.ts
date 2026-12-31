import { concatTransformationMatrix, drawObject, PDFHexString, PDFName, PDFRawStream, popGraphicsState, pushGraphicsState, type PDFDict, type PDFDocument, type PDFPage, type PDFRef } from '@cantoo/pdf-lib';
import { zlibSync } from 'fflate';
import { env, type Raster } from '@/core/env';
import { H, W, type Shot } from './snapped';

/** Каким снимок листа бывает в файле: сканеры и программы пишут его очень по-разному */

const N = PDFName.of;
export type Dict = Record<string, unknown>;
export type Put = NonNullable<Shot['put']>;

export const image = (doc: PDFDocument, r: Raster, data: Uint8Array, dict: Dict): PDFRef =>
  doc.context.register(PDFRawStream.of(doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: r.width, Height: r.height, BitsPerComponent: 8, ...dict } as never) as unknown as PDFDict, data));
export const flate = (doc: PDFDocument, r: Raster, data: Uint8Array, dict: Dict): PDFRef => image(doc, r, zlibSync(data), { Filter: 'FlateDecode', ...dict });
export const light = (r: Raster, i: number) => r.data[i * 4] * 0.299 + r.data[i * 4 + 1] * 0.587 + r.data[i * 4 + 2] * 0.114;
/** По биту на точку: 1 — бумага */
export const bits = (r: Raster, level = 120): Uint8Array => {
  const row = Math.ceil(r.width / 8);
  const out = new Uint8Array(row * r.height);
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) if (light(r, y * r.width + x) > level) out[y * row + (x >> 3)] |= 128 >> (x & 7);
  return out;
};
/** Тот же снимок на чистой белой бумаге */
export const whitened = (r: Raster): Raster => ({ ...r, data: r.data.map((v) => (v > 140 ? 255 : v)) });
export const rgb = (r: Raster): Uint8Array => Uint8Array.from(r.data).filter((_, i) => i % 4 < 3);
export const tight = async (doc: PDFDocument, r: Raster, dict: Dict, o: object = {}): Promise<PDFRef> => {
  await env().encodeJpeg(r, 80);
  const m = await import('@jsquash/jpeg/encode');
  return image(doc, r, new Uint8Array(await m.default(r as ImageData, { quality: 85, ...o })), { Filter: 'DCTDecode', ColorSpace: 'DeviceRGB', ...dict });
};

/** Каким снимок бывает в файле */
export const KINDS: Record<string, (doc: PDFDocument, r: Raster) => PDFRef | Promise<PDFRef>> = {
  'цветной JPEG': async (doc, r) => (await doc.embedJpg(await env().encodeImage(r, 'image/jpeg', 0.9))).ref,
  'постепенный JPEG с редким цветом': (doc, r) => tight(doc, r, {}),
  'серый JPEG': (doc, r) => tight(doc, r, { ColorSpace: 'DeviceGray' }, { color_space: 1 }),
  'JPEG с маской, которая ничего не прячет': async (doc, r) => tight(doc, r, { SMask: flate(doc, r, new Uint8Array(r.width * r.height).fill(255), { ColorSpace: 'DeviceGray' }) }),
  'JPEG внутри ещё одного сжатия': async (doc, r) => {
    const own = doc.context.lookup(await tight(doc, r, {})) as PDFRawStream;
    return image(doc, r, zlibSync(own.contents as Uint8Array), { Filter: ['FlateDecode', 'DCTDecode'], ColorSpace: 'DeviceRGB' });
  },
  'цветной без потерь': (doc, r) => flate(doc, r, rgb(r), { ColorSpace: 'DeviceRGB' }),
  'серый без потерь': (doc, r) => flate(doc, r, Uint8Array.from({ length: r.width * r.height }, (_, i) => light(r, i)), { ColorSpace: 'DeviceGray' }),
  'чёрно-белый': (doc, r) => flate(doc, r, bits(r), { ColorSpace: 'DeviceGray', BitsPerComponent: 1 }),
  'чёрно-белый наоборот': (doc, r) => flate(doc, r, bits(r).map((v) => ~v), { ColorSpace: 'DeviceGray', BitsPerComponent: 1, Decode: [1, 0] }),
  'синий по жёлтому': (doc, r) => flate(doc, r, bits(r), { ColorSpace: ['Indexed', 'DeviceRGB', 1, PDFHexString.of('141e78faf4d2')], BitsPerComponent: 1 }),
};

/** Поставить снимок на лист своей матрицей */
export const at = (page: PDFPage, ref: PDFRef, m: [number, number, number, number, number, number]) => {
  const name = page.node.newXObject('Скан', ref);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m), drawObject(name), popGraphicsState());
};

export const pictures = (doc: PDFDocument): PDFRawStream[] => doc.context.enumerateIndirectObjects().flatMap(([, x]) => (x instanceof PDFRawStream && x.dict.lookup(N('Subtype')) === N('Image') ? [x] : []));

/** Снимки, которые нельзя поправить изнутри */
export const ODD: Record<string, Put> = {
  'чёрные буквы без бумаги': async (doc, page, r) => at(page, flate(doc, r, bits(r), { ImageMask: true, BitsPerComponent: 1 }), [W, 0, 0, H, 0, 0]),
  'снимок с прозрачными местами': async (doc, page, r) => {
    const mask = flate(doc, r, Uint8Array.from({ length: r.width * r.height }, (_, i) => (light(r, i) < 120 ? 255 : 90)), { ColorSpace: 'DeviceGray' });
    at(page, flate(doc, r, rgb(r), { ColorSpace: 'DeviceRGB', SMask: mask }), [W, 0, 0, H, 0, 0]);
  },
  'белая бумага сделана прозрачной': async (doc, page, r) => {
    const clean = whitened(r);
    const mask = flate(doc, r, Uint8Array.from({ length: r.width * r.height }, (_, i) => (light(clean, i) < 250 ? 255 : 0)), { ColorSpace: 'DeviceGray' });
    at(page, await tight(doc, clean, { ColorSpace: 'DeviceGray', SMask: mask }, { color_space: 1 }), [W, 0, 0, H, 0, 0]);
  },
  'бумага вырезана по контуру букв': async (doc, page, r) => {
    const clean = whitened(r);
    at(page, await tight(doc, clean, { ColorSpace: 'DeviceGray', Mask: flate(doc, r, bits(clean, 250), { ImageMask: true, BitsPerComponent: 1 }) }, { color_space: 1 }), [W, 0, 0, H, 0, 0]);
  },
  'бумага и буквы лежат отдельными слоями': async (doc, page, r) => {
    // Так пишут сканеры, чтобы файл вышел маленьким: бумага и цвет букв записаны грубо, и только маска букв подробная
    const flat = (n: number, v: number): PDFRef => {
      const { width, height } = { width: Math.round(r.width / n), height: Math.round(r.height / n) };
      return flate(doc, { width, height } as Raster, new Uint8Array(width * height).fill(v), { ColorSpace: 'DeviceGray' });
    };
    const letters = flat(4, 40);
    (doc.context.lookup(letters) as PDFRawStream).dict.set(N('SMask'), flate(doc, r, Uint8Array.from({ length: r.width * r.height }, (_, i) => (light(r, i) < 120 ? 255 : 0)), { ColorSpace: 'DeviceGray' }));
    for (const ref of [flat(2, 244), letters]) at(page, ref, [W, 0, 0, H, 0, 0]);
  },
  'тот же снимок стоит на листе дважды': async (doc, page, r) => {
    const ref = await KINDS['серый JPEG'](doc, r);
    at(page, ref, [W, 0, 0, H, 0, 0]);
    at(page, ref, [W / 8, 0, 0, H / 8, 10, 10]);
  },
  'снимок записан прямо среди команд листа': async (_doc, page, r) => {
    const data = [...bits(r)].map((v) => v.toString(16).padStart(2, '0')).join('');
    const { context } = page.doc;
    page.node.addContentStream(context.register(context.flateStream(`q ${W} 0 0 ${H} 0 0 cm BI /W ${r.width} /H ${r.height} /BPC 1 /CS /G /F /AHx ID ${data}> EI Q`)));
  },
};
