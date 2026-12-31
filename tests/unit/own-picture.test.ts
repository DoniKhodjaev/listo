import { degrees, PDFArray, PDFName, PDFRawStream, type PDFDict } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PdfFile, Raster } from '@/core/env';
import { loadPdf } from '@/core/doc';
import { pageWords } from '@/core/layout';
import { withPdfium } from '@/core/pdfium';
import { retype } from '@/core/scan/retype';
import { installNodeEnv } from './node-env';
import { at, KINDS, ODD, pictures, tight, type Dict, type Put } from './shots';
import { apart, H, shoot, snap, swap, text, W, type Line } from './snapped';

beforeAll(installNodeEnv);

const N = PDFName.of;

const sheetOf = (name: string): Line[] => [
  ['Договор поставки', 150, 60, 15, 'Serif-Bold'],
  ['Общество в лице директора Петровой Анны Сергеевны,', 50, 100],
  [`действующей на основании Устава, и ${name} Михаил`, 50, 114],
  ['заключили настоящий договор о следующем.', 50, 128],
];
/** От нового слова до конца строки */
const line = { x: 229, y: 101, w: 140, h: 19 };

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

  /** Список картинок у листа и у рисунков один. Рисунки стоят в нём раньше снимка, а показывает его первый из них. */
  const looped = (n: number, scan: Put | null = null): Put => async (doc, page, r) => {
    const res = doc.context.nextRef();
    const forms = Array.from({ length: n }, (_, i) => [`F${i}`, doc.context.register(doc.context.stream(i ? 'q Q' : 'q /Im Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Resources: res } as never))]);
    doc.context.assign(res, doc.context.obj({ XObject: { ...Object.fromEntries(forms), ...(!scan && { Im: await KINDS['серый JPEG'](doc, r) }) } } as never));
    page.node.set(N('Resources'), res);
    if (scan) return scan(doc, page, r);
    page.node.addContentStream(doc.context.register(doc.context.stream(`q ${W} 0 0 ${H} 0 0 cm /F0 Do Q`)));
  };
  /** Два листа берут снимки из одного списка, и сами снимки одинаковы */
  const alike: Put = async (doc, page, r) => {
    const [one, two] = [await KINDS['серый JPEG'](doc, r), await KINDS['серый JPEG'](doc, r)];
    const res = doc.context.register(doc.context.obj({ XObject: { I2: two, I1: one } } as never));
    for (const [i, sheet] of [page, doc.addPage([W, H])].entries()) {
      sheet.node.set(N('Resources'), res);
      sheet.node.addContentStream(doc.context.register(doc.context.stream(`q ${W} 0 0 ${H} 0 0 cm /I${i + 1} Do Q`)));
    }
  };
  it.each<[string, Put]>([
    ['рисунок берёт снимок из того же списка, в котором лежит сам', looped(3)],
    ['в таком списке много рисунков, а снимок записан среди команд листа', looped(12, ODD['снимок записан прямо среди команд листа'])],
    ['в общем списке два одинаковых снимка', alike],
  ])('новое слово видно на листе, даже если к снимку ведёт не одна дорога: %s', async (_, way) => {
    const file = await snap(sheetOf('Кравцов'), { put: way });
    const out = await swap(file, 'Кравцов', 'Орловский');
    only(await shoot(file.bytes), await shoot(out));
    await like(file, out, way);
  }, 20_000);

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
