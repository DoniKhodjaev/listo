import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDict, PDFName, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { silentCtx as ctx, type OutFile, type PdfFile } from '@/core/env';
import { loadPdf, savePdf } from '@/core/doc';
import { readLinks } from '@/core/outline';
import { checkPdf } from '@/core/qpdf';
import { compose, interleave } from '@/core/ops/compose';
import * as deco from '@/core/ops/decorate';
import * as org from '@/core/ops/organize';
import { compress } from '@/core/ops/optimize';
import { installNodeEnv } from './node-env';
import { darkness, makePdf } from './fixtures';

beforeAll(installNodeEnv);

const N = (s: string) => PDFName.of(s);
const open = (bytes: Uint8Array) => loadPdf({ name: 'x', bytes });
const rows = (s: string) => new TextEncoder().encode(s);
const joinOpts = { bookmarks: true, padOdd: false };
const only = ([f]: OutFile[]) => f.bytes;

/** Пять ссылок с первой страницы: напрямую, по имени в дереве, по имени в словаре, действием по имени и действием напрямую */
const linked = (name: string, pages: number) => makePdf({
  name, pages, text: (i) => [`${name} ${i + 1}`],
  draw: (doc: PDFDocument) => {
    const { context, catalog } = doc;
    const list = doc.getPages();
    const names = list.flatMap((p, i) => [PDFString.of(`sec.${i}`), context.obj([p.ref, 'XYZ', 0, 700, 0] as never)]);
    catalog.set(N('Names'), context.obj({ Dests: context.register(context.obj({ Names: names } as never)) } as never));
    catalog.set(N('Dests'), context.obj(Object.fromEntries(list.map((p, i) => [`old${i}`, { D: [p.ref, 'Fit'] }])) as never));
    const link = (x: number, extra: object) => context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x, 600, x + 30, 620], Border: [0, 0, 1], ...extra } as never));
    list[0].node.set(N('Annots'), context.obj([
      link(60, { Dest: [list[2].ref, 'Fit'] }), link(100, { Dest: PDFString.of('sec.2') }), link(140, { Dest: N('old2') }),
      link(180, { A: { S: 'GoTo', D: PDFString.of('sec.1') } }), link(220, { A: { S: 'GoTo', D: [list[1].ref, 'Fit'] } }),
    ] as never));
  },
});

describe('ссылки внутри документа', () => {
  const links = async (bytes: Uint8Array) => readLinks(await open(bytes)).map((l) => `${l.page}→${l.target}`).join(' ');

  it('у каждого файла ведут на свои страницы, хотя имена у них одинаковые', async () => {
    const [a, b] = [await linked('А.pdf', 3), await linked('Б.pdf', 4)];
    expect(await links(only(await org.merge([a, b], joinOpts, ctx)))).toBe('0→2 0→2 0→2 0→1 0→1 3→5 3→5 3→5 3→4 3→4');
    expect(await links(only(await interleave([a, b], { reverseSecond: false })))).toBe('0→4 0→4 0→4 0→2 0→2 1→5 1→5 1→5 1→3 1→3');
    const board = await compose([a, b], { name: 'x.pdf', pages: [{ file: 1, page: 0 }, { file: 1, page: 2 }, { file: 0, page: 0 }, { file: 0, page: 1 }, { file: 0, page: 2 }] });
    // Второй страницы «Б» на столе нет, и две её ссылки ведут в никуда
    expect(await links(only(board))).toBe('0→1 0→1 0→1 2→4 2→4 2→4 2→3 2→3');
  });

  it('остаются после разрезания, извлечения и перестановки', async () => {
    const b = await linked('Б.pdf', 4);
    expect(await links(only(await org.split(b, { mode: 'ranges', ranges: '1-3,4' }, ctx)))).toBe('0→2 0→2 0→2 0→1 0→1');
    expect(await links(only(await org.split(b, { mode: 'every', every: 3 }, ctx)))).toBe('0→2 0→2 0→2 0→1 0→1');
    expect(await links(only(await org.extractPages(b, { pages: '1,3' })))).toBe('0→1 0→1 0→1');
    expect(await links(only(await org.reorder(b, { mode: 'reverse' })))).toBe('3→1 3→1 3→1 3→2 3→2');
  });

  it('страница, ставшая картинкой, остаётся целью ссылок с других страниц', async () => {
    const a = await linked('А.pdf', 3);
    const [r] = await deco.rasterize(a, { dpi: 72, look: 'gray', quality: 0.7, keepText: false, pages: '2-3' }, ctx);
    expect(await links(r.bytes)).toBe('0→2 0→2 0→2 0→1 0→1');
  });
});

describe('вложения', () => {
  const withFile = async (name: string, inside: string, text: string): Promise<PdfFile> => {
    const [r] = await deco.attach(await makePdf({ name, pages: 2 }), { files: [{ name: inside, bytes: rows(text) }] });
    return { name, bytes: r.bytes };
  };
  const names = async (bytes: Uint8Array) => (await deco.extractAttachments({ name: 'x', bytes }).catch(() => [])).map((f) => `${f.name}: ${new TextDecoder().decode(f.bytes)}`);

  it('переезжают из всех файлов, а одноимённые получают номер', async () => {
    const files = [await withFile('А.pdf', 'акт.csv', '1'), await withFile('Б.pdf', 'акт.csv', '2'), await withFile('В.pdf', 'б.csv', '3')];
    const [r] = await org.merge(files, joinOpts, ctx);
    expect(await names(r.bytes)).toEqual(['акт (2).csv: 2', 'акт.csv: 1', 'б.csv: 3']);
    expect((await checkPdf(r.bytes)).ok).toBe(true);
    // Лист из второго файла повторён дважды, а вложение одно
    const [twice] = await compose(files.slice(0, 2), { name: 'x.pdf', pages: [{ file: 0, page: 0 }, { file: 1, page: 0 }, { file: 1, page: 0 }] });
    expect(await names(twice.bytes)).toEqual(['акт (2).csv: 2', 'акт.csv: 1']);
  });

  it('не уходят с куском документа и остаются в самом документе', async () => {
    const a = await withFile('А.pdf', 'акт.csv', '1');
    for (const r of [org.extractPages(a, { pages: '1' }), org.split(a, { mode: 'ranges', ranges: '1,2' }, ctx), org.split(a, { mode: 'every', every: 1 }, ctx), compose([a], { name: 'x.pdf', pages: [{ file: 0, page: 1 }], fresh: true })]) {
      const bytes = only(await r);
      expect(await names(bytes)).toEqual([]);
      expect(new TextDecoder('latin1').decode(bytes)).not.toContain('EmbeddedFile');
    }
    for (const r of [org.deletePages(a, { pages: '2' }), org.reorder(a, { mode: 'reverse' }), compose([a], { name: 'x.pdf', pages: [{ file: 0, page: 1 }] })]) expect(await names(only(await r))).toEqual(['акт.csv: 1']);
  });

  it('читаются без свойств и из-под скрепки на странице', async () => {
    const doc = await open((await makePdf({ pages: 1 })).bytes);
    const { context } = doc;
    const spec = (name: string, text: string) => context.register(context.obj({ Type: 'Filespec', F: PDFString.of(name), EF: { F: context.register(context.stream(text, { Type: 'EmbeddedFile' })) } } as never));
    const leaf = context.register(context.obj({ Names: [PDFString.of('a'), spec('a.txt', 'one')] } as never));
    doc.catalog.set(N('Names'), context.obj({ EmbeddedFiles: { Kids: [leaf] } } as never));
    doc.getPage(0).node.set(N('Annots'), context.obj([{ Type: 'Annot', Subtype: 'FileAttachment', Rect: [10, 10, 30, 30], FS: spec('b.txt', 'two') }] as never));
    const bytes = await savePdf(doc);
    expect(await names(bytes)).toEqual(['a.txt: one', 'b.txt: two']);
    // Новое вложение встаёт рядом со старым, хотя список был в два этажа
    const [more] = await deco.attach({ name: 'x.pdf', bytes }, { files: [{ name: 'a.txt', bytes: rows('three') }] });
    expect((await names(more.bytes)).sort()).toEqual(['a (2).txt: three', 'a.txt: one', 'b.txt: two']);
  });
});

/** Верх листа закрашен видимым слоем, низ скрытым */
export const layered = (name = 'Слои.pdf', pages = 2) => makePdf({
  name, pages,
  draw: (doc: PDFDocument) => {
    const { context, catalog } = doc;
    const [off, on] = ['Скрытый', 'Видимый'].map((n) => context.register(context.obj({ Type: 'OCG', Name: PDFString.of(n) } as never)));
    catalog.set(N('OCProperties'), context.obj({ OCGs: [off, on], D: { ON: [on], OFF: [off], Order: [off, on] } } as never));
    for (const p of doc.getPages()) {
      p.node.set(N('Resources'), context.obj({ Properties: { L0: off, L1: on } } as never));
      p.node.set(N('Contents'), context.register(context.stream('/OC /L0 BDC 0 g 0 0 595 420 re f EMC /OC /L1 BDC 0 g 0 420 595 422 re f EMC')));
    }
  },
});

describe('слои', () => {
  const other = () => makePdf({ name: 'Обычный.pdf', pages: 2, text: () => ['.'] });
  const see = async (bytes: Uint8Array, page: number) => [await darkness(bytes, page, 0.2, 0.1, 0.6, 0.3), await darkness(bytes, page, 0.2, 0.6, 0.6, 0.3)].map((v) => (v > 0.4 ? 1 : v > 0.02 ? 0.5 : 0)).join(' ');
  const CASES: [string, (f: PdfFile, g: PdfFile) => Promise<OutFile[]>, number][] = [
    ['склейка, слои во втором файле', (f, g) => org.merge([g, f], joinOpts, ctx), 2],
    ['склейка двух файлов со слоями', (f) => org.merge([f, { ...f, name: 'Другой.pdf' }], joinOpts, ctx), 2],
    ['по очереди', (f, g) => interleave([g, f], { reverseSecond: false }), 1],
    ['доска', (f, g) => compose([g, f], { name: 'x.pdf', pages: [{ file: 0, page: 0 }, { file: 1, page: 0 }] }), 1],
    ['разрезание по одной', (f) => org.split(f, { mode: 'every', every: 1 }, ctx), 0],
    ['разрезание диапазонами', (f) => org.split(f, { mode: 'ranges', ranges: '1,2' }, ctx), 0],
    ['извлечение по одной', (f) => org.extractPages(f, { pages: '1-2', separate: true }), 0],
    ['наложение', (f, g) => deco.overlay(g, { layer: f, mode: 'over', blend: 'normal', opacity: 1, repeat: 'loop', fit: 'fit' }), 0],
    ['листовка', (f) => org.nup(f, { perSheet: 1, paper: 'source', orientation: 'portrait', gap: 0, margin: 0, border: false } as never), 0],
    ['соседняя страница картинкой', (f) => deco.rasterize(f, { dpi: 72, look: 'color', quality: 0.8, keepText: false, pages: '2' }, ctx), 0],
    ['сжатие', (f) => compress(f, { mode: 'balanced' } as never, ctx), 0],
  ];

  it.each(CASES)('скрытое остаётся скрытым: %s', async (_, run, page) => {
    const [r] = await run(await layered(), await other());
    expect(await see(r.bytes, page)).toBe('1 0');
    expect((await checkPdf(r.bytes)).ok).toBe(true);
  });

  it('списки слоёв двух файлов складываются', async () => {
    const f = await layered();
    const doc = await open(only(await org.merge([f, f, await other()], joinOpts, ctx)));
    const props = doc.catalog.lookup(N('OCProperties'), PDFDict);
    const size = (o: PDFObject | undefined) => (o as unknown as { size(): number }).size();
    expect(size(props.lookup(N('OCGs')))).toBe(4);
    expect(size(props.lookup(N('D'), PDFDict).lookup(N('OFF')))).toBe(2);
    expect(doc.getPages().every((p) => !p.node.has(N('OttiskBag')))).toBe(true);
  });
});
