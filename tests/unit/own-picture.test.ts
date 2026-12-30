import { concatTransformationMatrix, degrees, drawObject, PDFArray, PDFDict, PDFHexString, PDFName, PDFRawStream, popGraphicsState, pushGraphicsState, type PDFDocument, type PDFPage, type PDFRef } from '@cantoo/pdf-lib';
import { zlibSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { env, type PdfFile, type Raster } from '@/core/env';
import { loadPdf } from '@/core/doc';
import { pageWords } from '@/core/layout';
import { withPdfium } from '@/core/pdfium';
import { retype } from '@/core/scan/retype';
import { installNodeEnv } from './node-env';
import { apart, H, shoot, snap, swap, text, W, type Line, type Shot } from './snapped';

beforeAll(installNodeEnv);

const N = PDFName.of;
type Dict = Record<string, unknown>;
type Put = NonNullable<Shot['put']>;

const sheetOf = (name: string): Line[] => [
  ['Договор поставки', 150, 60, 15, 'Serif-Bold'],
  ['Общество в лице директора Петровой Анны Сергеевны,', 50, 100],
  [`действующей на основании Устава, и ${name} Михаил`, 50, 114],
  ['заключили настоящий договор о следующем.', 50, 128],
];
/** От нового слова до конца строки */
const line = { x: 229, y: 101, w: 140, h: 19 };

const image = (doc: PDFDocument, r: Raster, data: Uint8Array, dict: Dict): PDFRef =>
  doc.context.register(PDFRawStream.of(doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: r.width, Height: r.height, BitsPerComponent: 8, ...dict } as never) as unknown as PDFDict, data));
const flate = (doc: PDFDocument, r: Raster, data: Uint8Array, dict: Dict): PDFRef => image(doc, r, zlibSync(data), { Filter: 'FlateDecode', ...dict });
const light = (r: Raster, i: number) => r.data[i * 4] * 0.299 + r.data[i * 4 + 1] * 0.587 + r.data[i * 4 + 2] * 0.114;
/** По биту на точку: 1 — бумага */
const bits = (r: Raster, level = 120): Uint8Array => {
  const row = Math.ceil(r.width / 8);
  const out = new Uint8Array(row * r.height);
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) if (light(r, y * r.width + x) > level) out[y * row + (x >> 3)] |= 128 >> (x & 7);
  return out;
};
/** Тот же снимок на чистой белой бумаге */
const whitened = (r: Raster): Raster => ({ ...r, data: r.data.map((v) => (v > 140 ? 255 : v)) });
const rgb = (r: Raster): Uint8Array => Uint8Array.from(r.data).filter((_, i) => i % 4 < 3);
const tight = async (doc: PDFDocument, r: Raster, dict: Dict, o: object = {}): Promise<PDFRef> => {
  await env().encodeJpeg(r, 80);
  const m = await import('@jsquash/jpeg/encode');
  return image(doc, r, new Uint8Array(await m.default(r as ImageData, { quality: 85, ...o })), { Filter: 'DCTDecode', ColorSpace: 'DeviceRGB', ...dict });
};

/** Каким снимок бывает в файле */
const KINDS: Record<string, (doc: PDFDocument, r: Raster) => PDFRef | Promise<PDFRef>> = {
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
const at = (page: PDFPage, ref: PDFRef, m: [number, number, number, number, number, number]) => {
  const name = page.node.newXObject('Скан', ref);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m), drawObject(name), popGraphicsState());
};
const put = (kind: string): Put => async (doc, page, r) => at(page, await KINDS[kind](doc, r), [W, 0, 0, H, 0, 0]);

const images = (bytes: Uint8Array, page = 0) => withPdfium({ name: 'x', bytes }, (d) => d.images(page));
/** Снимок точками, как он записан в файле */
const dots = (bytes: Uint8Array, page = 0) => withPdfium({ name: 'x', bytes }, (d) => d.extractImage(page, 0, true)!.raster!);
/** Сколько точек изменилось и где они, в пунктах */
const changed = (a: Raster, b: Raster) => {
  let [n, x0, y0, x1, y1] = [0, Infinity, Infinity, 0, 0];
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
    const i = (y * a.width + x) * 4;
    if (a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] && a.data[i + 2] === b.data[i + 2]) continue;
    [n, x0, y0, x1, y1] = [n + 1, Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  return { n, x0: (x0 / a.width) * W, y0: (y0 / a.height) * H, x1: (x1 / a.width) * W, y1: (y1 / a.height) * H };
};

/** Изменилась только строка с новым словом */
const only = (was: Raster, now: Raster) => {
  const { n, x0, y0, x1, y1 } = changed(was, now);
  expect(n).toBeGreaterThan(500);
  expect(x0).toBeGreaterThan(line.x - 9);
  expect(x1).toBeLessThan(line.x + line.w + 9);
  expect(y0).toBeGreaterThan(line.y - 6);
  expect(y1).toBeLessThan(line.y + line.h + 6);
};
/** Лист похож на тот, где новое слово напечатали сразу */
const like = async (file: PdfFile, out: Uint8Array, way: Put) => {
  const [before, after, truth] = await Promise.all([file.bytes, out, (await snap(sheetOf('Орловский'), { put: way })).bytes].map((b) => shoot(b)));
  expect(apart(after, truth, line) / apart(before, truth, line)).toBeLessThan(0.42);
};
/** Повернуть точки по часовой стрелке и, если надо, отразить слева направо */
const turned = (r: Raster, angle: number, mirror: boolean): Raster => {
  const side = angle % 180 > 0;
  const [w, h] = side ? [r.height, r.width] : [r.width, r.height];
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
    let [u, v] = angle === 90 ? [r.height - 1 - y, x] : angle === 180 ? [r.width - 1 - x, r.height - 1 - y] : angle === 270 ? [y, r.width - 1 - x] : [x, y];
    if (mirror) u = w - 1 - u;
    data.set(r.data.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4), (v * w + u) * 4);
  }
  return { width: w, height: h, data };
};
/** Снимок записан повёрнутым и отражённым, а матрица ставит его на листе прямо */
const lying = (kind: string, turn: number, mirror: boolean): Put => async (doc, page, r) => {
  const ref = await KINDS[kind](doc, turned(r, turn, mirror));
  // Куда на листе попадают левый нижний, правый нижний и левый верхний углы записанного снимка
  const spot = (u: number, v: number): [number, number] => {
    if (mirror) u = 1 - u;
    const [x, y] = turn === 90 ? [1 - v, u] : turn === 180 ? [1 - u, 1 - v] : turn === 270 ? [v, 1 - u] : [u, v];
    return [x * W, y * H];
  };
  const [o, a, b] = [spot(0, 0), spot(1, 0), spot(0, 1)];
  at(page, ref, [a[0] - o[0], a[1] - o[1], b[0] - o[0], b[1] - o[1], o[0], o[1]]);
};
const pictures = (doc: PDFDocument): PDFRawStream[] => doc.context.enumerateIndirectObjects().flatMap(([, x]) => (x instanceof PDFRawStream && x.dict.lookup(N('Subtype')) === N('Image') ? [x] : []));

describe('новое слово пишется в сам снимок', () => {
  it.each(Object.keys(KINDS))('%s: на листе по-прежнему одна картинка, меняется только строка', async (kind) => {
    const file = await snap(sheetOf('Кравцов'), { put: put(kind) });
    const out = await swap(file, 'Кравцов', 'Орловский');
    const [was, now] = [await images(file.bytes), await images(out)];
    expect(now).toHaveLength(1);
    expect({ ...now[0], filter: '' }).toEqual({ ...was[0], filter: '' });
    only(await dots(file.bytes), await dots(out));
    expect(out.length).toBeLessThan(file.bytes.length * 1.1 + 4000);
    await like(file, out, put(kind));
    expect((await text(out)).map((w) => w.text)).toContain('Орловский');
  });

  it.each([0, 90, 180, 270].flatMap((turn) => [false, true].map((mirror): [string, number, boolean] => [`${turn}°${mirror ? ' и отражён' : ''}`, turn, mirror])))('снимок лежит на листе повёрнутым на %s', async (_, turn, mirror) => {
    for (const kind of ['постепенный JPEG с редким цветом', 'чёрно-белый']) {
      const way = lying(kind, turn, mirror);
      const file = await snap(sheetOf('Кравцов'), { put: way });
      const out = await swap(file, 'Кравцов', 'Орловский');
      expect(await images(out)).toHaveLength(1);
      only(await shoot(file.bytes), await shoot(out));
      await like(file, out, way);
    }
  });

  it('лист повёрнут пометкой, а снимок под неё подогнан', async () => {
    for (const turn of [90, 180, 270]) {
      const way: Put = async (doc, page, r) => {
        const side = turn % 180 > 0;
        page.setSize(...(side ? [H, W] : [W, H]) as [number, number]);
        page.setRotation(degrees(turn));
        const r2 = turned(r, 360 - turn, false);
        at(page, await KINDS['постепенный JPEG с редким цветом'](doc, r2), side ? [H, 0, 0, W, 0, 0] : [W, 0, 0, H, 0, 0]);
      };
      const file = await snap(sheetOf('Кравцов'), { put: way });
      const out = await swap(file, 'Кравцов', 'Орловский');
      expect(await images(out)).toHaveLength(1);
      only(await shoot(file.bytes), await shoot(out));
      await like(file, out, way);
    }
  });

  it('снимок внутри формы меняется вместе с ней, а соседний лист с тем же снимком остаётся прежним', async () => {
    const inside: Put = async (doc, page, r) => {
      const ref = await KINDS['серый JPEG'](doc, r);
      const form = (extra: Dict) => doc.context.register(PDFRawStream.of(
        doc.context.obj({ Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Resources: { XObject: { Im: ref } }, ...extra } as never) as unknown as PDFDict,
        new TextEncoder().encode('q 1 0 0 1 0 0 cm /Im Do Q')));
      const own = form({});
      at(page, own, [W, 0, 0, H, 0, 0]);
      at(doc.addPage([W, H]), own, [W, 0, 0, H, 0, 0]);
      at(doc.addPage([W, H]), ref, [W, 0, 0, H, 0, 0]);
    };
    const file = await snap(sheetOf('Кравцов'), { put: inside });
    const out = await swap(file, 'Кравцов', 'Орловский');
    expect(await images(out)).toHaveLength(1);
    only(await dots(file.bytes), await dots(out));
    await like(file, out, put('серый JPEG'));
    for (const i of [1, 2]) expect((await shoot(out, 2, i)).data).toEqual((await shoot(file.bytes, 2, i)).data);
    expect(pictures(await loadPdf({ name: 'x', bytes: out }))).toHaveLength(2);
  });

  it('старых букв в файле больше нет, а профиль цвета, подсказки и пометки снимка остаются', async () => {
    const own: Put = async (doc, page, r) => {
      const profile = doc.context.register(PDFRawStream.of(doc.context.obj({ N: 3, Alternate: 'DeviceRGB' } as never) as unknown as PDFDict, new Uint8Array(200)));
      at(page, await tight(doc, r, { ColorSpace: ['ICCBased', profile], Interpolate: true, Intent: 'Perceptual' }), [W, 0, 0, H, 0, 0]);
    };
    const file = await snap(sheetOf('Кравцов'), { put: own });
    const out = await swap(file, 'Кравцов', 'Орловский');
    const [a, b] = await Promise.all([file.bytes, out].map(async (bytes) => pictures(await loadPdf({ name: 'x', bytes }))));
    expect(b).toHaveLength(1);
    expect(Buffer.compare(Buffer.from(a[0].contents), Buffer.from(b[0].contents))).not.toBe(0);
    const keys = (x: PDFRawStream) => x.dict.keys().map(String).filter((k) => k !== '/Length').sort();
    expect(keys(b[0])).toEqual(keys(a[0]));
    expect(String(b[0].dict.lookup(N('ColorSpace'), PDFArray).get(0))).toBe('/ICCBased');
  });

  it.each([[419.53, 299.89], [420.4, 300.6], [419.999, 300.001]])('лист дробного размера: %s × %s пункта', async (w, h) => {
    const way: Put = async (doc, page, r) => {
      page.setSize(w, h);
      at(page, await KINDS['цветной JPEG'](doc, r), [w, 0, 0, h, 0, 0]);
    };
    const file = await snap(sheetOf('Кравцов'), { put: way });
    // Кусок листа — это сами точки снимка, в любом его углу
    await withPdfium(file, (d) => {
      const own = d.extractImage(0, 0, true)!.raster!;
      for (const [x, y] of [[0, 0], [w - 60, 0], [0, h - 60], [w - 60, h - 60], [170, 120]]) {
        const { r, grid } = d.shot(0, { x, y, w: 60, h: 60 }, [{ x, y, w: 60, h: 60 }], 99);
        const [u, v] = [Math.round(grid.ox), Math.round(grid.oy)];
        const same = { width: r.width, height: r.height, data: new Uint8ClampedArray(r.data.length) };
        for (let j = 0; j < r.height; j++) same.data.set(own.data.subarray(((v + j) * own.width + u) * 4, ((v + j) * own.width + u + r.width) * 4), j * r.width * 4);
        expect(apart(r, same, { x: 0, y: 0, w: r.width, h: r.height }, 1)).toBeLessThan(0.5);
      }
    });
    const out = await swap(file, 'Кравцов', 'Орловский');
    expect(await images(out)).toHaveLength(1);
    only(await dots(file.bytes), await dots(out));
    await like(file, out, way);
  });

  it('несколько правок подряд остаются в одном снимке', async () => {
    const file = await snap(sheetOf('Кравцов'), { put: put('постепенный JPEG с редким цветом') });
    const once = await swap(file, 'Кравцов', 'Орловский');
    const twice = await swap({ name: 'x', bytes: once }, 'договор', 'контракт');
    expect(await images(twice)).toHaveLength(1);
    expect((await text(twice)).map((w) => w.text)).toEqual(expect.arrayContaining(['Орловский', 'контракт']));
    const [first, second] = [await shoot(once), await shoot(twice)];
    expect(apart(first, second, { x: 40, y: 45, w: 340, h: 66 })).toBe(0);
    expect(apart(first, second, { x: 40, y: 118, w: 340, h: 16 })).toBeGreaterThan(3);
  });

  it.each(['постепенный JPEG с редким цветом', 'серый без потерь', 'чёрно-белый'])('слова, стоящие столбиком, меняются вместе и остаются в одном снимке: %s', async (kind) => {
    const list: Line[] = [50, 80, 110, 140, 170, 200, 230].map((y, i) => [`${i + 1}. Стул офисный`, 60, y]);
    const file = await snap(list, { put: put(kind) });
    const out = await swap(file, 'офисный', 'складной');
    expect(await images(out)).toHaveLength(1);
    expect((await text(out)).filter((w) => w.text === 'складной')).toHaveLength(7);
  });

  it('при любом увеличении лист вокруг правки прежний', async () => {
    const file = await snap(sheetOf('Кравцов'), { put: put('цветной JPEG') });
    const out = await swap(file, 'Кравцов', 'Орловский');
    for (const zoom of [1, 1.37, 2.2, 3.01, 4.4]) {
      const [was, now] = [await shoot(file.bytes, zoom), await shoot(out, zoom)];
      expect(apart(was, now, { x: 0, y: 0, w: W, h: 98 }, zoom)).toBe(0);
      expect(apart(was, now, { x: 0, y: 123, w: W, h: H - 123 }, zoom)).toBe(0);
      expect(apart(was, now, { x: 0, y: 98, w: 222, h: 25 }, zoom)).toBe(0);
    }
  });
});

describe('необычный снимок закрывает кусок листа', () => {
  const ODD: Record<string, Put> = {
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
  it.each(Object.keys(ODD))('%s', async (kind) => {
    const file = await snap(sheetOf('Кравцов'), { put: ODD[kind] });
    const out = await swap(file, 'Кравцов', 'Орловский');
    const [was, now] = [await images(file.bytes), await images(out)];
    expect(now.length).toBeGreaterThan(was.length);
    only(await shoot(file.bytes), await shoot(out));
    await like(file, out, ODD[kind]);
    expect((await text(out)).map((w) => w.text)).toContain('Орловский');
  });
});

describe('на экране то же, что будет в файле', () => {
  it.each(['постепенный JPEG с редким цветом', 'чёрно-белый', 'серый без потерь'])('%s', async (kind) => {
    const file = await snap(sheetOf('Кравцов'), { put: put(kind) });
    const out = await swap(file, 'Кравцов', 'Орловский');
    await withPdfium(file, async (d) => {
      const all = pageWords(d.glyphs(0));
      const word = all.find((w) => w.text === 'Кравцов')!;
      const scan = await (await retype(d, 0, [word]))(new Map([[word, 'Орловский']]));
      const plain = d.render(0, 1.7);
      for (const zoom of [1.7, 3]) expect((await d.view(0, zoom, { erase: { scan } })).data).toEqual((await shoot(out, zoom)).data);
      // Правка живёт только в показе: сам документ прежний
      expect(d.render(0, 1.7).data).toEqual(plain.data);
      expect(d.images(0)).toHaveLength(1);
    });
  });
});
