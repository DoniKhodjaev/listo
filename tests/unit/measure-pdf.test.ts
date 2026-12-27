import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFString, type PDFDocument } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { silentCtx as ctx } from '@/core/env';
import { loadPdf } from '@/core/doc';
import { readNotes } from '@/core/notes';
import { bake, type Obj } from '@/core/ops/bake';
import { readExtras } from '@/core/ops/reading';
import { withPdfium } from '@/core/pdfium';
import { installNodeEnv } from './node-env';
import { inspect, makePdf, pixel } from './fixtures';

beforeAll(installNodeEnv);

const N = PDFName.of;
type Spot = [number, number];
/** Измерение по точкам листа */
const measure = (what: string, pts: Spot[], more: object = {}, m: object = {}) => {
  const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - x, Math.max(...ys) - y];
  return { id: 'm', page: 0, kind: 'shape', shape: what === 'area' ? 'poly' : 'line', stroke: '#bf3420', width: 1.2, size: 10, x, y, w, h, points: pts.map(([a, b]) => [w ? (a - x) / w : 0, h ? (b - y) / h : 0]), measure: { what, by: 100, unit: 'm', ...m }, ...more } as Obj;
};
const run = async (f: { name: string; bytes: Uint8Array }, objects: Obj[], more: object = {}) => ({ name: f.name, bytes: await bake(f, { objects, erase: {}, assets: {}, ...more }, ctx) });
const blank = (more: object = {}) => makePdf({ pages: 1, text: () => [''], ...more });
const annot = async (f: { name: string; bytes: Uint8Array }, i = 0) => (await loadPdf(f)).getPage(0).node.Annots()!.lookup(i) as PDFDict;
const text = (v: unknown) => (v as PDFHexString | PDFString).decodeText();
const close = (a: number[], b: number[]) => { expect(a).toHaveLength(b.length); a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 1)); };

const wall: Spot[] = [[100, 200], [300, 260]];
const room: Spot[] = [[100, 300], [300, 300], [300, 420], [180, 420], [180, 360], [100, 360]];

describe('измерения в файле', () => {
  it.each([0, 90, 180, 270])('читаются там, где стояли, и со своим масштабом, поворот листа %i', async (rotate) => {
    const f = await blank({ rotate });
    const out = await run(f, [measure('length', wall, { text: 'Стена у окна' }), measure('path', room.slice(0, 4), {}, { by: 50, unit: 'mm' }), measure('area', room, { stroke: '#1a6e47', opacity: 0.5 })], { author: 'Анна' });
    expect((await inspect(out.bytes)).ok).toBe(true);
    const list = readNotes(await loadPdf(out)).sort((a, b) => a.at - b.at);
    expect(list.map((n) => [n.kind, n.measure, n.text, n.author, n.color, n.width, n.size, n.opacity])).toEqual([
      ['length', { what: 'length', by: 100, unit: 'm' }, 'Стена у окна', 'Анна', '#bf3420', 1.2, 10, undefined],
      ['path', { what: 'path', by: 50, unit: 'mm' }, '', 'Анна', '#bf3420', 1.2, 10, undefined],
      ['area', { what: 'area', by: 100, unit: 'm' }, '', 'Анна', '#1a6e47', 1.2, 10, 0.5],
    ]);
    close(list[0].points!, wall.flat());
    close(list[1].points!, room.slice(0, 4).flat());
    close(list[2].points!, room.flat());
  });

  it('записаны по стандарту: другие программы видят отрезок, контур, масштаб и готовую подпись', async () => {
    const out = await run(await blank(), [measure('length', wall, { text: 'Стена' }), measure('path', room.slice(0, 3)), measure('area', room)]);
    const [line, path, area] = [await annot(out, 0), await annot(out, 1), await annot(out, 2)];
    expect([line, path, area].map((a) => [String(a.lookup(N('Subtype'))), String(a.lookup(N('IT')))])).toEqual([['/Line', '/LineDimension'], ['/PolyLine', '/PolyLineDimension'], ['/Polygon', '/PolygonDimension']]);
    expect(text(line.lookup(N('Contents')))).toBe('7,37 м\nСтена');
    expect(text(area.lookup(N('Contents')))).toBe('23,89 м²');
    expect((line.lookup(N('L')) as PDFArray).size()).toBe(4);
    expect((area.lookup(N('Vertices')) as PDFArray).size()).toBe(12);
    const m = line.lookup(N('Measure')) as PDFDict;
    expect([String(m.lookup(N('Type'))), String(m.lookup(N('Subtype'))), text(m.lookup(N('R')))]).toEqual(['/Measure', '/RL', '1:100']);
    const first = (k: string) => (m.lookup(N(k)) as PDFArray).lookup(0) as PDFDict;
    // Единицы здесь международные: по ним считают другие программы
    expect([text(first('X').lookup(N('U'))), text(first('D').lookup(N('U'))), text(first('A').lookup(N('U')))]).toEqual(['m', 'm', 'm²']);
    expect((first('X').lookup(N('C')) as PDFNumber).asNumber()).toBeCloseTo((25.4 / 72 / 1000) * 100, 8);
    expect((first('D').lookup(N('C')) as PDFNumber).asNumber()).toBe(1);
  });

  it('видны на листе: линия, засечки, заливка и подпись', async () => {
    const f = await blank();
    const flat = await run(f, [measure('length', [[100, 200], [300, 200]], { width: 3 })]);
    const [r, g] = await pixel(flat.bytes, 0, 130, 200);
    expect(r).toBeGreaterThan(g + 80);
    // Засечка поперёк линии у её конца
    expect((await pixel(flat.bytes, 0, 100, 204))[1]).toBeLessThan(160);
    const area = await run(f, [measure('area', room, { stroke: '#1a6e47' })]);
    const [ar, ag, ab] = await pixel(area.bytes, 0, 285, 405);
    expect(ag).toBeGreaterThan(ar + 8);
    expect(ag).toBeGreaterThan(ab);
    expect(Math.min(ar, ab)).toBeGreaterThan(190);
    expect((await pixel(area.bytes, 0, 140, 400)).every((v) => v > 250)).toBe(true);
    // Подпись — это буквы внутри вида пометки: Acrobat и браузеры покажут ту же
    expect(await withPdfium({ name: f.name, bytes: (await run(f, [measure('area', room)], { flatten: true })).bytes }, (d) => d.text(0))).toContain('23,89 м²');
  });

  it('из файла их можно убрать, как любую пометку', async () => {
    const out = await run(await blank(), [measure('length', wall), measure('area', room)]);
    const less = { name: out.name, bytes: await bake(out, { objects: [], erase: { 0: { notes: [readNotes(await loadPdf(out)).find((n) => n.kind === 'length')!.at] } }, assets: {} }, ctx) };
    expect(readNotes(await loadPdf(less)).map((n) => n.kind)).toEqual(['area']);
  });
});

describe('измерения и масштаб из других программ', () => {
  const format = (U: string, C: number) => ({ Type: 'NumberFormat', U: PDFString.of(U), C, D: 100 });
  const rl = (U: string, C: number, D = U, k = 1) => ({ Type: 'Measure', Subtype: 'RL', R: PDFString.of('x'), X: [format(U, C)], D: [format(D, k)], A: [format(`sq ${D}`, k * k)] });
  const add = (doc: PDFDocument, list: object[]) => doc.getPage(0).node.set(N('Annots'), doc.context.obj(list.map((x) => doc.context.register(doc.context.obj({ Type: 'Annot', ...x } as never)))));

  it('отрезок из Acrobat с масштабом «1 дюйм = 4 фута»', async () => {
    const f = await blank({ draw: (doc: PDFDocument) => add(doc, [
      { Subtype: 'Line', Rect: [90, 690, 190, 710], L: [100, 700, 172, 700], IT: 'LineDimension', Contents: PDFString.of('4.00 ft'), Measure: rl('in', 48 / 72, 'ft', 1 / 12) },
      { Subtype: 'Polygon', Rect: [90, 500, 190, 610], Vertices: [100, 500, 172, 500, 172, 572, 100, 572], IT: 'PolygonDimension', Contents: PDFString.of('16.00 sq ft\rKitchen'), Measure: rl('in', 48 / 72, 'ft', 1 / 12) },
      // Обычная стрелка без масштаба измерением не становится
      { Subtype: 'Line', Rect: [90, 390, 190, 410], L: [100, 400, 172, 400], Contents: PDFString.of('Look') },
    ]) });
    const list = readNotes(await loadPdf(f));
    expect(list.map((n) => [n.kind, n.text, n.measure?.unit])).toEqual([['length', '', 'ft'], ['area', 'Kitchen', 'ft'], ['shape', 'Look', undefined]]);
    expect(list[0].measure!.by).toBeCloseTo(48, 6);
    close(list[0].points!, [100, 841.89 - 700, 172, 841.89 - 700]);
  });

  it('незнакомые единицы не выдаются за известные', async () => {
    const f = await blank({ draw: (doc: PDFDocument) => add(doc, [{ Subtype: 'Line', Rect: [90, 690, 190, 710], L: [100, 700, 172, 700], Contents: PDFString.of('3 pcs'), Measure: rl('pcs', 0.5) }]) });
    expect(readNotes(await loadPdf(f)).map((n) => [n.kind, n.text])).toEqual([['shape', '3 pcs']]);
  });

  it('масштаб, который записал чертёжный пакет, известен сразу, и у врезки он свой', async () => {
    const f = await blank({ draw: (doc: PDFDocument) => doc.getPage(0).node.set(N('VP'), doc.context.obj([
      { Type: 'Viewport', BBox: [0, 0, 595, 842], Measure: rl('mm', (25.4 / 72) * 100) },
      { Type: 'Viewport', BBox: [300, 100, 500, 300], Measure: rl('m', (25.4 / 72 / 1000) * 20) },
      { Type: 'Viewport', BBox: [0, 0, 100, 100], Measure: { Type: 'Measure', Subtype: 'GEO' } },
    ] as never)) });
    const { scales } = await readExtras(f);
    expect(scales.map((s) => [s.page, Math.round(s.by), s.unit])).toEqual([[0, 100, 'mm'], [0, 20, 'm']]);
    close(Object.values(scales[1].box), [300, 841.89 - 300, 200, 200]);
  });

  it('увеличенная точка огромного листа доезжает до измерений', async () => {
    const f = await blank({ draw: (doc: PDFDocument) => doc.getPage(0).node.set(N('UserUnit'), PDFNumber.of(2)) });
    expect((await readExtras(f)).dots).toEqual({ 0: 2 });
    const out = await run(f, [measure('length', [[100, 200], [172, 200]], {}, { dot: 2 })]);
    expect(text((await annot(out)).lookup(N('Contents')))).toBe('5,08 м');
    const [note] = readNotes(await loadPdf(out));
    expect(note.measure).toEqual({ what: 'length', by: 100, unit: 'm', dot: 2 });
  });
});
