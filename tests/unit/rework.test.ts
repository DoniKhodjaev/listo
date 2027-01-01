import { beforeAll, describe, expect, it } from 'vitest';
import { degrees, PDFName, type PDFDict, type PDFDocument, type PDFRef } from '@cantoo/pdf-lib';
import { silentCtx as ctx, type PdfFile } from '@/core/env';
import { loadPdf, savePdf } from '@/core/doc';
import { readLinks } from '@/core/outline';
import { checkPdf } from '@/core/qpdf';
import { withPdfium } from '@/core/pdfium';
import { bake } from '@/core/ops/bake';
import { findReplace, redact, stripContent } from '@/core/ops/decorate';
import { pageWords } from '@/core/layout';
import { crop, nup } from '@/core/ops/organize';
import { rework } from '@/core/rework';
import { installNodeEnv } from './node-env';
import { makePdf, samplePng } from './fixtures';

beforeAll(installNodeEnv);

const N = (s: string) => PDFName.of(s);

/**
 * Сто листов, на которых всё общее: словарь ресурсов, список шрифтов, шапка, бланк и картинка.
 * shared говорит, что именно лежит одним объектом на всех.
 */
async function manual(shared: 'resources' | 'fonts' | 'inherited', pages = 100): Promise<PdfFile> {
  return makePdf({
    name: 'Руководство.pdf', pages, size: [300, 400], text: () => [],
    draw: async (doc: PDFDocument, book) => {
      const { context } = doc;
      const [a, b] = [await book.file('LiberationSans-Regular.ttf'), await book.file('LiberationSerif-Regular.ttf')];
      const image = await doc.embedPng(samplePng(40, 40));
      const blank = context.register(context.stream(`0.2 0.5 0.3 rg 0 0 300 24 re f 1 g BT /A 11 Tf 20 8 Td ${a.encodeText('Общий бланк')} Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 300, 24], Resources: { Font: { A: a.ref } } } as never));
      const head = context.register(context.stream(`BT /A 12 Tf 20 370 Td ${a.encodeText('Шапка руководства')} Tj ET 0.8 g 20 360 260 1 re f 0 g`));
      const fonts = context.obj({ A: a.ref, B: b.ref } as never);
      const res = (font: unknown) => ({ Font: font, XObject: { Blank: blank, Im: image.ref } }) as never;
      const fontsRef = context.register(fonts);
      const one = context.register(context.obj(res({ A: a.ref, B: b.ref })));
      if (shared === 'inherited') (doc.catalog.lookup(N('Pages')) as PDFDict).set(N('Resources'), one);
      doc.getPages().forEach((p, i) => {
        if (shared === 'inherited') p.node.delete(N('Resources'));
        else p.node.set(N('Resources'), shared === 'resources' ? one : context.register(context.obj(res(fontsRef))));
        const own = context.register(context.stream(`BT /B 14 Tf 20 300 Td ${b.encodeText(`Лист ${i + 1}, секрет и остальное`)} Tj ET q 60 0 0 60 20 200 cm /Im Do Q /Blank Do`));
        p.node.set(N('Contents'), context.obj([head, own] as never));
        p.node.set(N('Annots'), context.obj([{ Type: 'Annot', Subtype: 'Link', Rect: [20, 200, 80, 260], Dest: [doc.getPage((i + 7) % pages).ref, 'Fit'] }] as never));
      });
    },
  });
}

const see = (bytes: Uint8Array, pages: number[]) => withPdfium({ name: 'x', bytes }, (d) => pages.map((i) => ({ i, text: d.text(i).replace(/\s+/g, ' ').trim(), look: Buffer.from(d.render(i, 1).data).toString('base64') })));

describe('правка длинного документа порциями', () => {
  it.each(['resources', 'fonts', 'inherited'] as const)('листы, которых правка не касалась, остаются прежними: %s', async (shared) => {
    const f = await manual(shared);
    const [r] = await redact(f, { words: 'секрет', black: true, pages: '1-40,97' }, ctx);
    expect((await checkPdf(r.bytes)).ok).toBe(true);
    const far = [40, 70, 95, 97, 99];
    expect(await see(r.bytes, far)).toEqual(await see(f.bytes, far));
    const near = await see(r.bytes, [0, 31, 32, 39, 96]);
    for (const p of near) expect(p.text).toMatch(new RegExp(`^Шапка руководства Лист ${p.i + 1},\\s+и остальное Общий бланк$`));
    const links = readLinks(await loadPdf({ name: 'x', bytes: r.bytes }));
    expect(links.map((l) => l.target)).toEqual(Array.from({ length: 100 }, (_, i) => (i + 7) % 100));
    // Общие шрифты и бланк не размножились на каждую порцию
    expect(r.bytes.length).toBeLessThan(f.bytes.length * 1.6);
  });

  it('бланк, общий для всех листов, стирается только там, где просили', async () => {
    const f = await manual('resources', 6);
    const [r] = await redact(f, { words: 'бланк', black: false, pages: '2' }, ctx);
    const text = (await see(r.bytes, [0, 1, 5])).map((p) => p.text);
    expect(text[1]).not.toContain('бланк');
    expect([text[0], text[2]].every((t) => t.endsWith('Общий бланк'))).toBe(true);
  });

  it('другие инструменты тоже не задевают соседей', async () => {
    const f = await manual('resources', 70);
    const others = [1, 33, 69];
    const before = await see(f.bytes, others);
    for (const [tag, run] of [
      ['картинки', () => stripContent(f, { what: 'images', pages: '1,3,40' })],
      ['замена', () => findReplace(f, { find: 'остальное', replace: 'прочее', matchCase: false, wholeWord: false, pages: '1,3,40' })],
      ['обрезка', () => crop(f, { mode: 'manual', left: 5, erase: true, pages: '1,3,40' })],
      ['редактор', async () => [{ name: 'x', bytes: await bake(f, { objects: [], assets: {}, erase: { 0: { text: [{ x: 20, y: 80, w: 200, h: 40 }] }, 39: { images: [0] } } }, ctx) }]],
    ] as const) {
      const [r] = await run();
      expect([tag, await see(r.bytes, others)]).toEqual([tag, before]);
      expect([tag, (await see(r.bytes, [0]))[0]]).not.toEqual([tag, (await see(f.bytes, [0]))[0]]);
      expect((await checkPdf(r.bytes)).ok, tag).toBe(true);
      expect(readLinks(await loadPdf({ name: 'x', bytes: r.bytes })), tag).toHaveLength(70);
    }
  });

  it.each(['на нём', 'рядом с ним'])('бланк со своей матрицей после правки %s стоит на прежнем месте', async (where) => {
    const f = await makePdf({
      pages: 1, size: [300, 400], text: () => [],
      draw: async (doc, book) => {
        const a = await book.file('LiberationSans-Regular.ttf');
        // Число в матрице бывает записано отдельным объектом
        const right = doc.context.register(doc.context.obj(90));
        const blank = doc.context.register(doc.context.stream(`0.2 0.5 0.3 rg 0 0 200 24 re f 0 g BT /A 11 Tf 20 8 Td ${a.encodeText('Общий')} Tj 60 0 Td ${a.encodeText('секрет')} Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 24], Matrix: [0, 1, -1, 0, right, 30], Resources: { Font: { A: a.ref } } } as never));
        const page = doc.getPage(0);
        page.node.normalizedEntries().XObject.set(N('Blank'), blank);
        page.node.set(N('Contents'), doc.context.register(doc.context.stream(`BT /B 11 Tf 200 40 Td ${a.encodeText('рядом')} Tj ET q 1.2 0 0 1.2 20 30 cm /Blank Do Q`)));
        page.node.normalizedEntries().Font.set(N('B'), a.ref);
      },
    });
    const place = (file: PdfFile, find: string) => withPdfium(file, (d) => d.find(0, find)[0]?.boxes[0]);
    const word = where === 'на нём' ? 'секрет' : 'рядом';
    expect(await place(f, word)).toBeDefined();
    const [r] = await redact(f, { words: word, black: false }, ctx);
    expect(await place(r, word)).toBeUndefined();
    const [was, now] = [(await place(f, 'Общий'))!, (await place(r, 'Общий'))!];
    for (const k of ['x', 'y', 'w', 'h'] as const) expect(now[k]).toBeCloseTo(was[k], 1);
  });

  it.each(['обрезанной', 'повёрнутой'])('на листе из %s страницы картинка убирается, а остальное стоит на месте', async (kind) => {
    const f = await makePdf({
      pages: 1, size: [400, 500], text: () => [],
      draw: async (doc, book) => {
        const page = doc.getPage(0);
        const font = await book.file('LiberationSans-Regular.ttf');
        page.drawText('Обычная страница', { x: 40, y: 440, size: 18, font });
        page.drawText('Текст под картинкой', { x: 40, y: 200, size: 12, font });
        page.drawImage(await doc.embedPng(samplePng(40, 40)), { x: 40, y: 260, width: 120, height: 120 });
        if (kind === 'повёрнутой') page.setRotation(degrees(90));
      },
    });
    const [page] = kind === 'обрезанной' ? await crop(f, { mode: 'manual', left: 10, top: 15, right: 5, bottom: 20 }) : [f];
    const [sheet] = await nup(page, { perSheet: 2, paper: 'a4', orientation: 'landscape', gap: 0, margin: 0, border: false, order: 'rows' });
    const place = (bytes: Uint8Array) => withPdfium({ name: 'x', bytes }, (d) => ({ images: d.images(0).length, words: pageWords(d.glyphs(0)).map((w) => [w.text, Math.round(w.bx ?? w.x), Math.round(w.by), Math.round(w.angle)]) }));
    const before = await place(sheet.bytes);
    expect(before.images).toBe(1);
    const cleaned = [await bake(sheet, { objects: [], erase: { 0: { images: [0] } }, assets: {} }, ctx), (await stripContent(sheet, { what: 'images' }))[0].bytes];
    for (const bytes of cleaned) {
      expect(await place(bytes)).toEqual({ images: 0, words: before.words });
      expect((await checkPdf(bytes)).ok).toBe(true);
    }
  });

  it('объекты сохраняют номера, а лишнего в файле не остаётся', async () => {
    const f = await manual('fonts', 40);
    const doc = await loadPdf(f);
    const objects = doc.context.enumerateIndirectObjects().length;
    let calls = 0;
    await rework(doc, [0, 35], (d, at, i) => {
      calls++;
      expect(d.pageCount).toBe(2);
      expect(d.text(at)).toContain(`Лист ${i + 1},`);
      return false;
    });
    expect(calls).toBe(2);
    expect(doc.context.enumerateIndirectObjects()).toHaveLength(objects);
    const pages = doc.getPages().map((p) => String(p.ref));
    await rework(doc, [35], (d, at) => d.removeObjects(at, [3]) > 0);
    const again = await loadPdf({ name: 'x', bytes: await savePdf(doc) });
    expect(doc.getPages().map((p) => String(p.ref))).toEqual(pages);
    // Свой словарь ресурсов и своё содержимое появились только у исправленного листа
    expect(again.context.enumerateIndirectObjects().length).toBeLessThanOrEqual(objects + 6);
  });
});

describe('длина потока записана отдельным объектом', () => {
  /** Поток, чей последний байт похож на перевод строки, и поток, внутри которого встречается слово stream */
  const file = (eol: string, data: string) => {
    const parts: string[] = [];
    const at: number[] = [];
    let size = 9;
    const add = (s: string) => {
      at.push(size);
      parts.push(s);
      size += s.length;
    };
    add('1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n');
    add('2 0 obj\n<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj\n');
    add('3 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]/Contents 4 0 R>>\nendobj\n');
    add(`4 0 obj\n<</Length 5 0 R>>\nstream${eol}${data}${eol}endstream\nendobj\n`);
    add(`5 0 obj\n${data.length}\nendobj\n`);
    const xref = `xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${size}\n%%EOF\n`;
    return Uint8Array.from(`%PDF-1.4\n${parts.join('')}${xref}`, (c) => c.charCodeAt(0));
  };
  const read = async (bytes: Uint8Array) => {
    const doc = await loadPdf({ name: 'x', bytes });
    const ref = doc.getPage(0).node.get(N('Contents')) as PDFRef;
    return String.fromCharCode(...(doc.context.lookup(ref) as unknown as { getContents(): Uint8Array }).getContents());
  };

  it.each([['\n', '1 0 0 rg 0 0 9 9 re f\r'], ['\n', '1 0 0 rg 0 0 9 9 re f\n'], ['\r\n', '1 0 0 rg 0 0 9 9 re f\r'], ['\n', '% stream и ещё endstream\n0 0 9 9 re f'], ['\n', '']])('поток читается целиком: перевод строки %j, данные %j', async (eol, data) => {
    const plain = data.replace(/[^\x00-\xff]/g, '?');
    expect(await read(file(eol, plain))).toBe(plain);
  });

  it('если объекта с длиной нет, последний байт всё равно на месте', async () => {
    const bytes = file('\n', '0 0 9 9 re f\r');
    const text = String.fromCharCode(...bytes).replace('5 0 obj\n13\nendobj', '6 0 obj\n13\nendobj');
    expect(await read(Uint8Array.from(text, (c) => c.charCodeAt(0)))).toBe('0 0 9 9 re f\r');
  });
});
