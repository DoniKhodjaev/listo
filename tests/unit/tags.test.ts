import { beforeAll, describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { silentCtx as ctx, type PdfFile } from '@/core/env';
import { loadPdf, savePdf } from '@/core/doc';
import { readOutline, writeOutline, type OutlineNode } from '@/core/outline';
import { checkPdf } from '@/core/qpdf';
import { withPdfium } from '@/core/pdfium';
import { compose, interleave } from '@/core/ops/compose';
import { deletePages, extractPages, merge, reorder, rotatePages, split } from '@/core/ops/organize';
import { compress, linearize, repair } from '@/core/ops/optimize';
import { installNodeEnv } from './node-env';
import { makePdf } from './fixtures';

beforeAll(installNodeEnv);

const N = (s: string) => PDFName.of(s);
const open = (bytes: Uint8Array) => loadPdf({ name: 'x', bytes });
const pagesOf = (bytes: Uint8Array) => withPdfium({ name: 'x', bytes }, (d) => d.pageCount);
const elements = (doc: PDFDocument) => doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && String(o.get(N('Type'))) === '/StructElem').map(([, o]) => o as PDFDict);

/** Как пишет браузер: у страницы раздел с заголовком и абзацем, закладка ведёт и на страницу, и на элемент разметки */
const tagged = (pages: number, name = 'с разметкой.pdf'): Promise<PdfFile> => makePdf({
  name,
  pages,
  outline: Array.from({ length: pages }, (_, i): OutlineNode => ({ title: `Глава ${i + 1}`, page: i, children: [] })),
  draw: (doc) => {
    const { context, catalog } = doc;
    const root = context.nextRef();
    const body = context.nextRef();
    const nums: PDFObject[] = [];
    const ids: PDFObject[] = [];
    const heads: PDFRef[] = [];
    const sections = doc.getPages().map((page, i) => {
      const [section, head, text] = [context.nextRef(), context.nextRef(), context.nextRef()];
      const id = PDFString.of(`h${String(i).padStart(3, '0')}`);
      context.assign(head, context.obj({ Type: 'StructElem', S: 'H1', P: section, Pg: page.ref, K: 0, ID: id } as never));
      context.assign(text, context.obj({ Type: 'StructElem', S: 'P', P: section, K: [{ Type: 'MCR', Pg: page.ref, MCID: 1 }] } as never));
      context.assign(section, context.obj({ Type: 'StructElem', S: 'Sect', P: body, K: [head, text] } as never));
      page.node.set(N('StructParents'), PDFNumber.of(i));
      nums.push(PDFNumber.of(i), context.register(context.obj([head, text] as never)));
      ids.push(id, head);
      heads.push(head);
      return section;
    });
    context.assign(body, context.obj({ Type: 'StructElem', S: 'Document', P: root, K: sections } as never));
    const half = nums.length / 2 + (nums.length / 2) % 2;
    const kids = [nums.slice(0, half), nums.slice(half)].filter((x) => x.length).map((Nums) => context.register(context.obj({ Nums } as never)));
    context.assign(root, context.obj({ Type: 'StructTreeRoot', K: body, ParentTree: { Kids: kids }, IDTree: { Names: ids }, ParentTreeNextKey: pages } as never));
    catalog.set(N('StructTreeRoot'), root);
    catalog.set(N('MarkInfo'), context.obj({ Marked: true }));
    let item = catalog.lookup(N('Outlines'), PDFDict).get(N('First'));
    for (let i = 0; item; i++) {
      const d = context.lookup(item, PDFDict);
      d.set(N('SE'), heads[i]);
      item = d.get(N('Next'));
    }
  },
});

/** Сколько страниц описано деревом, и сходятся ли указатели с элементами */
function tree(doc: PDFDocument) {
  const root = doc.catalog.lookup(N('StructTreeRoot'), PDFDict);
  const nums = (root.lookup(N('ParentTree'), PDFDict).lookup(N('Nums'), PDFArray)).asArray();
  const names = (root.lookup(N('IDTree'), PDFDict).lookup(N('Names'), PDFArray)).asArray();
  const live = new Set(doc.getPages().map((p) => p.ref));
  const owners = elements(doc).map((e) => e.get(N('Pg'))).filter((r): r is PDFRef => r instanceof PDFRef);
  return {
    elements: elements(doc).length,
    pages: nums.length / 2,
    ids: names.length / 2,
    alive: owners.every((r) => live.has(r)) && [...nums, ...names].every((r) => !(r instanceof PDFRef) || !!doc.context.lookup(r)),
    keys: doc.getPages().every((p) => nums.some((k) => k === p.node.get(N('StructParents')) || String(k) === String(p.node.get(N('StructParents'))))),
  };
}

describe('разметка для чтения с экрана', () => {
  it('остаётся у выбранных страниц, а чужая уходит', async () => {
    const [r] = await extractPages(await tagged(12), { pages: '2, 7-8' });
    const doc = await open(r.bytes);
    expect(tree(doc)).toEqual({ elements: 1 + 3 * 3, pages: 3, ids: 3, alive: true, keys: true });
    expect(readOutline(doc).map((n) => n.title)).toEqual(['Глава 2', 'Глава 7', 'Глава 8']);
    expect((await checkPdf(r.bytes)).ok).toBe(true);
  });

  it('одна страница из двенадцати, удаление и перестановка', async () => {
    const f = await tagged(12);
    expect(tree(await open((await extractPages(f, { pages: '12' }))[0].bytes))).toEqual({ elements: 4, pages: 1, ids: 1, alive: true, keys: true });
    expect(tree(await open((await deletePages(f, { pages: '1-2' }))[0].bytes))).toEqual({ elements: 31, pages: 10, ids: 10, alive: true, keys: true });
    const back = await open((await reorder(f, { mode: 'reverse' }))[0].bytes);
    expect(elements(back)).toHaveLength(37);
  });

  it('не тянется за кусками', async () => {
    const f = await tagged(9);
    for (const o of [{ mode: 'every', every: 4 }, { mode: 'ranges', ranges: '1-2, 5-9' }, { mode: 'bookmarks' }] as const) {
      const parts = await split(f, o, ctx);
      expect(parts.length, o.mode).toBeGreaterThan(1);
      for (const p of parts) {
        const doc = await open(p.bytes);
        expect(elements(doc), o.mode).toHaveLength(0);
        expect(doc.catalog.has(N('MarkInfo')), o.mode).toBe(false);
        expect(readOutline(doc).map((n) => n.page), o.mode).toEqual(doc.getPages().map((_, i) => i));
      }
    }
  });

  it('из нескольких файлов не складывается и потому убирается', async () => {
    const [a, b] = [await tagged(3, 'а.pdf'), await tagged(3, 'б.pdf')];
    const sets = [
      await merge([a, b], { bookmarks: true, padOdd: true }, ctx),
      await merge([a, b], { bookmarks: false, padOdd: false }, ctx),
      await interleave([a, b], { reverseSecond: false }),
      await compose([a, b], { name: 'сборка.pdf', pages: [{ file: 0, page: 1 }, { file: 1, page: 2 }] }),
    ];
    for (const [r] of sets) expect(elements(await open(r.bytes))).toHaveLength(0);
    // Закладки обоих файлов на месте, даже если общую на файл не просили
    expect(readOutline(await open(sets[1][0].bytes)).map((n) => `${n.title}:${n.page}`)).toEqual(['Глава 1:0', 'Глава 2:1', 'Глава 3:2', 'Глава 1:3', 'Глава 2:4', 'Глава 3:5']);
    const [one] = await compose([a], { name: 'сборка.pdf', pages: [{ file: 0, page: 2 }, {}, { file: 0, page: 0 }] });
    const doc = await open(one.bytes);
    expect(elements(doc)).toHaveLength(7);
    expect(doc.getPageCount()).toBe(3);
  });
});

describe('что попадает в сохранённый файл', () => {
  it('лишние объекты уходят, длинные цепочки остаются целыми', async () => {
    const f = await makePdf({
      pages: 2,
      draw: (doc) => {
        doc.context.register(doc.context.stream('тайна из прошлой версии'.repeat(400)));
        writeOutline(doc, Array.from({ length: 20_000 }, (_, i) => ({ title: `Строка ${i}`, page: i % 2, children: [] })));
      },
    });
    const doc = await open(f.bytes);
    expect(readOutline(doc)).toHaveLength(20_000);
    const before = doc.context.enumerateIndirectObjects().length;
    writeOutline(doc, [{ title: 'Одна', page: 1, children: [] }]);
    const after = await open(await savePdf(doc));
    expect(before - after.context.enumerateIndirectObjects().length).toBeGreaterThan(19_990);
    expect(readOutline(after).map((n) => n.title)).toEqual(['Одна']);
    expect(await pagesOf(await savePdf(after))).toBe(2);
  });

  it('файл, помеченный как PDF/A-1, сохраняется без сжатых потоков объектов', async () => {
    const xmp = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>1</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
    const f = await makePdf({ name: 'архив.pdf', pages: 4, draw: (doc) => doc.catalog.set(N('Metadata'), doc.context.register(doc.context.stream(xmp, { Type: 'Metadata', Subtype: 'XML' }))) });
    const plainText = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
    expect(plainText(f.bytes)).not.toMatch(/\/ObjStm|\/XRef/);
    const all = [
      ...await merge([f, f], { bookmarks: true, padOdd: false }, ctx),
      ...await extractPages(f, { pages: '2-3' }),
      ...await deletePages(f, { pages: '1' }),
      ...await rotatePages(f, { angle: 90, pages: '' } as never),
      ...await split(f, { mode: 'ranges', ranges: '1-2, 3-4' }, ctx),
      ...await compose([f], { name: 'сборка.pdf', pages: [{ file: 0, page: 3, turn: 90 }] }),
      ...await repair(f),
      ...await linearize(f),
      ...await compress(f, { mode: 'balanced' } as never, ctx),
    ];
    for (const r of all) {
      expect((await checkPdf(r.bytes)).ok, r.name).toBe(true);
      expect(plainText(r.bytes), r.name).toContain('pdfaid:part>1');
      expect(plainText(r.bytes), r.name).not.toMatch(/\/ObjStm|\/XRef/);
    }
  });
});

describe('разрезание по размеру', () => {
  const noise = (n: number, seed: number) => {
    const out = new Uint8Array(n);
    let x = seed * 7919 + 1;
    for (let i = 0; i < n; i++) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      out[i] = x;
    }
    return out;
  };
  const picture = (doc: PDFDocument, kb: number, seed: number) => doc.context.register(doc.context.stream(noise(kb * 1024, seed), { Type: 'XObject', Subtype: 'Image', Width: 1024, Height: kb, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }));
  const put = (doc: PDFDocument, index: number, names: string[]) => {
    const page = doc.getPage(index);
    page.node.set(N('Contents'), doc.context.register(doc.context.stream(names.map((n) => `q 200 0 0 200 50 50 cm /${n} Do Q`).join('\n'))));
  };
  const MB = 1024 * 1024;

  it('общую подложку считает один раз и не выходит за предел', async () => {
    const f = await makePdf({
      pages: 12,
      draw: (doc) => {
        const shared = picture(doc, 300, 99);
        doc.getPages().forEach((page, i) => {
          page.node.set(N('Resources'), doc.context.obj({ XObject: { Back: shared, Own: picture(doc, 200, i) } } as never));
          put(doc, i, ['Back', 'Own']);
        });
      },
    });
    const parts = await split(f, { mode: 'size', sizeMb: 1 }, ctx);
    expect(await Promise.all(parts.map((p) => pagesOf(p.bytes)))).toEqual([3, 3, 3, 3]);
    for (const p of parts) expect(p.bytes.length).toBeLessThanOrEqual(MB);
  });

  it('общий список картинок не сбивает счёт', async () => {
    const f = await makePdf({
      pages: 12,
      draw: (doc) => {
        const all = doc.context.register(doc.context.obj({ XObject: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Im${i}`, picture(doc, 200, i)])) } as never));
        doc.getPages().forEach((page, i) => {
          page.node.set(N('Resources'), all);
          put(doc, i, [`Im${i}`]);
        });
      },
    });
    const parts = await split(f, { mode: 'size', sizeMb: 1 }, ctx);
    expect(await Promise.all(parts.map((p) => pagesOf(p.bytes)))).toEqual([5, 5, 2]);
    for (const p of parts) expect(p.bytes.length).toBeLessThanOrEqual(MB);
    // Одна страница больше предела всё равно выходит отдельным файлом
    expect(await split(f, { mode: 'size', sizeMb: 0.1 }, ctx)).toHaveLength(12);
  });
});
