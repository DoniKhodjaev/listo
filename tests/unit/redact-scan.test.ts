import { decodePDFRawStream, degrees, PDFName, PDFRawStream, type PDFDict, type PDFDocument, type PDFFont, type PDFNumber, type PDFPage } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { silentCtx as ctx, type PdfFile, type Raster } from '@/core/env';
import { FontBook, loadPdf, newPdf, pagesToForms, placeForm, savePdf } from '@/core/doc';
import { bake } from '@/core/ops/bake';
import { findReplace, redact } from '@/core/ops/decorate';
import { compress } from '@/core/ops/optimize';
import { crop } from '@/core/ops/organize';
import { withPdfium, type Box } from '@/core/pdfium';
import { toGray } from '@/core/pixels';
import { installNodeEnv } from './node-env';
import { at, bits, flate, KINDS, ODD, pictures, type Dict, type Put } from './shots';
import { apart, DPI, H, shoot, snap, text, W, type Line } from './snapped';

beforeAll(installNodeEnv);

const N = PDFName.of;
const LINES: Line[] = [
  ['Договор поставки', 150, 60, 15, 'Serif-Bold'],
  ['Общество в лице директора Петровой Анны Сергеевны,', 50, 100],
  ['действующей на основании Устава, и Кравцов Михаил', 50, 114],
  ['заключили настоящий договор о следующем.', 50, 128],
  ['Стороны обязуются соблюдать условия настоящего', 50, 200],
];
/** Части листа, до которых закраска не достаёт */
const FAR: Box[] = [{ x: 0, y: 0, w: W, h: 98 }, { x: 0, y: 122, w: W, h: H - 122 }];

/** Лист, который Listo сам сжал слоями: размытая бумага, грубый цвет букв и подробная маска букв */
const squeezed = async (file: PdfFile): Promise<PdfFile> => (await compress(file, { level: 'custom', dpi: 150, quality: 0.75, scans: true }, ctx))[0];
/** Бумага и цвет букв записаны грубо, а сами буквы вырезаны маской без полутонов */
const cut = (o: Dict = {}, turn = (b: Uint8Array) => b): Put => async (doc, page, r) => {
  const flat = (n: number, v: number, extra: Dict = {}) => {
    const [width, height] = [Math.round(r.width / n), Math.round(r.height / n)];
    return flate(doc, { width, height } as Raster, new Uint8Array(width * height).fill(v), { ColorSpace: 'DeviceGray', ...extra });
  };
  at(page, flat(2, 244), [W, 0, 0, H, 0, 0]);
  at(page, flat(4, 40, { Mask: flate(doc, r, turn(bits(r)), { ImageMask: true, BitsPerComponent: 1, ...o }) }), [W, 0, 0, H, 0, 0]);
};
const { 'тот же снимок стоит на листе дважды': _twice, 'снимок записан прямо среди команд листа': _inline, ...PLACED } = ODD;
const SCANS: Record<string, () => Promise<PdfFile>> = {
  'обычный JPEG': () => snap(LINES),
  ...Object.fromEntries(Object.entries({
    'чёрно-белый': (async (doc, page, r) => at(page, await KINDS['чёрно-белый'](doc, r), [W, 0, 0, H, 0, 0])) satisfies Put,
    ...PLACED,
    'буквы вырезаны маской': cut(),
    'буквы вырезаны маской, а чёрное в ней записано наоборот': cut({ Decode: [1, 0] }, (b) => b.map((v) => ~v)),
    'у снимка две маски сразу': (async (doc, page, r) => {
      const [width, height] = [r.width, r.height].map((v) => Math.round(v / 4));
      const soft = flate(doc, r, toGray(r).map((v) => (v < 120 ? 255 : 0)), { ColorSpace: 'DeviceGray' });
      at(page, flate(doc, { width, height } as Raster, new Uint8Array(width * height).fill(40), { ColorSpace: 'DeviceGray', SMask: soft, Mask: flate(doc, r, bits(r), { ImageMask: true, BitsPerComponent: 1 }) }), [W, 0, 0, H, 0, 0]);
    }) satisfies Put,
    'белый цвет объявлен прозрачным': (async (doc, page, r) => at(page, flate(doc, r, bits(r), { ColorSpace: 'DeviceGray', BitsPerComponent: 1, Mask: [1, 1] }), [W, 0, 0, H, 0, 0])) satisfies Put,
  }).map(([name, put]) => [name, () => snap(LINES, { put })])),
  'сжат в Listo слоями': async () => squeezed(await snap(LINES)),
  'сжат в Listo слоями и вложен в рисунок': async () => wrapped(await squeezed(await snap(LINES))),
};

/** Весь лист лежит внутри одного рисунка: так бывает после «Несколько страниц на листе» и в чужих программах */
const wrapped = async ({ bytes }: PdfFile): Promise<PdfFile> => {
  const doc = await newPdf();
  const [form] = await pagesToForms(doc, (await loadPdf({ name: 'x', bytes })).getPages());
  placeForm(doc.addPage([W, H]), form, { x: 0, y: 0, w: W, h: H });
  return { name: 'x.pdf', bytes: await savePdf(doc) };
};

const boxOf = async (bytes: Uint8Array, word: string): Promise<Box> => {
  const w = (await text(bytes)).find((x) => x.text === word)!;
  return { x: w.x, y: w.y + w.h * 0.1, w: w.w, h: w.h * 0.75 };
};
/** Самая тёмная и самая светлая точка внутри рамки. Края не смотрим: грубая картинка на экране размывается. */
const range = (r: Raster, { x, y, w, h }: Box, edge = 0.6): [number, number] => {
  const k = DPI / 72;
  let [lo, hi] = [255, 0];
  for (let v = Math.ceil((y + edge) * k); v < (y + h - edge) * k; v++) for (let u = Math.ceil((x + edge) * k); u < (x + w - edge) * k; u++) for (let c = 0; c < 3; c++) {
    const p = r.data[(v * r.width + u) * 4 + c];
    [lo, hi] = [Math.min(lo, p), Math.max(hi, p)];
  }
  return [lo, hi];
};
/** Все картинки и маски файла по отдельности: то, что достанет из него любая программа. rough — это только цвет, без самих букв. */
const stored = async (bytes: Uint8Array): Promise<{ r: Raster; rough: boolean }[]> => {
  const doc = await loadPdf({ name: 'x', bytes });
  const n = doc.getPageCount();
  const all = pictures(doc);
  for (const s of all) {
    const dict = s.dict.clone(doc.context) as PDFDict;
    for (const k of ['Mask', 'SMask', 'ImageMask']) dict.delete(N(k));
    if (!dict.has(N('ColorSpace'))) dict.set(N('ColorSpace'), N('DeviceGray'));
    at(doc.addPage([W, H]), doc.context.register(PDFRawStream.of(dict, s.contents)), [W, 0, 0, H, 0, 0]);
  }
  return withPdfium({ name: 'x', bytes: await savePdf(doc) }, (d) => all.map((s, i) => ({ r: d.render(n + i, DPI / 72), rough: s.dict.has(N('Mask')) && (s.dict.lookup(N('Width')) as PDFNumber).asNumber() * 2 < (W * DPI) / 72 })));
};
/** Под рамкой ни в одной картинке файла ничего не видно. В грубом слое цвета там остаются цвета соседних точек. */
const clean = async (bytes: Uint8Array, box: Box, whole = false) => {
  const all = await stored(bytes);
  expect(all.length).toBeGreaterThan(0);
  for (const { r, rough } of all) {
    if (rough && whole) continue;
    const [lo, hi] = range(r, box, 3.2);
    if (!rough) expect(hi - lo).toBeLessThan(4);
    else {
      const [low, high] = range(r, { x: box.x - 9, y: box.y - 9, w: box.w + 18, h: 6 }).map((v, i) => v + [-1, 1][i] * 25);
      expect(lo).toBeGreaterThan(low);
      expect(hi).toBeLessThan(high);
    }
  }
};
const paint = (file: PdfFile, box: Box, black: boolean, page = 0) => bake(file, { objects: [{ id: 'r', page, kind: 'redact', black, ...box } as never], assets: {}, erase: {} }, ctx);

describe('закраска слова на скане', () => {
  describe.each(Object.keys(SCANS))('%s', (kind) => {
    it.each([['чёрным', true], ['белым', false]] as const)('в редакторе %s: слово исчезает, а лист вокруг прежний', async (_, black) => {
      const file = await SCANS[kind]();
      const box = await boxOf(file.bytes, 'Кравцов');
      const out = await paint(file, box, black);
      const [was, now] = [await shoot(file.bytes), await shoot(out)];
      for (const part of FAR) expect(apart(was, now, part)).toBeLessThan(0.02);
      // Соседние слова той же строки не темнеют и не бледнеют
      for (const x of [box.x - 41.5, box.x + box.w + 1.5]) expect(apart(was, now, { x, y: box.y - 1, w: 40, h: box.h + 2 })).toBeLessThan(1);
      const [lo, hi] = range(now, box);
      if (black) expect(hi).toBe(0);
      else expect(lo).toBeGreaterThan(243);
      await clean(out, box);
      const words = (await text(out)).map((w) => w.text);
      expect(words).not.toContain('Кравцов');
      expect(words).toEqual(expect.arrayContaining(['директора', 'Устава,', 'Михаил', 'обязуются']));
    });

    it('инструментом «Закрасить» по словам, со страницей в виде картинки и без неё', async () => {
      const file = await SCANS[kind]();
      const box = await boxOf(file.bytes, 'Кравцов');
      const was = await shoot(file.bytes);
      for (const paranoid of [false, true]) {
        const [out] = await redact(file, { words: 'Кравцов', black: true, paranoid }, ctx);
        const now = await shoot(out.bytes);
        for (const part of FAR) expect(apart(was, now, part)).toBeLessThan(paranoid ? 5 : 0.02);
        expect(range(now, box)[1]).toBeLessThan(paranoid ? 12 : 1);
        await clean(out.bytes, box);
      }
    });

    it('обрезка со стиранием лишнего: внутри рамки лист прежний, а снаружи ничего не осталось', async () => {
      const file = await SCANS[kind]();
      const inside = { x: W * 0.1, y: H * 0.28, w: W * 0.8, h: H * 0.2 };
      const [out] = await crop(file, { mode: 'area', area: { x: 0.1, y: 0.28, w: 0.8, h: 0.2 }, erase: true });
      const [was, now] = [await shoot(file.bytes), await shoot(out.bytes)];
      expect([now.width, now.height]).toEqual([inside.w, inside.h].map((v) => Math.round((v * DPI) / 72)));
      let sum = 0;
      const [dx, dy] = [inside.x, inside.y].map((v) => Math.round((v * DPI) / 72));
      for (let y = 3; y < now.height - 3; y++) for (let x = 3; x < now.width - 3; x++) sum += Math.abs(now.data[(y * now.width + x) * 4] - was.data[((y + dy) * was.width + x + dx) * 4]);
      expect(sum / now.width / now.height).toBeLessThan(1.5);
      await clean(out.bytes, { x: 0, y: 0, w: W, h: inside.y }, true);
      await clean(out.bytes, { x: 0, y: inside.y + inside.h, w: W, h: H - inside.y - inside.h }, true);
    });
  });

  /** Настройки, в которых снимок служит маской */
  const masked = (doc: PDFDocument, r: Raster) => {
    const mask = flate(doc, r, toGray(r).map((v) => 255 - v), { ColorSpace: 'DeviceGray' });
    const form = doc.context.stream(`q ${W} 0 0 ${H} 0 0 cm /Im Do Q`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, W, H], Group: { S: 'Transparency', CS: 'DeviceGray' }, Resources: { XObject: { Im: mask } } } as never);
    return { SMask: { S: 'Luminosity', G: doc.context.register(form) } };
  };
  /** До такого снимка движок не достаёт, и лист становится картинкой */
  const DEEP: Record<string, Put> = {
    'снимком залита фигура': async (doc, page, r) => {
      const cell = doc.context.stream(`q ${W} 0 0 ${H} 0 0 cm /Im Do Q`, { Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, W, H], XStep: W, YStep: H, Resources: { XObject: { Im: await KINDS['серый JPEG'](doc, r) } } } as never);
      page.node.set(N('Resources'), doc.context.obj({ Pattern: { P1: doc.context.register(cell) } } as never));
      page.node.addContentStream(doc.context.register(doc.context.stream(`/Pattern cs /P1 scn 0 0 ${W} ${H} re f`)));
    },
    'снимком залита фигура, а цвет задан отдельно': async (doc, page, r) => {
      const cell = doc.context.stream(`q ${W} 0 0 ${H} 0 0 cm /Im Do Q`, { Type: 'Pattern', PatternType: 1, PaintType: 2, TilingType: 1, BBox: [0, 0, W, H], XStep: W, YStep: H, Resources: { XObject: { Im: flate(doc, r, bits(r), { ImageMask: true, BitsPerComponent: 1 }) } } } as never);
      page.node.set(N('Resources'), doc.context.obj({ ColorSpace: { Tint: ['Pattern', 'DeviceGray'] }, Pattern: { P1: doc.context.register(cell) } } as never));
      page.node.addContentStream(doc.context.register(doc.context.stream(`/Tint cs 0 /P1 scn 0 0 ${W} ${H} re f`)));
    },
    'снимок служит маской чёрной фигуре': async (doc, page, r) => {
      page.node.set(N('Resources'), doc.context.obj({ ExtGState: { G1: masked(doc, r) } } as never));
      page.node.addContentStream(doc.context.register(doc.context.stream(`/G1 gs 0 g 0 0 ${W} ${H} re f`)));
    },
    'так же нарисован штамп': async (doc, page, r) => {
      const face = doc.context.stream(`/G1 gs 0 g 0 0 ${W} ${H} re f`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, W, H], Resources: { ExtGState: { G1: masked(doc, r) } } } as never);
      page.node.set(N('Annots'), doc.context.obj([doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Stamp', F: 4, Rect: [0, 0, W, H], AP: { N: doc.context.register(face) } } as never))] as never));
    },
  };
  it.each(Object.keys(DEEP))('%s: слова не остаётся и там', async (kind) => {
    const box = await boxOf((await snap(LINES)).bytes, 'Кравцов');
    const file = await snap(LINES, { put: DEEP[kind] });
    expect(range((await stored(file.bytes))[0].r, box, 3.2)[1] - range((await stored(file.bytes))[0].r, box, 3.2)[0]).toBeGreaterThan(60);
    const [out] = await redact(file, { areas: [{ page: 0, x: box.x / W, y: box.y / H, w: box.w / W, h: box.h / H }], black: true }, ctx);
    const [was, now] = [await shoot(file.bytes), await shoot(out.bytes)];
    for (const part of FAR) expect(apart(was, now, part)).toBeLessThan(5);
    expect(range(now, box)[1]).toBeLessThan(12);
    for (const { r } of await stored(out.bytes)) expect(range(r, box, 3.2)[1]).toBeLessThan(12);
    // О том, что лист стал картинкой, программа говорит
    expect(out.note).toContain('1');
    expect(out.note).toContain('картинкой');
  });

  it.each([
    ['узором', { Pattern: 'cell' }, '/Pattern cs /P1 scn'],
    ['сквозь маску', { ExtGState: 'mask' }, '/G1 gs 0.2 g'],
  ])('лист, где картинкой залит только уголок (%s), картинкой не становится', async (_, kind, take) => {
    const doc = await newPdf();
    const page = doc.addPage([W, H]);
    const im = flate(doc, { width: 160, height: 100 } as Raster, new Uint8Array(16000).map((_, i) => (i * 7) % 251), { ColorSpace: 'DeviceGray' });
    const box = { BBox: [0, 0, W, H], Resources: { XObject: { Im: im } } };
    const paintIt = 'q 80 0 0 50 330 240 cm /Im Do Q';
    const cell = () => doc.context.register(doc.context.stream(paintIt, { Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, XStep: W, YStep: H, ...box } as never));
    const mask = () => ({ SMask: { S: 'Luminosity', G: doc.context.register(doc.context.stream(paintIt, { Type: 'XObject', Subtype: 'Form', Group: { S: 'Transparency', CS: 'DeviceGray' }, ...box } as never)) } });
    const font = { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' };
    page.node.set(N('Resources'), doc.context.obj({ Font: { F1: font }, ...('Pattern' in kind ? { Pattern: { P1: cell() } } : { ExtGState: { G1: mask() } }) } as never));
    // Белый лист под текстом и серая полоса через строку: обычные заливки, под рамку они попадают лишь частью
    page.node.set(N('Contents'), doc.context.register(doc.context.stream(`1 g 0 0 ${W} ${H} re f 0.9 g 20 150 380 60 re f q ${take} 330 240 80 50 re f Q 0 g BT /F1 14 Tf 100 180 Td (SECRET and public) Tj ET`)));
    const file = { name: 'x.pdf', bytes: await savePdf(doc) };
    const [out] = await redact(file, { words: 'SECRET', black: true }, ctx);
    expect(out.note).not.toContain('картинкой');
    expect((await text(out.bytes)).map((w) => w.text)).toEqual(['and', 'public']);
    const corner = { x: 330, y: H - 290, w: 80, h: 50 };
    expect(apart(await shoot(file.bytes), await shoot(out.bytes), corner)).toBe(0);
  });

  it('обрезка не оставляет снимок в миниатюре листа и в черновике другой программы', async () => {
    const file = await snap(LINES, { put: async (doc, page, r) => {
      const ref = await KINDS['серый JPEG'](doc, r);
      at(page, ref, [W, 0, 0, H, 0, 0]);
      page.node.set(N('Thumb'), ref);
      page.node.set(N('PieceInfo'), doc.context.obj({ Other: { Private: { Page: flate(doc, r, toGray(r), { ColorSpace: 'DeviceGray' }) } } } as never));
    } });
    const [out] = await crop(file, { mode: 'area', area: { x: 0, y: 0.5, w: 1, h: 0.5 }, erase: true });
    await clean(out.bytes, { x: 0, y: 0, w: W, h: H * 0.5 }, true);
    expect(pictures(await loadPdf({ name: 'x', bytes: out.bytes }))).toHaveLength(1);
  });

  it('сжатый слоями файл остаётся меньше исходного скана', async () => {
    const [scan, file] = [await snap(LINES), await SCANS['сжат в Listo слоями']()];
    const out = await paint(file, await boxOf(file.bytes, 'Кравцов'), true);
    expect(file.bytes.length).toBeLessThan(scan.bytes.length / 5);
    expect(out.length).toBeLessThan(scan.bytes.length / 1.8);
  });

  it('снимок лежит на листе повёрнутым', async () => {
    const put: Put = async (doc, page, r) => {
      // Лист с пометкой «повернуть на 90°»: сам снимок подогнан под неё
      page.setSize(H, W);
      page.setRotation(degrees(90));
      const ink = flate(doc, { width: Math.round(r.width / 4), height: Math.round(r.height / 4) } as Raster, new Uint8Array(Math.round(r.width / 4) * Math.round(r.height / 4)).fill(40), {
        ColorSpace: 'DeviceGray', Mask: flate(doc, r, bits(r), { ImageMask: true, BitsPerComponent: 1 }),
      });
      at(page, ink, [0, W, -H, 0, H, 0]);
    };
    const file = await snap(LINES, { put });
    const [a, b] = [await shoot(file.bytes), await shoot((await redact(file, { areas: [{ page: 0, x: 0.55, y: 0.34, w: 0.12, h: 0.04 }], black: true }, ctx))[0].bytes)];
    expect([a.width, a.height]).toEqual([Math.round((W * DPI) / 72), Math.round((H * DPI) / 72)]);
    expect(range(b, { x: W * 0.55, y: H * 0.34, w: W * 0.12, h: H * 0.04 })).toEqual([0, 0]);
    for (const part of FAR) expect(apart(a, b, part)).toBeLessThan(0.02);
  });
});

describe('один снимок на нескольких листах', () => {
  /** Какой снимок и во сколько рисунков он вложен */
  const ways = ['обычный', 'из слоёв', 'с маской полутонов'].flatMap((kind) => [0, 1, 2].map((deep) => [kind, deep] as const));
  const AREA = { x: 0, y: 0, w: W, h: H };
  /** Три листа, на каждом один и тот же снимок. box — какую часть листа он занимает, draw — что ещё на нём есть. */
  const book = (kind: string, deep: number, box: Box = AREA, draw?: (page: PDFPage, font: PDFFont) => void) => snap(LINES, { put: async (doc, page, r) => {
    const small = { width: Math.round(r.width / 4), height: Math.round(r.height / 4) } as Raster;
    // Прозрачная полоска слева: маска непростая
    const soft = new Uint8Array(r.width * r.height).map((_, i) => (i % r.width < 9 ? 0 : 255));
    let ref = kind === 'из слоёв'
      ? flate(doc, small, new Uint8Array(small.width * small.height).fill(40), { ColorSpace: 'DeviceGray', Mask: flate(doc, r, bits(r), { ImageMask: true, BitsPerComponent: 1 }) })
      : flate(doc, r, toGray(r), { ColorSpace: 'DeviceGray', ...(kind === 'обычный' ? {} : { SMask: flate(doc, r, soft, { ColorSpace: 'DeviceGray' }) }) });
    for (let i = 0; i < deep; i++) ref = doc.context.register(doc.context.stream('q /Im Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Resources: { XObject: { Im: ref } } } as never));
    const font = await new FontBook(doc).file('LiberationSans-Regular.ttf');
    for (const p of [page, doc.addPage([W, H]), doc.addPage([W, H])]) {
      at(p, ref, [box.w, 0, 0, box.h, box.x, H - box.y - box.h]);
      draw?.(p, font);
    }
  } });
  /** Сколько в файле картинок, у которых столько же точек, сколько у снимка или его маски */
  const count = async (bytes: Uint8Array): Promise<number> => (await loadPdf({ name: 'x', bytes })).context.enumerateIndirectObjects()
    .filter(([, x]) => x instanceof PDFRawStream && String(x.dict.lookup(N('Subtype'))) === '/Image' && (x.dict.lookup(N('Width')) as PDFNumber).asNumber() === Math.round((W * DPI) / 72)).length;
  const area = (page: number, b: Box) => ({ page, x: b.x / W, y: b.y / H, w: b.w / W, h: b.h / H });

  it.each(ways)('закраска на одном листе не видна на остальных: %s, в рисунках %i', async (kind, deep) => {
    const file = await book(kind, deep);
    const box = await boxOf(file.bytes, 'Кравцов');
    const out = await paint(file, box, true, 1);
    for (const i of [0, 2]) expect(apart(await shoot(file.bytes, DPI / 72, i), await shoot(out, DPI / 72, i), AREA)).toBe(0);
    expect(range(await shoot(out, DPI / 72, 1), box)).toEqual([0, 0]);
    for (const part of FAR) expect(apart(await shoot(file.bytes, DPI / 72, 1), await shoot(out, DPI / 72, 1), part)).toBeLessThan(0.02);
  });

  it.each(['Im', 'F0', 'F11'])('рисунки берут снимки из того же списка, в котором лежат сами, а лист показывает %s', async (shown) => {
    const file = await snap(LINES, { put: async (doc, page, r) => {
      const im = flate(doc, r, toGray(r), { ColorSpace: 'DeviceGray' });
      const res = doc.context.nextRef();
      const forms = Array.from({ length: 12 }, (_, i) => [`F${i}`, doc.context.register(doc.context.stream(i ? `q /F${i - 1} Do Q` : 'q /Im Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Resources: res } as never))]);
      doc.context.assign(res, doc.context.obj({ XObject: { Im: im, ...Object.fromEntries(forms) } } as never));
      for (const p of [page, doc.addPage([W, H]), doc.addPage([W, H])]) {
        p.node.set(N('Resources'), res);
        p.node.set(N('Contents'), doc.context.register(doc.context.stream(`q ${W} 0 0 ${H} 0 0 cm /${shown} Do Q`)));
      }
    } });
    const box = await boxOf(file.bytes, 'Кравцов');
    const out = await paint(file, box, true, 1);
    for (const i of [0, 2]) expect(apart(await shoot(file.bytes, DPI / 72, i), await shoot(out, DPI / 72, i), AREA)).toBe(0);
    expect(range(await shoot(out, DPI / 72, 1), box)).toEqual([0, 0]);
  }, 10_000);

  /** Штамп, поставленный пометкой. Рисунок у всех листов один. */
  const stamped = (where: Box[]) => snap(LINES, { put: async (doc, page, r) => {
    const im = flate(doc, r, toGray(r), { ColorSpace: 'DeviceGray' });
    const face = doc.context.register(doc.context.stream('q /Im Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Resources: { XObject: { Im: im } } } as never));
    for (const p of [page, doc.addPage([W, H]), doc.addPage([W, H])]) {
      p.node.set(N('Annots'), doc.context.obj(where.map((b) => doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Stamp', F: 4, Rect: [b.x, H - b.y - b.h, b.x + b.w, H - b.y], AP: { N: face } } as never))) as never));
    }
  } });
  it('общий штамп закрашивается только на одном листе', async () => {
    const file = await stamped([AREA]);
    const box = await boxOf((await snap(LINES)).bytes, 'Кравцов');
    const out = await paint(file, box, true, 1);
    for (const i of [0, 2]) expect(apart(await shoot(file.bytes, DPI / 72, i), await shoot(out, DPI / 72, i), AREA)).toBe(0);
    expect(range(await shoot(out, DPI / 72, 1), box)).toEqual([0, 0]);
  });
  it('общий штамп, закрытый на всех листах, хранится в файле один раз', async () => {
    const file = await stamped([AREA]);
    const box = await boxOf((await snap(LINES)).bytes, 'Кравцов');
    const [out] = await redact(file, { areas: [{ page: 0, x: box.x / W, y: box.y / H, w: box.w / W, h: box.h / H }], everywhere: true, black: true }, ctx);
    expect(pictures(await loadPdf({ name: 'x', bytes: out.bytes }))).toHaveLength(1);
    for (const i of [0, 1, 2]) expect(range(await shoot(out.bytes, DPI / 72, i), box)).toEqual([0, 0]);
  });
  it('второй такой же штамп на том же листе остаётся целым', async () => {
    const [top, low] = [{ x: 0, y: 0, w: W, h: H * 0.45 }, { x: 0, y: H * 0.5, w: W, h: H * 0.45 }];
    const file = await stamped([top, low]);
    const out = await paint(file, { x: 40, y: 30, w: 120, h: 20 }, true, 1);
    const [was, now] = [await shoot(file.bytes, DPI / 72, 1), await shoot(out, DPI / 72, 1)];
    expect(range(now, { x: 40, y: 30, w: 120, h: 20 })).toEqual([0, 0]);
    expect(apart(was, now, low)).toBe(0);
  });

  it.each(ways)('на каждом листе закрашено только своё: %s, в рисунках %i', async (kind, deep) => {
    const file = await book(kind, deep);
    const [one, two] = [await boxOf(file.bytes, 'Кравцов'), await boxOf(file.bytes, 'Петровой')];
    const [out] = await redact(file, { areas: [area(0, one), area(1, two)], black: true }, ctx);
    for (const [i, mine, other] of [[0, one, two], [1, two, one]] as const) {
      const [was, now] = [await shoot(file.bytes, DPI / 72, i), await shoot(out.bytes, DPI / 72, i)];
      expect(range(now, mine), `лист ${i + 1}`).toEqual([0, 0]);
      expect(apart(was, now, other), `лист ${i + 1}`).toBeLessThan(0.02);
    }
    expect(apart(await shoot(file.bytes, DPI / 72, 2), await shoot(out.bytes, DPI / 72, 2), AREA)).toBe(0);
  });

  it.each(ways)('логотип, которого закраска не коснулась, остаётся в файле один: %s, в рисунках %i', async (kind, deep) => {
    const logo = { x: 20, y: H * 0.6, w: W * 0.4, h: H * 0.3 };
    const file = await book(kind, deep, logo, (p, font) => p.drawText('Секретное число: 4815162342', { x: 60, y: H - 60, size: 14, font }));
    const [out] = await redact(file, { words: '4815162342', black: true }, ctx);
    expect((await text(out.bytes)).map((w) => w.text)).not.toContain('4815162342');
    for (const i of [0, 1, 2]) expect(apart(await shoot(file.bytes, DPI / 72, i), await shoot(out.bytes, DPI / 72, i), logo)).toBeLessThan(0.02);
    expect(await count(out.bytes)).toBe(await count(file.bytes));
  });

  it.each(ways)('одинаковая закраска на всех листах не умножает снимок: %s, в рисунках %i', async (kind, deep) => {
    const file = await book(kind, deep);
    const box = await boxOf(file.bytes, 'Кравцов');
    const [out] = await redact(file, { areas: [0, 1, 2].map((i) => area(i, box)), black: true }, ctx);
    for (const i of [0, 1, 2]) expect(range(await shoot(out.bytes, DPI / 72, i), box)).toEqual([0, 0]);
    expect(await count(out.bytes)).toBe(await count(file.bytes));
  });
});

describe('снимки разных листов стоят в одном списке', () => {
  const PAGES = ['Кравцов', 'Соколов', 'Орлов'];
  const full = (page: PDFPage, name: string) => page.node.set(N('Contents'), page.doc.context.register(page.doc.context.stream(`q ${W} 0 0 ${H} 0 0 cm /${name} Do Q`)));
  /** Так пишут файлы многие программы: список один на весь документ, а лист показывает из него только своё. put говорит, где список лежит. */
  const listed = async (put: (doc: PDFDocument, res: Dict) => void, pages = PAGES): Promise<PdfFile> => {
    const doc = await newPdf();
    const list: Dict = {};
    for (const [i, name] of pages.entries()) {
      const scan = await loadPdf(await snap(LINES.map(([t, ...o]) => [t.replace('Кравцов', name), ...o] as Line)));
      const [page] = await doc.copyPages(scan, [0]);
      doc.addPage(page);
      const [pic] = [...(page.node.Resources()!.lookup(N('XObject')) as PDFDict).values()].filter((ref) => String((doc.context.lookup(ref) as PDFRawStream).dict.lookup(N('Subtype'))) === '/Image');
      list[`I${i}`] = pic;
      full(page, `I${i}`);
    }
    put(doc, { XObject: list });
    return { name: 'x.pdf', bytes: await savePdf(doc) };
  };
  const LISTS: Record<string, (doc: PDFDocument, res: Dict) => void> = {
    'описание одно на все листы': (doc, res) => {
      const ref = doc.context.register(doc.context.obj(res as never));
      for (const p of doc.getPages()) p.node.set(N('Resources'), ref);
    },
    'описание лежит в папке листов': (doc, res) => {
      (doc.catalog.lookup(N('Pages')) as PDFDict).set(N('Resources'), doc.context.obj(res as never));
      for (const p of doc.getPages()) p.node.delete(N('Resources'));
    },
    'описание у каждого листа своё, а список общий': (doc, res) => {
      const list = doc.context.register(doc.context.obj(res.XObject as never));
      for (const p of doc.getPages()) p.node.set(N('Resources'), doc.context.obj({ XObject: list } as never));
    },
    'в списке каждого листа названы все снимки': (doc, res) => {
      for (const p of doc.getPages()) p.node.set(N('Resources'), doc.context.obj(res as never));
    },
  };
  /** Рамка вокруг имени. Слова на таких листах не распознаны, а место у всех одно. */
  const NAME = async () => boxOf((await snap(LINES)).bytes, 'Кравцов');
  /** Есть ли в файле снимок, на котором под рамкой ещё что-то видно */
  const readable = async (bytes: Uint8Array, box: Box) => (await stored(bytes)).filter(({ r }) => {
    const [lo, hi] = range(r, box, 3.2);
    return hi - lo > 60;
  }).length;
  const hide: Record<string, (file: PdfFile, box: Box, pages: number[]) => Promise<Uint8Array>> = {
    'в редакторе': async (file, box, pages) => {
      for (const p of pages) file = { name: 'x', bytes: await paint(file, box, true, p) };
      return file.bytes;
    },
    'инструментом': async (file, b, pages) => (await redact(file, { areas: pages.map((page) => ({ page, x: b.x / W, y: b.y / H, w: b.w / W, h: b.h / H })), black: true }, ctx))[0].bytes,
    'обрезкой': async (file, b, pages) => (await crop(file, { mode: 'area', area: { x: 0, y: (b.y + b.h) / H, w: 1, h: 1 - (b.y + b.h) / H }, erase: true, pages: pages.map((p) => p + 1).join(',') }))[0].bytes,
  };
  const ways = Object.keys(LISTS).flatMap((list) => Object.keys(hide).map((way) => [list, way] as const));

  it.each(ways)('закрашенного слова в файле больше нет: %s, %s', async (list, way) => {
    const box = await NAME();
    const file = await listed(LISTS[list]);
    expect(await readable(file.bytes, box)).toBe(3);
    for (const pages of [[0], [0, 2], [0, 1, 2]]) {
      const out = await hide[way](file, box, pages);
      expect(await readable(out, box), `листы ${pages}`).toBe(3 - pages.length);
      expect(pictures(await loadPdf({ name: 'x', bytes: out })), `листы ${pages}`).toHaveLength(3);
      for (const i of [0, 1, 2]) if (!pages.includes(i)) expect(apart(await shoot(file.bytes, DPI / 72, i), await shoot(out, DPI / 72, i), { x: 0, y: 0, w: W, h: H }), `лист ${i + 1}`).toBe(0);
    }
  });

  it.each(Object.keys(hide))('в документе из одного листа, который берёт список у папки: %s', async (way) => {
    const box = await NAME();
    const file = await listed(LISTS['описание лежит в папке листов'], ['Кравцов']);
    const out = await hide[way](file, box, [0]);
    expect(await readable(out, box)).toBe(0);
    expect(pictures(await loadPdf({ name: 'x', bytes: out }))).toHaveLength(1);
  });

  it.each(Object.keys(LISTS))('страницей в виде картинки: %s', async (list) => {
    const [box, file] = [await NAME(), await listed(LISTS[list])];
    const [out] = await redact(file, { areas: [{ page: 0, x: box.x / W, y: box.y / H, w: box.w / W, h: box.h / H }], black: true, paranoid: true }, ctx);
    expect(await readable(out.bytes, box)).toBe(2);
    expect(pictures(await loadPdf({ name: 'x', bytes: out.bytes }))).toHaveLength(3);
  });

  it.each(['описание одно на все листы', 'описание лежит в папке листов'])('надпись внутри рисунка, который стоит только на закрашенном листе: %s', async (list) => {
    const doc = await newPdf();
    const font = { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' };
    const form = doc.context.register(doc.context.stream('BT /F1 14 Tf 100 190 Td (SECRET) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, W, H], Resources: { Font: { F1: font } } } as never));
    for (const code of ['/X1 Do', 'BT /F1 14 Tf 100 60 Td (public) Tj ET']) doc.addPage([W, H]).node.set(N('Contents'), doc.context.register(doc.context.stream(code)));
    LISTS[list](doc, { XObject: { X1: form }, Font: { F1: font } });
    const file = { name: 'x.pdf', bytes: await savePdf(doc) };
    const outs = {
      редактор: await paint(file, { x: 90, y: 90, w: 120, h: 30 }, true),
      слово: (await redact(file, { words: 'SECRET', black: true }, ctx))[0].bytes,
      обрезка: (await crop(file, { mode: 'area', area: { x: 0, y: 0.5, w: 1, h: 0.5 }, erase: true, pages: '1' }))[0].bytes,
    };
    for (const [how, bytes] of Object.entries(outs)) {
      const now = await loadPdf({ name: 'x', bytes });
      const codes = now.context.enumerateIndirectObjects().flatMap(([, x]) => (x instanceof PDFRawStream && !['/XML', '/Image'].includes(String(x.dict.lookup(N('Subtype')))) ? [Buffer.from(decodePDFRawStream(x).decode()).toString('latin1')] : []));
      expect(codes.filter((c) => c.includes('SECRET')), how).toEqual([]);
      expect(codes.filter((c) => c.includes('public')), how).toHaveLength(1);
    }
  });

  it('в большом документе время не растёт вместе с квадратом числа листов', async () => {
    const doc = await newPdf();
    // Первые две точки у каждого снимка свои: одинаковые программа свела бы в один
    const pic = (v: number) => flate(doc, { width: 42, height: 30 } as Raster, new Uint8Array(42 * 30).map((_, i) => (i ? (i > 1 ? i * v : v >> 8) : v & 255)), { ColorSpace: 'DeviceGray' });
    const list = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`I${i}`, pic(i + 1)]));
    for (const name of Object.keys(list)) full(doc.addPage([W, H]), name);
    LISTS['описание одно на все листы'](doc, { XObject: list });
    const [out] = await redact({ name: 'x.pdf', bytes: await savePdf(doc) }, { areas: [{ page: 0, x: 0.2, y: 0.2, w: 0.2, h: 0.1 }], everywhere: true, black: true }, ctx);
    expect(pictures(await loadPdf({ name: 'x', bytes: out.bytes }))).toHaveLength(500);
  }, 12_000);

  it('снимок стоит на двух закрашенных листах, а в списке ещё и у третьего', async () => {
    const box = await NAME();
    const file = await listed((doc, res) => {
      LISTS['описание одно на все листы'](doc, res);
      full(doc.getPage(1), 'I0');
    });
    const [out] = await redact(file, { areas: [[0, box], [1, { ...box, w: box.w / 2 }]].map(([page, b]) => ({ page: page as number, x: (b as Box).x / W, y: box.y / H, w: (b as Box).w / W, h: box.h / H })), black: true }, ctx);
    const doc = await loadPdf({ name: 'x', bytes: out.bytes });
    // Прежнего снимка с целым словом нет: остались два закрашенных по-разному, лист, которого не касались, и снимок, который никто не показывает
    expect(pictures(doc)).toHaveLength(4);
    expect(range(await shoot(out.bytes), box)).toEqual([0, 0]);
  });
});

describe('правка обычной надписи поверх скана', () => {
  it.each(['обычный JPEG', 'сжат в Listo слоями'].flatMap((kind) => [[kind, false], [`${kind}, вложен в рисунок вместе с надписью`, true]] as const))('%s: сам скан остаётся прежним', async (name, inside) => {
    const doc = await loadPdf(await SCANS[name.split(',')[0]]());
    // Надпись стоит прямо поверх строки скана
    doc.getPage(0).drawText('Согласовано Петровым вчера', { x: 60, y: H - 250, size: 14, font: await new FontBook(doc).file('LiberationSans-Regular.ttf') });
    const flat = { name: 'x.pdf', bytes: await savePdf(doc) };
    const file = inside ? await wrapped(flat) : flat;
    const [out] = await findReplace(file, { find: 'Петровым', replace: 'Ивановым', matchCase: true, wholeWord: true });
    const [was, now] = [await shoot(file.bytes), await shoot(out.bytes)];
    expect(apart(was, now, { x: 0, y: 0, w: W, h: H - 70 })).toBeLessThan(0.02);
    expect((await text(out.bytes)).map((w) => w.text)).toEqual(expect.arrayContaining(['Согласовано', 'Ивановым', 'вчера', 'Кравцов']));
  });
});
