import { degrees, PDFName, rgb, type PDFArray } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { FontBook, loadPdf, newPdf, savePdf } from '@/core/doc';
import { silentCtx, type PdfFile, type Raster } from '@/core/env';
import { pageWords } from '@/core/layout';
import { bake } from '@/core/ops/bake';
import { headerFooter } from '@/core/ops/decorate';
import { nup } from '@/core/ops/organize';
import { applyTranslation, translatePlan } from '@/core/ops/translate';
import { withPdfium, type Box } from '@/core/pdfium';
import { checkPdf } from '@/core/qpdf';
import { rework } from '@/core/rework';
import { retype } from '@/core/scan/retype';
import { installNodeEnv } from './node-env';
import { apart, DPI, H, shoot, snap, swap, W, words, type Line } from './snapped';

beforeAll(installNodeEnv);

const sheetOf = (name: string): Line[] => [
  ['Договор поставки', 150, 60, 15, 'Serif-Bold'],
  ['Общество в лице директора Петровой Анны Сергеевны,', 50, 100],
  [`действующей на основании Устава, и ${name} Михаил`, 50, 114],
  ['заключили настоящий договор о следующем.', 50, 128],
];

/** Несколько страниц на одном листе: каждая лежит на нём отдельной формой */
const onSheet = async (file: PdfFile, perSheet: number): Promise<PdfFile> => {
  const [{ bytes }] = await nup(file, { perSheet, paper: 'A3', orientation: 'landscape', gap: 0, margin: 0, border: false, order: 'rows' });
  return { name: 'x', bytes };
};
/** Лист, на котором страница файла стоит одной формой с такой матрицей. place — где ещё она стоит. */
const framed = async (file: PdfFile, mat: number[], ...place: { x: number; y: number }[]): Promise<PdfFile> => {
  const doc = await newPdf();
  const [form] = await doc.embedPages([(await loadPdf(file)).getPage(0)], [{ left: 0, bottom: 0, right: W, top: H }], [mat] as never);
  const page = doc.addPage([700, 720]);
  for (const at of place) page.drawPage(form, { ...at, xScale: 1.6, yScale: 1.6 } as never);
  return { name: 'x', bytes: await savePdf(doc) };
};
const changed = async (file: PdfFile, work: (doc: Awaited<ReturnType<typeof loadPdf>>) => unknown): Promise<PdfFile> => {
  const doc = await loadPdf(file);
  await work(doc);
  return { name: 'x', bytes: await savePdf(doc) };
};

/** Форма повёрнута своей матрицей, а пометка листа ставит его обратно */
const turned = async (file: PdfFile) => changed(await framed(file, [0, 0.9, -0.9, 0, 330, 20], { x: 40, y: 10 }), (doc) => doc.getPage(0).setRotation(degrees(90)));

/** Листы, где снимок и его слой лежат внутри одной формы: так складывает страницы и Listo, и другие программы */
const WAYS: Record<string, (file: PdfFile) => Promise<PdfFile>> = {
  'две страницы на листе': async (file) => onSheet(await changed(file, async (doc) => doc.addPage((await doc.copyPages(await loadPdf(await snap([['Другой лист', 100, 100]])), [0]))[0])), 2),
  'форма в форме, и ещё в одной': async (file) => onSheet(await onSheet(await onSheet(file, 2), 2), 1),
  'форма со своей матрицей на повёрнутом листе': turned,
  'повёрнутый лист на общем листе': async (file) => onSheet(await turned(file), 2),
};

const read = (bytes: Uint8Array) => withPdfium({ name: 'x', bytes }, (d) => d.text(0).split(/\s+/).filter(Boolean).join(' '));
const images = (bytes: Uint8Array) => withPdfium({ name: 'x', bytes }, (d) => d.images(0));
/** Место на листе, которое эти слова занимали до правки и занимают после неё, с полями */
const area = async (files: Uint8Array[], names: string[]): Promise<Box> => {
  const list = (await Promise.all(files.map(words))).flat().filter((w) => names.includes(w.text));
  const [x, y] = [Math.min(...list.map((w) => w.x)) - 9, Math.min(...list.map((w) => w.y)) - 9];
  return { x, y, w: Math.max(...list.map((w) => w.x + w.w)) + 9 - x, h: Math.max(...list.map((w) => w.y + w.h)) + 9 - y };
};
/** Сколько точек изменилось внутри рамки и сколько снаружи */
const spots = (a: Raster, b: Raster, box: Box, k = DPI / 72): [inside: number, outside: number] => {
  const n: [number, number] = [0, 0];
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
    const i = (y * a.width + x) * 4;
    if (Math.abs(a.data[i] - b.data[i]) > 3) n[x > box.x * k && x < (box.x + box.w) * k && y > box.y * k && y < (box.y + box.h) * k ? 0 : 1]++;
  }
  return n;
};

const NAMES = ['Кравцов', 'Орловский', 'Михаил'];
const NOWHERE: Box = { x: 0, y: 0, w: 0, h: 0 };

describe('снимок и его слой лежат в одной форме', () => {
  it.each(Object.keys(WAYS))('%s: меняется только строка с новым словом', async (way) => {
    const file = await WAYS[way](await snap(sheetOf('Кравцов')));
    const out = await swap(file, 'Кравцов', 'Орловский');
    // Снимки остаются теми же картинками, поверх них ничего не ложится
    expect(await images(out)).toEqual(await images(file.bytes));
    expect(out.length).toBeLessThan(file.bytes.length * 1.1 + 4000);
    const [before, after, truth] = await Promise.all([file.bytes, out, (await WAYS[way](await snap(sheetOf('Орловский')))).bytes].map((b) => shoot(b)));
    const line = await area([file.bytes, out], NAMES);
    const [inside, outside] = spots(before, after, line);
    expect(inside).toBeGreaterThan(500);
    expect(outside).toBe(0);
    expect(apart(after, truth, line) / apart(before, truth, line)).toBeLessThan(0.42);
    expect(await read(out)).toBe((await read(file.bytes)).replace('Кравцов', 'Орловский'));
  });

  it('видимый текст и линии той же формы остаются как были', async () => {
    const file = await onSheet(await changed(await snap(sheetOf('Кравцов')), async (doc) => {
      const page = doc.getPage(0);
      page.drawText('Входящий 215', { x: 250, y: H - 80, size: 12, font: await new FontBook(doc).file('LiberationSans-Regular.ttf'), color: rgb(0.1, 0.2, 0.7) });
      page.drawRectangle({ x: 240, y: H - 92, width: 100, height: 28, borderWidth: 1.5, borderColor: rgb(0.1, 0.2, 0.7) });
    }), 2);
    const out = await swap(file, 'Кравцов', 'Орловский');
    expect(spots(await shoot(file.bytes), await shoot(out), await area([file.bytes, out], NAMES))[1]).toBe(0);
    expect(await read(out)).toBe((await read(file.bytes)).replace('Кравцов', 'Орловский'));
  });

  it('перевод листа, где над снимком той же формы есть видимая надпись', async () => {
    const [file] = await headerFooter(await snap(sheetOf('Кравцов')), { tl: 'Входящий документ', margin: 8, size: 10, color: '#1a2a9c', line: false } as never);
    const sheet = await onSheet(file, 2);
    const { units } = await translatePlan(sheet, {}, silentCtx);
    const texts = units.map((u) => (u.cover ? (u.html!.includes('Договор') ? 'Supply contract' : 'The company represented by its director concluded this contract.') : 'Incoming paper'));
    expect(texts.sort()).toEqual(['Incoming paper', 'Supply contract', 'The company represented by its director concluded this contract.']);
    const { bytes } = await applyTranslation(sheet, { units, texts: units.map((u) => (u.cover ? (u.html!.includes('Договор') ? 'Supply contract' : 'The company represented by its director concluded this contract.') : 'Incoming paper')), lang: 'en' }, silentCtx);
    expect((await checkPdf(bytes)).ok).toBe(true);
    expect((await read(bytes)).split(' ').sort().join(' ')).toBe('Incoming Supply The by company concluded contract contract. director its paper represented this');
  });

  it('если снимок после замены слов изменился ещё раз, новые слова ложатся поверх него', async () => {
    const file = await onSheet(await snap(sheetOf('Кравцов')), 1);
    const { scan, box } = await withPdfium(file, async (d) => {
      const all = pageWords(d.glyphs(0));
      const word = all.find((w) => w.text === 'Кравцов')!;
      const { x, y, w, h } = all.find((v) => v.text === 'Договор')!;
      return { scan: await (await retype(d, 0, [word]))(new Map([[word, 'Орловский']])), box: { x, y, w, h } };
    });
    const doc = await loadPdf(file);
    await rework(doc, [0], async (d, at) => {
      await d.erase(at, { scan });
      d.redact(at, [box]);
      return true;
    });
    const out = await savePdf(doc);
    expect((await images(out)).length).toBeGreaterThan(1);
    expect(await read(out)).toBe((await read(file.bytes)).replace('Кравцов', 'Орловский').replace('Договор ', ''));
  });

  it('видимая надпись над снимком той же формы стирается, а снимок под ней цел', async () => {
    const clean = await snap(sheetOf('Кравцов'));
    const over = await changed(clean, async (doc) => doc.getPage(0).drawText('Входящий 215', { x: 60, y: H - 100, size: 14, font: await new FontBook(doc).file('LiberationSans-Regular.ttf') }));
    const [was, plain] = [await onSheet(over, 2), await onSheet(clean, 2)];
    const text = (await words(was.bytes)).filter((w) => !w.hidden).map(({ x, y, w, h }) => ({ x, y, w, h }));
    expect(text).toHaveLength(2);
    const out = await bake(was, { objects: [], erase: { 0: { text } }, assets: {} }, silentCtx);
    expect((await words(out)).filter((w) => !w.hidden)).toEqual([]);
    expect(await images(out)).toEqual(await images(was.bytes));
    expect(spots(await shoot(plain.bytes), await shoot(out), NOWHERE)[1]).toBe(0);
    expect(out.length).toBeLessThan(was.bytes.length + 4000);
  });

  it('правки подряд ложатся в тот же снимок', async () => {
    const file = await turned(await snap(sheetOf('Кравцов')));
    const once = await swap(file, 'Кравцов', 'Орловский');
    const twice = await swap({ name: 'x', bytes: once }, 'договор', 'контракт');
    expect(await images(twice)).toEqual(await images(file.bytes));
    expect(spots(await shoot(once), await shoot(twice), await area([once, twice], ['договор', 'контракт', 'следующем.']))[1]).toBe(0);
    expect(await read(twice)).toBe((await read(file.bytes)).replace('Кравцов', 'Орловский').replace('договор', 'контракт'));
  });

  it('на экране то же, что будет в файле, а сам документ прежний', async () => {
    const file = await WAYS['форма в форме, и ещё в одной'](await snap(sheetOf('Кравцов')));
    const out = await swap(file, 'Кравцов', 'Орловский');
    await withPdfium(file, async (d) => {
      const word = pageWords(d.glyphs(0)).find((w) => w.text === 'Кравцов')!;
      const scan = await (await retype(d, 0, [word]))(new Map([[word, 'Орловский']]));
      const plain = d.render(0, 2);
      expect(spots(await d.view(0, 2, { erase: { scan } }), await shoot(out, 2), NOWHERE)[1]).toBe(0);
      expect(spots(d.render(0, 2), plain, NOWHERE)[1]).toBe(0);
    });
  });

  it('у букв слоя нет ширины: слова всё равно не пропадают', async () => {
    const file = await onSheet(await changed(await snap([['Снимок', 50, 60]], { rename: { Снимок: '' } }), async (doc) => {
      const { Font, Contents } = doc.getPage(0).node.normalizedEntries();
      Font.set(PDFName.of('Thin'), doc.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', FirstChar: 32, LastChar: 126, Widths: Array.from({ length: 95 }, () => 0) }));
      (Contents as PDFArray).push(doc.context.register(doc.context.flateStream('BT 3 Tr /Thin 10 Tf 50 200 Td (A) Tj 30 0 Td (B) Tj ET')));
    }), 2);
    const { x, y, w, h, by, size } = (await words(file.bytes)).find((v) => v.text === 'A')!;
    const scan = [{ x, y, w: 0, h: 0, word: { x, y, w, h }, layer: { text: 'C', x, y, w, h, by, size } }];
    const out = await bake(file, { objects: [], erase: { 0: { scan } }, assets: {} }, silentCtx);
    expect(await images(out)).toEqual(await images(file.bytes));
    expect((await read(out)).split(' ').sort()).toEqual(['B', 'C']);
  });

  it('форма стоит на листе дважды, а меняется только там, где правили', async () => {
    const file = await framed(await snap(sheetOf('Кравцов')), [0.9, 0, 0, 0.9, 5, 5], { x: 20, y: 0 }, { x: 20, y: 300 });
    const scan = await withPdfium(file, async (d) => {
      const word = pageWords(d.glyphs(0)).filter((w) => w.text === 'Кравцов').at(-1)!;
      return (await retype(d, 0, [word]))(new Map([[word, 'Орловский']]));
    });
    const out = await bake(file, { objects: [], erase: { 0: { scan } }, assets: {} }, silentCtx);
    const [first, second] = (await words(file.bytes)).filter((w) => w.text === 'Кравцов');
    const [left] = (await words(out)).filter((w) => w.text === 'Кравцов');
    expect(await read(out)).toMatch(/^(?!.*Орловский.*Кравцов).*Кравцов Михаил.*Орловский Михаил/);
    expect([left.x, left.by]).toEqual([expect.closeTo(first.x, 1), expect.closeTo(first.by, 1)]);
    const [inside, outside] = spots(await shoot(file.bytes), await shoot(out), { x: second.x - 9, y: second.y - 9, w: 260, h: second.h + 18 });
    expect(inside).toBeGreaterThan(500);
    expect(outside).toBe(0);
  });
});
