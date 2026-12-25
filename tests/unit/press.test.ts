import { beforeAll, describe, expect, it } from 'vitest';
import { PDFName, PDFString, type PDFDict, type PDFDocument } from '@cantoo/pdf-lib';
import { silentCtx as ctx, type PdfFile } from '@/core/env';
import { loadPdf } from '@/core/doc';
import { readLinks } from '@/core/outline';
import { checkPdf } from '@/core/qpdf';
import { withPdfium } from '@/core/pdfium';
import { cutVector } from '@/core/ops/bake';
import { flatten, pageNumbers, redact, stamp } from '@/core/ops/decorate';
import { nup } from '@/core/ops/organize';
import { installNodeEnv } from './node-env';
import { makePdf, samplePng } from './fixtures';

beforeAll(installNodeEnv);

const N = (s: string) => PDFName.of(s);

type Note = Record<string, unknown>;
const box = (doc: PDFDocument, color: string, more: Note = {}) => ({
  Type: 'Annot', Subtype: 'Square', Rect: [60, 60, 100, 100], F: 4,
  AP: { N: doc.context.register(doc.context.stream(`${color} rg 0 0 40 40 re f`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 40, 40] })) }, ...more,
});
const annotate = (doc: PDFDocument, page: number, list: Note[]) => doc.getPage(page).node.set(N('Annots'), doc.context.obj(list.map((a) => doc.context.register(doc.context.obj(a as never))) as never));

/** Цвет точки листа: x и y в пунктах от левого верхнего угла */
const colorAt = (bytes: Uint8Array, page: number, x: number, y: number) => withPdfium({ name: 'x', bytes }, (d) => {
  const r = d.render(page, 1, { annots: false });
  const i = (Math.round(y) * r.width + Math.round(x)) * 4;
  return [...r.data.slice(i, i + 3)];
});
const look = (bytes: Uint8Array) => withPdfium({ name: 'x', bytes }, (d) => ({ size: `${Math.round(d.page(0).width)}×${Math.round(d.page(0).height)}`, text: d.text(0).replace(/\s+/g, ' ').trim() }));

describe('впечатать поля и пометки', () => {
  // Размер, поворот и шрифты многие программы пишут один раз на весь документ, а не в каждую страницу
  it.each(['Resources', 'MediaBox', 'CropBox', 'Rotate'])('общее свойство страниц не теряется: %s', async (key) => {
    const f = await makePdf({
      pages: 2, size: [420, 595],
      draw: (doc) => {
        const tree = doc.catalog.lookup(N('Pages')) as PDFDict;
        const { node } = doc.getPage(0);
        if (key === 'CropBox') node.set(N('CropBox'), doc.context.obj([20, 20, 400, 500]));
        if (key === 'Rotate') node.set(N('Rotate'), doc.context.obj(90));
        annotate(doc, 0, [box(doc, '1 0 0')]);
        tree.set(N(key), node.get(N(key))!);
        for (const p of doc.getPages()) p.node.delete(N(key));
      },
    });
    const want = { Resources: '420×595', MediaBox: '420×595', CropBox: '380×480', Rotate: '595×420' }[key];
    const before = await look(f.bytes);
    expect(before.size).toBe(want);
    const [r] = await flatten(f);
    expect(await look(r.bytes)).toEqual(before);
    expect((await loadPdf({ name: 'x', bytes: r.bytes })).getPage(0).node.Annots()).toBeUndefined();
    expect((await checkPdf(r.bytes)).ok).toBe(true);
  });

  it('слова в таких документах находятся и стираются', async () => {
    const f = await makePdf({
      pages: 2,
      draw: (doc) => {
        const tree = doc.catalog.lookup(N('Pages')) as PDFDict;
        annotate(doc, 0, [{ Type: 'Annot', Subtype: 'Link', Rect: [10, 10, 40, 40], Dest: [doc.getPage(1).ref, 'Fit'] }]);
        tree.set(N('Resources'), doc.getPage(0).node.get(N('Resources'))!);
        for (const p of doc.getPages()) p.node.delete(N('Resources'));
      },
    });
    const [r] = await redact(f, { words: 'Страница', black: true }, ctx);
    const text = await withPdfium({ name: 'x', bytes: r.bytes }, (d) => [0, 1].map((i) => d.text(i)));
    for (const t of text) expect(t).not.toContain('Страница');
    expect(text[0]).toContain('Настоящий');
  });

  it('пометка становится рисунком, а ссылки продолжают работать', async () => {
    const f = await makePdf({
      pages: 2,
      draw: (doc) => annotate(doc, 0, [
        box(doc, '1 0 0'),
        { Type: 'Annot', Subtype: 'Link', Rect: [10, 10, 40, 40], Dest: [doc.getPage(1).ref, 'Fit'] },
        { Type: 'Annot', Subtype: 'Link', Rect: [10, 50, 40, 80], A: { S: 'URI', URI: PDFString.of('https://example.org/') } },
      ]),
    });
    const [r] = await flatten(f);
    const doc = await loadPdf({ name: 'x', bytes: r.bytes });
    expect(readLinks(doc)).toEqual(readLinks(await loadPdf(f)));
    expect(doc.getPage(0).node.Annots()!.size()).toBe(2);
    const h = doc.getPage(0).getHeight();
    expect(await colorAt(r.bytes, 0, 80, h - 80)).toEqual([255, 0, 0]);
    expect((await flatten({ name: 'x', bytes: r.bytes }))[0].note).toBe('впечатывать нечего');
  });

  it('то, чего на экране не видно, на листе не проступает', async () => {
    const f = await makePdf({
      pages: 1, text: () => [],
      draw: (doc) => {
        const { context, catalog } = doc;
        const off = context.register(context.obj({ Type: 'OCG', Name: PDFString.of('Черновик') }));
        catalog.set(N('OCProperties'), context.obj({ OCGs: [off], D: { OFF: [off] } } as never));
        annotate(doc, 0, [
          box(doc, '1 0 0', { F: 2 }),
          box(doc, '0 1 0', { F: 32, Rect: [160, 60, 200, 100] }),
          box(doc, '0 0 1', { OC: off, Rect: [260, 60, 300, 100] }),
          box(doc, '1 0 1', { Rect: [360, 60, 400, 100] }),
        ]);
      },
    });
    const h = (await loadPdf(f)).getPage(0).getHeight();
    const [r] = await flatten(f);
    const colors = await Promise.all([80, 180, 280, 380].map((x) => colorAt(r.bytes, 0, x, h - 80)));
    expect(colors).toEqual([[255, 255, 255], [255, 255, 255], [255, 255, 255], [255, 0, 255]]);
  });

  it('листовка и вырезка получают лист уже с пометками', async () => {
    const f = await makePdf({ pages: 2, text: () => [], size: [400, 400], draw: (doc) => annotate(doc, 1, [box(doc, '1 0 0', { Rect: [0, 0, 400, 400] })]) });
    const [two] = await nup(f, { perSheet: 2, paper: 'a4', orientation: 'landscape', margin: 0, gap: 0, border: false, order: 'rows' });
    expect(await colorAt(two.bytes, 0, 620, 300)).toEqual([255, 0, 0]);
    expect(await colorAt(two.bytes, 0, 200, 300)).toEqual([255, 255, 255]);
    const cut = await cutVector(f, { page: 1, box: { x: 100, y: 100, w: 50, h: 50 } });
    expect(await colorAt(cut, 0, 25, 25)).toEqual([255, 0, 0]);
  });
});

describe('листы, у которых общие ресурсы или содержимое', () => {
  /** Руководство, где словарь ресурсов один на все страницы, а две первые ещё и показывают один и тот же список содержимого */
  const manual = (pages: number, inherited: boolean) => makePdf({
    pages, text: () => [],
    draw: async (doc, book) => {
      const { context } = doc;
      const font = await book.file('LiberationSans-Regular.ttf');
      const res = context.register(context.obj({ Font: { F: font.ref } } as never));
      const list = context.register(context.obj([context.register(context.stream(`BT /F 20 Tf 60 700 Td ${font.encodeText('Титул')} Tj ET`))] as never));
      if (inherited) (doc.catalog.lookup(N('Pages')) as PDFDict).set(N('Resources'), res);
      for (const [i, { node }] of doc.getPages().entries()) {
        if (inherited) node.delete(N('Resources'));
        else node.set(N('Resources'), res);
        node.set(N('Contents'), i < 2 ? list : context.register(context.stream(`BT /F 20 Tf 60 700 Td ${font.encodeText(`Лист ${i + 1}`)} Tj ET`)));
      }
    },
  });
  const numbers = (f: PdfFile, pages?: string) => pageNumbers(f, { template: 'с. {n}', anchor: 'bc', mirror: false, margin: 10, start: 1, size: 10, color: '#000000', plate: false, pages });

  it.each([true, false])('номера страниц не раздувают файл, общий словарь от папки: %s', async (inherited) => {
    const [small, big] = [await manual(50, inherited), await manual(300, inherited)];
    const grown = async (f: PdfFile) => ((await numbers(f))[0].bytes.length - f.bytes.length) / (await loadPdf(f)).getPageCount();
    // На каждую страницу уходит одинаково места, сколько бы их ни было
    expect(await grown(big)).toBeLessThan((await grown(small)) * 1.2);
  });

  it('штамп ложится только на выбранный лист', async () => {
    const f = await manual(3, false);
    const [r] = await stamp(f, { image: samplePng(40, 40), anchor: 'mc', width: 40, margin: 0, angle: 0, jitter: 0, opacity: 1, blend: 'normal', pages: '2' });
    const [n] = await numbers({ name: 'x', bytes: r.bytes }, '1');
    const doc = await loadPdf({ name: 'x', bytes: n.bytes });
    const { width, height } = doc.getPage(0).getSize();
    const mid = await Promise.all([0, 1, 2].map((i) => colorAt(n.bytes, i, width / 2, height / 2)));
    expect(mid[0]).toEqual([255, 255, 255]);
    expect(mid[1]).not.toEqual([255, 255, 255]);
    expect(mid[2]).toEqual([255, 255, 255]);
    const text = await withPdfium({ name: 'x', bytes: n.bytes }, (d) => [0, 1, 2].map((i) => d.text(i).includes('с. 1')));
    expect(text).toEqual([true, false, false]);
  });
});
