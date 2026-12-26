import { PDFName, PDFString, type PDFDocument } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { silentCtx as ctx } from '@/core/env';
import { loadPdf, savePdf } from '@/core/doc';
import { readNotes } from '@/core/notes';
import { bake, type Obj } from '@/core/ops/bake';
import { readExtras } from '@/core/ops/reading';
import { withPdfium } from '@/core/pdfium';
import { installNodeEnv } from './node-env';
import { inspect, makePdf, pixel } from './fixtures';

beforeAll(installNodeEnv);

const put = (objects: object[]) => objects.map((o, i) => ({ id: String(i), page: 0, x: 0, y: 0, w: 20, h: 20, ...o }) as Obj);
const run = (f: { name: string; bytes: Uint8Array }, objects: object[], more: object = {}) => bake(f, { objects: put(objects), erase: {}, assets: {}, ...more }, ctx).then((bytes) => ({ name: f.name, bytes }));
const near = (a: object, b: object) => { for (const [k, v] of Object.entries(b)) expect((a as Record<string, number>)[k], k).toBeCloseTo(v as number, 0); };
/** Дописать на страницу пометки словарями, как их пишут другие программы */
const annotate = (doc: PDFDocument, list: object[]) => {
  const refs = list.map((x) => doc.context.register(doc.context.obj({ Type: 'Annot', ...x } as never)));
  doc.getPage(0).node.set(PDFName.of('Annots'), doc.context.obj(refs));
  return refs;
};

describe('пометки, которые уже есть в файле', () => {
  it.each([0, 90, 180, 270])('свои пометки читаются там, где стояли, поворот листа %i', async (rotate) => {
    const f = await makePdf({ pages: 2, rotate, text: () => [''] });
    const day = Date.UTC(2026, 2, 4, 10, 30);
    const out = await run(f, [
      { kind: 'mark', style: 'highlight', color: '#a6e3a1', boxes: [{ x: 50, y: 90, w: 120, h: 14 }, { x: 40, y: 108, w: 60, h: 14 }], text: 'Проверить сумму' },
      { kind: 'mark', style: 'strike', color: '#d6402b', boxes: [{ x: 50, y: 150, w: 80, h: 12 }], author: 'Борис', date: day },
      { kind: 'note', text: 'Где приложение?', color: '#ffe066', x: 300, y: 200 },
      { kind: 'ink', note: true, color: '#2b3fa8', width: 3, x: 100, y: 300, w: 80, h: 40, strokes: [[0, 0, 0.5, 0.5, 1, 0.5, 1, 0, 0.5]], text: 'сюда' },
    ], { author: 'Анна' });
    expect((await inspect(out.bytes)).ok).toBe(true);
    const list = readNotes(await loadPdf(out));
    expect(list.map((n) => [n.kind, n.color, n.text, n.author, n.page])).toEqual([
      ['highlight', '#a6e3a1', 'Проверить сумму', 'Анна', 0], ['strike', '#d6402b', '', 'Борис', 0], ['note', '#ffe066', 'Где приложение?', 'Анна', 0], ['ink', '#2b3fa8', 'сюда', 'Анна', 0],
    ]);
    expect(list[0].boxes).toHaveLength(2);
    near(list[0].boxes[1], { x: 40, y: 108, w: 60, h: 14 });
    near(list[1].boxes[0], { x: 50, y: 150, w: 80, h: 12 });
    near(list[2].box, { x: 300, y: 200, w: 20, h: 20 });
    expect(list[1].date).toBe(day);
    expect(list[3].width).toBe(3);
    list[3].strokes![0].forEach((v, i) => expect(v).toBeCloseTo([100, 300, 140, 340, 180, 300][i], 1));
  });

  it('переписка под пометкой сохраняется и читается снова, на листе её не видно', async () => {
    const f = await makePdf({ pages: 1, text: () => [''] });
    const day = Date.UTC(2026, 11, 3, 11, 5);
    const replies = [{ author: 'Пётр', date: day, text: 'Согласен' }, { text: 'Готово\nпроверьте' }];
    const mark = { kind: 'mark', style: 'highlight', color: '#a6e3a1', boxes: [{ x: 50, y: 90, w: 120, h: 14 }], text: 'В начало', author: 'Анна' };
    const out = await run(f, [{ ...mark, replies }, { kind: 'note', text: 'Одна', color: '#ffe066', x: 300, y: 200 }]);
    expect((await inspect(out.bytes)).ok).toBe(true);
    const list = readNotes(await loadPdf(out));
    expect(list.map((n) => [n.text, n.replies.length])).toEqual([['В начало', 2], ['Одна', 0]]);
    expect(list[0].replies[0]).toEqual({ author: 'Пётр', date: day, text: 'Согласен' });
    expect(list[0].replies[1].text).toBe('Готово\nпроверьте');
    // Ответы стоят за пометкой, поэтому её место в списке прежнее. Удаляют её вместе с ними.
    expect(await withPdfium(out, (d) => d.annotCount(0))).toBe(4);
    const less = { name: f.name, bytes: await bake(out, { objects: [], erase: { 0: { notes: [list[0].at] } }, assets: {} }, ctx) };
    expect(readNotes(await loadPdf(less)).map((n) => n.text)).toEqual(['Одна']);
    expect(await withPdfium(less, (d) => d.annotCount(0))).toBe(1);
  });

  it('рисунок пометкой виден на странице и не становится её частью', async () => {
    const f = await makePdf({ pages: 1, text: () => [''] });
    const line = { kind: 'ink', color: '#2b3fa8', width: 6, x: 100, y: 300, w: 200, h: 0.1, strokes: [Array.from({ length: 21 }, (_, i) => [i / 20, 0.5, 0.5]).flat()] };
    const note = await run(f, [{ ...line, note: true }]);
    const [r, , b] = await pixel(note.bytes, 0, 200, 300);
    expect(b).toBeGreaterThan(r + 60);
    expect(await withPdfium(note, (d) => d.annotCount(0))).toBe(1);
    expect(await withPdfium(await run(f, [line]), (d) => d.annotCount(0))).toBe(0);
  });

  it('ответы собираются под своей пометкой, служебные записи и спрятанное не показываем', async () => {
    const f = await makePdf({ pages: 1, draw: (doc) => {
      const at = { Rect: [100, 700, 200, 714], QuadPoints: [100, 714, 200, 714, 100, 700, 200, 700] };
      const [first] = annotate(doc, [{ Subtype: 'Highlight', ...at, C: [1, 0.8, 0], CA: 0.5, Contents: PDFString.of('Main'), T: PDFString.of('Ann'), M: PDFString.of("D:20260304123000+03'00'") }]);
      const annots = doc.getPage(0).node.Annots()!;
      for (const x of [
        { Subtype: 'Text', Rect: [0, 0, 20, 20], IRT: first, Contents: PDFString.of('Answer'), T: PDFString.of('Bob') },
        { Subtype: 'Text', Rect: [0, 0, 20, 20], IRT: first, Contents: PDFString.of('Accepted'), State: PDFString.of('Accepted'), StateModel: PDFString.of('Review') },
        { Subtype: 'Popup', Rect: [300, 700, 400, 800], Parent: first },
        { Subtype: 'Text', Rect: [50, 50, 70, 70], F: 2, Contents: PDFString.of('Hidden') },
        { Subtype: 'Link', Rect: [50, 50, 70, 70] },
        { Subtype: 'Stamp', Rect: [300, 100, 400, 150] },
      ]) annots.push(doc.context.register(doc.context.obj({ Type: 'Annot', ...x } as never)));
    } });
    const list = readNotes(await loadPdf(f));
    expect(list.map((n) => [n.kind, n.at])).toEqual([['highlight', 0], ['stamp', 6]]);
    expect(list[0]).toMatchObject({ author: 'Ann', text: 'Main', color: '#ffcc00', opacity: 0.5, date: Date.UTC(2026, 2, 4, 9, 30), replies: [{ author: 'Bob', text: 'Answer' }] });
    near(list[0].box, { x: 100, y: 841.89 - 714, w: 100, h: 14 });
  });

  it('снятая пометка пропадает с картинки сразу, а из файла вместе с ответами и окошком', async () => {
    const f = await makePdf({ pages: 1, text: () => [''] });
    const marked = await run(f, [
      { kind: 'mark', style: 'highlight', color: '#ffe066', boxes: [{ x: 50, y: 50, w: 120, h: 16 }] },
      { kind: 'mark', style: 'highlight', color: '#a5d8ff', boxes: [{ x: 50, y: 90, w: 120, h: 16 }] },
    ]);
    const doc = await loadPdf(marked);
    const annots = doc.getPage(0).node.Annots()!;
    const reply = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 9, 9], IRT: annots.get(0), Contents: PDFString.of('Re') } as never));
    annots.push(reply);
    annots.push(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Popup', Rect: [0, 0, 9, 9], Parent: annots.get(0) } as never)));
    annots.push(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 9, 9], IRT: reply, Contents: PDFString.of('Re re') } as never)));
    const file = { name: 'x.pdf', bytes: await savePdf(doc) };
    await withPdfium(file, (d) => {
      const at = (r: ReturnType<typeof d.render>, y: number) => [...r.data.subarray((y * r.width + 80) * 4, (y * r.width + 80) * 4 + 3)];
      const clean = d.render(0, 1, { erase: { notes: [0] } });
      expect(at(clean, 58)).toEqual([255, 255, 255]);
      expect(at(clean, 98)).toEqual([165, 216, 255]);
      expect(at(d.render(0, 1), 58)).toEqual([255, 224, 102]);
    });
    const out = await run(file, [], { erase: { 0: { notes: [0] } } });
    const left = readNotes(await loadPdf(out));
    expect(left.map((n) => n.color)).toEqual(['#a5d8ff']);
    expect(await withPdfium(out, (d) => d.annotCount(0))).toBe(1);
    expect((await inspect(out.bytes)).ok).toBe(true);
  });
});

describe('всё для просмотра одним чтением', () => {
  it('закладка и ссылка помнят место на странице', async () => {
    const f = await makePdf({ pages: 3, outline: [{ title: 'Глава', page: 1, children: [] }], draw: (doc) => {
      const [a, b] = doc.getPages();
      const dest = (doc.catalog.lookup(PDFName.of('Outlines')) as never as { lookup(n: PDFName): { set(n: PDFName, v: unknown): void } }).lookup(PDFName.of('First'));
      dest.set(PDFName.of('Dest'), doc.context.obj([b.ref, 'XYZ', 0, 500, null] as never));
      a.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [50, 50, 90, 70], Dest: [b.ref, 'FitH', 300] } as never))]));
    } });
    const r = await readExtras(f);
    expect(r.outline[0].page).toBe(1);
    expect(r.outline[0].y).toBeCloseTo(341.89, 1);
    expect(r.links[0]).toMatchObject({ page: 0, target: 1 });
    expect(r.links[0].y).toBeCloseTo(541.89, 1);
    expect(r.notes).toEqual([]);
  });
});
