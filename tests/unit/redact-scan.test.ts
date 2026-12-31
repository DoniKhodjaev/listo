import { degrees, PDFName, PDFRawStream, type PDFDict, type PDFFont, type PDFNumber, type PDFPage } from '@cantoo/pdf-lib';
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

  it('рисунки берут снимки из того же списка, в котором лежат сами', async () => {
    const file = await snap(LINES, { put: async (doc, page, r) => {
      const im = flate(doc, r, toGray(r), { ColorSpace: 'DeviceGray' });
      const res = doc.context.nextRef();
      const forms = Array.from({ length: 12 }, (_, i) => [`F${i}`, doc.context.register(doc.context.stream(i ? `q /F${i - 1} Do Q` : 'q /Im Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Resources: res } as never))]);
      doc.context.assign(res, doc.context.obj({ XObject: { Im: im, ...Object.fromEntries(forms) } } as never));
      for (const p of [page, doc.addPage([W, H]), doc.addPage([W, H])]) {
        p.node.set(N('Resources'), res);
        p.node.set(N('Contents'), doc.context.register(doc.context.stream(`q ${W} 0 0 ${H} 0 0 cm /Im Do Q`)));
      }
    } });
    const box = await boxOf(file.bytes, 'Кравцов');
    const out = await paint(file, box, true, 1);
    for (const i of [0, 2]) expect(apart(await shoot(file.bytes, DPI / 72, i), await shoot(out, DPI / 72, i), AREA)).toBe(0);
    expect(range(await shoot(out, DPI / 72, 1), box)).toEqual([0, 0]);
  }, 10_000);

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
