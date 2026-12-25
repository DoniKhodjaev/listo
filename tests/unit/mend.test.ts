import { beforeAll, describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, type PDFObject } from '@cantoo/pdf-lib';
import { flaws, loadPdf, savePdf } from '@/core/doc';
import { silentCtx as ctx, type PdfFile } from '@/core/env';
import { withPdfium } from '@/core/pdfium';
import { fillForm, listFields } from '@/core/ops/forms';
import { flatten, pageNumbers, redact, setLayers } from '@/core/ops/decorate';
import { linearize, repair } from '@/core/ops/optimize';
import { deletePages, extractPages, merge, nup, resize, split } from '@/core/ops/organize';
import { protect, sanitize, unlock } from '@/core/ops/security';
import { stats } from '@/core/ops/text';
import { toPdfA } from '@/core/ops/archive';
import { toDocx } from '@/core/ops/convert-out';
import { toolById } from '@/tools/registry';
import { installNodeEnv } from './node-env';
import { makePdf } from './fixtures';

beforeAll(installNodeEnv);
const N = (s: string) => PDFName.of(s);

/** Анкета, ссылка, заметка и четыре подписанных листа */
const whole = (): Promise<PdfFile> => makePdf({
  pages: 4, size: [420, 595],
  draw: (doc) => {
    const form = doc.getForm();
    form.createTextField('ФИО').addToPage(doc.getPage(0), { x: 60, y: 300, width: 200, height: 24 });
    const city = form.createDropdown('Город');
    city.setOptions(['Тверь', 'Клин']);
    city.addToPage(doc.getPage(2), { x: 60, y: 260, width: 120, height: 20 });
    const add = (i: number, a: Record<string, unknown>) => doc.getPage(i).node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', ...a } as never)));
    add(1, { Subtype: 'Link', Rect: [60, 480, 160, 500], Dest: [doc.getPage(2).ref, 'Fit'] });
    add(1, { Subtype: 'Text', Rect: [300, 480, 320, 500], Contents: PDFHexString.fromText('Проверить') });
    doc.setTitle('Договор');
  },
});

const spoil = async (change: (doc: PDFDocument, page: PDFDict) => void): Promise<PdfFile> => {
  const doc = await PDFDocument.load((await whole()).bytes, { updateMetadata: false });
  change(doc, doc.getPage(1).node);
  return { name: 'битый.pdf', bytes: await doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false }) };
};
const texts = (f: { bytes: Uint8Array }) => withPdfium({ name: 'x', bytes: f.bytes }, (d) => Array.from({ length: d.pageCount }, (_, i) => /Страница \d/.exec(d.text(i))?.[0] ?? ''));
/** Стол чинит сам то, что не открывается для просмотра */
const onDesk = (f: PdfFile): Promise<PdfFile> => withPdfium(f, (d) => void d.pages()).then(() => f, async () => ({ ...f, bytes: (await repair(f))[0].bytes }));
const ALL = ['Страница 1', 'Страница 2', 'Страница 3', 'Страница 4'];

const field = (doc: PDFDocument, i: number) => (doc.catalog.lookup(N('AcroForm'), PDFDict).lookup(N('Fields'), PDFArray)).lookup(i, PDFDict);
const widget = (doc: PDFDocument) => doc.getPage(0).node.Annots()!.lookup(0, PDFDict);
const nowhere = PDFRef.of(9999);

const SPOILS: [string, (doc: PDFDocument, page: PDFDict) => void][] = [
  ['пометки не списком', (doc, p) => p.set(N('Annots'), doc.context.obj({}))],
  ['среди пометок пустота, число и ссылка в никуда', (_, p) => { for (const v of [PDFNull, PDFNumber.of(5), nowhere]) p.lookup(N('Annots'), PDFArray).push(v as PDFObject); }],
  ['рамка пометки из строк', (doc, p) => p.lookup(N('Annots'), PDFArray).lookup(0, PDFDict).set(N('Rect'), doc.context.obj([PDFString.of('a'), 1, 2, 3] as never))],
  ['ресурсы числом', (_, p) => p.lookup(N('Resources'), PDFDict).set(N('XObject'), PDFNumber.of(-1))],
  ['в содержимом лишнее', (doc, p) => { const was = p.get(N('Contents'))!; const l = was instanceof PDFRef && doc.context.lookup(was) instanceof PDFStream ? [was] : (doc.context.lookup(was) as PDFArray).asArray(); p.set(N('Contents'), doc.context.obj([nowhere, ...l, {}] as never)); }],
  ['лист не подписан', (_, p) => p.delete(N('Type'))],
  ['лист ссылается не на того родителя', (_, p) => p.set(N('Parent'), nowhere)],
  ['дерево страниц не подписано', (doc) => doc.catalog.lookup(N('Pages'), PDFDict).delete(N('Type'))],
  ['в дереве неверный счёт', (doc) => doc.catalog.lookup(N('Pages'), PDFDict).set(N('Count'), PDFNumber.of(-7))],
  ['каталог не подписан', (doc) => doc.catalog.delete(N('Type'))],
  ['каталог не знает, где страницы', (doc) => doc.catalog.set(N('Pages'), nowhere)],
  ['анкета именем', (doc) => doc.catalog.set(N('AcroForm'), N('Bad'))],
  ['поле без вида', (doc) => field(doc, 0).delete(N('FT'))],
  ['имя поля не текстом', (doc) => field(doc, 0).set(N('T'), N('Bad'))],
  ['дети поля числом', (doc) => field(doc, 0).set(N('Kids'), PDFNumber.of(0))],
  ['варианты ответа пустые', (doc) => field(doc, 1).set(N('Opt'), doc.context.obj([{}, []]))],
  ['поле внутри самого себя', (doc) => { const l = doc.catalog.lookup(N('AcroForm'), PDFDict).lookup(N('Fields'), PDFArray); field(doc, 0).set(N('Kids'), doc.context.obj([l.get(0)] as never)); }],
  ['у поля нет вида на экране', (doc) => widget(doc).set(N('AP'), doc.context.obj({}))],
  ['цвет рамки мимо шкалы', (doc) => widget(doc).set(N('MK'), doc.context.obj({ BC: [1e9, 0, 0], BG: 5 } as never))],
  ['название документа числом', (doc) => (doc.context.lookup(doc.context.trailerInfo.Info) as PDFDict).set(N('Title'), PDFNumber.of(1))],
  ['дата в чужой записи', (doc) => (doc.context.lookup(doc.context.trailerInfo.Info) as PDFDict).set(N('CreationDate'), PDFString.of('Thu Jan 01 12:00:00 2015'))],
];

const opts = (id: string) => toolById(id)!.defaults as never;
const TOOLS: [string, (f: PdfFile) => Promise<unknown>][] = [
  ['склейка', (f) => merge([f, f], { bookmarks: true, padOdd: false }, ctx)],
  ['листовка', (f) => nup(f, opts('nup'))],
  ['размер', (f) => resize(f, opts('resize'))],
  ['номера', (f) => pageNumbers(f, opts('page-numbers'))],
  ['впечатать', (f) => flatten(f)],
  ['скрытие', (f) => redact(f, { words: 'юридическую', black: true }, ctx)],
  ['слои', (f) => setLayers(f, { show: {}, burn: true })],
  ['очистка', (f) => sanitize(f, opts('sanitize'))],
  ['сведения', (f) => stats(f)],
  ['Word', (f) => toDocx(f, opts('to-word'), ctx)],
  ['PDF/A', (f) => toPdfA(f, { level: '2B' }, ctx)],
  ['поля', (f) => listFields(f)],
  ['анкета', (f) => fillForm(f, { values: { ФИО: 'Анна', Город: 'Клин' }, flatten: true })],
];

describe('порядок в повреждённом документе', () => {
  it('здоровый документ не меняется', async () => {
    expect(flaws(await loadPdf(await whole()))).toEqual({ fixed: 0, lost: 0, clear: true });
  });

  it.each(SPOILS)('%s: листы на месте, все инструменты работают', async (_, change) => {
    const spoiled = await spoil(change);
    expect(await texts({ bytes: await savePdf(await loadPdf(spoiled)) })).toEqual(ALL);
    const f = await onDesk(spoiled);
    const failed: string[] = [];
    for (const [name, run] of TOOLS) await run(f).catch((e: Error) => failed.push(`${name}: ${e.message}`));
    if (failed.length) throw new Error(failed.join('\n'));
  });

  it('поле, потерявшее рамку, находит её на странице', async () => {
    const f = await spoil((doc) => field(doc, 0).delete(N('Kids')));
    expect((await listFields(f)).find((x) => x.name === 'ФИО')?.places).toHaveLength(1);
  });

  it('на месте потерянного листа остаётся пустой, и номера не сдвигаются', async () => {
    const f = await spoil((doc) => doc.catalog.lookup(N('Pages'), PDFDict).lookup(N('Kids'), PDFArray).set(1, nowhere));
    const doc = await loadPdf(f);
    expect(flaws(doc).lost).toBe(1);
    expect(await texts({ bytes: await savePdf(doc) })).toEqual(['Страница 1', '', 'Страница 3', 'Страница 4']);
    expect(doc.getPage(1).getSize()).toEqual({ width: 420, height: 595 });
    const [r] = await repair(f);
    expect(r.warn).toContain('потеряно страниц: 1');
    expect(await texts(r)).toEqual(['Страница 1', '', 'Страница 3', 'Страница 4']);
  });

  it('потерянная ветка дерева собирается из листов, которые её помнят', async () => {
    const make = (change: (doc: PDFDocument, half: PDFRef[]) => void) => spoil((doc) => {
      const top = doc.catalog.lookup(N('Pages'), PDFDict);
      const kids = top.lookup(N('Kids'), PDFArray).asArray() as PDFRef[];
      const half = [kids.slice(0, 2), kids.slice(2)].map((l) => {
        const ref = doc.context.register(doc.context.obj({ Type: 'Pages', Kids: l, Count: 2, Parent: doc.catalog.get(N('Pages'))! as PDFRef } as never));
        for (const k of l) doc.context.lookup(k, PDFDict).set(N('Parent'), ref);
        return ref;
      });
      top.set(N('Kids'), doc.context.obj(half));
      change(doc, half);
    });
    const branch = await make((doc, half) => doc.context.delete(half[1]));
    const root = await make((doc, half) => {
      doc.context.delete(doc.catalog.get(N('Pages')) as PDFRef);
      doc.context.delete(half[1]);
    });
    for (const f of [branch, root]) expect(await texts((await repair(f))[0])).toEqual(ALL);
  });

  it('лист, записанный дважды, правится по отдельности', async () => {
    const f = await spoil((doc) => {
      const kids = doc.catalog.lookup(N('Pages'), PDFDict).lookup(N('Kids'), PDFArray);
      kids.set(1, kids.get(0));
    });
    const [r] = await pageNumbers(f, { ...(opts('page-numbers') as object), template: 'лист № {n}' } as never);
    expect(await texts(r)).toEqual(['Страница 1', 'Страница 1', 'Страница 3', 'Страница 4']);
    expect(await withPdfium({ name: 'x', bytes: r.bytes }, (d) => [0, 1].map((i) => d.text(i).match(/лист № \d/g)))).toEqual([['лист № 1'], ['лист № 2']]);
  });

  it('qpdf тоже получает починенный документ: страницы под своими номерами', async () => {
    const f = await spoil((doc) => doc.catalog.lookup(N('Pages'), PDFDict).lookup(N('Kids'), PDFArray).set(1, nowhere));
    const rest = ['Страница 1', '', 'Страница 3', 'Страница 4'];
    expect(await texts((await deletePages(f, { pages: '4' }))[0])).toEqual(rest.slice(0, 3));
    expect(await texts((await extractPages(f, { pages: '3-4' }))[0])).toEqual(rest.slice(2));
    expect((await Promise.all((await extractPages(f, { pages: '3-4', separate: true })).map(texts))).flat()).toEqual(rest.slice(2));
    expect(await texts((await merge([f, f], { bookmarks: false, padOdd: false }, ctx))[0])).toEqual([...rest, ...rest]);
    expect((await Promise.all((await split(f, { mode: 'every', every: 1 } as never, ctx)).map(texts))).flat()).toEqual(rest);
  });
});

describe('порча самих байтов', () => {
  const raw = async (pack = false) => (await PDFDocument.load((await whole()).bytes)).save({ useObjectStreams: pack, addDefaultPage: false, updateFieldAppearances: false });

  it.each([['обычный', false], ['сжатый', true]])('недокачанный файл, %s: уцелевшие листы на месте', async (_, pack) => {
    const b = await raw(pack);
    for (const part of [0.98, 0.9, 0.7]) {
      const f = { name: 'x.pdf', bytes: b.slice(0, Math.round(b.length * part)) };
      await expect(withPdfium(f, (d) => d.pages())).rejects.toThrow('повреждён');
      const [r] = await repair(f);
      expect((await texts(r)).length).toBeGreaterThan(0);
    }
    const [tail] = await repair({ name: 'x.pdf', bytes: b.slice(0, b.length - 40) });
    expect(await texts(tail)).toEqual(ALL);
  });

  it('пропало начало файла', async () => {
    const b = await raw();
    b.fill(0, 0, 60);
    expect(await texts((await repair({ name: 'x.pdf', bytes: b }))[0])).toEqual(ALL);
  });

  it('пересылка «как текст»: к каждому переводу строки добавлен ещё один знак', async () => {
    const out: number[] = [];
    for (const x of await raw()) out.push(...(x === 10 ? [13, 10] : [x]));
    const f = await onDesk({ name: 'x.pdf', bytes: new Uint8Array(out) });
    expect((await loadPdf(f)).getPageCount()).toBe(4);
    for (const [, run] of TOOLS) await run(f);
  });

  it('поток с поломкой читается до неё, а испорченный способ сжатия узнаётся', async () => {
    const src = await makePdf({ pages: 1, text: () => Array.from({ length: 20 }, (_, i) => `Строка ${i + 1} с разным текстом ${i * 7919}`) });
    const damaged = async (change: (s: PDFRawStream) => PDFRawStream): Promise<PdfFile> => {
      const doc = await PDFDocument.load(src.bytes);
      const { node } = doc.getPage(0);
      const list = node.Contents() instanceof PDFArray ? (node.Contents() as PDFArray).asArray() : [node.get(N('Contents'))!];
      const ref = list.find((r) => (doc.context.lookup(r) as PDFRawStream).contents.length > 200) as PDFRef;
      doc.context.assign(ref, change(doc.context.lookup(ref) as PDFRawStream));
      return { name: 'x.pdf', bytes: await doc.save({ useObjectStreams: false }) };
    };
    const torn = await damaged((s) => PDFRawStream.of(s.dict, s.contents.slice().fill(255, s.contents.length >> 1)));
    const alien = await damaged((s) => {
      s.dict.set(N('Filter'), N('FlSteDecode'));
      return s;
    });
    const read = (f: { bytes: Uint8Array }) => withPdfium({ name: 'x', bytes: f.bytes }, (d) => d.text(0));
    for (const [f, seen] of [[torn, 'Строка 2 '], [alien, 'Строка 20 ']] as const) {
      expect(await read({ bytes: await savePdf(await loadPdf(f)) })).toContain(seen);
      const [r] = await redact(f, { words: 'Строка 1 ', black: true }, ctx);
      expect(await read(r)).toContain(seen);
      for (const [, run] of TOOLS) await run((await repair(f))[0]);
    }
  });
});

describe('маленький файл с большими номерами объектов', () => {
  /** Так выглядит выписка из огромного документа: объектов два десятка, а номера у них за десять тысяч */
  const excerpt = async (pack: boolean): Promise<PdfFile> => {
    const doc = await PDFDocument.load((await whole()).bytes, { updateMetadata: false });
    const list = doc.context.enumerateIndirectObjects();
    const to = new Map(list.map(([ref], i) => [ref, PDFRef.of(20_000 + i * 7)]));
    const swap = (o: PDFObject): void => {
      const put = (v: PDFObject, set: (x: PDFObject) => void) => (v instanceof PDFRef ? set(to.get(v) ?? v) : swap(v));
      if (o instanceof PDFStream) swap(o.dict);
      else if (o instanceof PDFArray) o.asArray().forEach((v, i) => put(v, (x) => o.set(i, x)));
      else if (o instanceof PDFDict) for (const [k, v] of o.entries()) put(v, (x) => o.set(k, x));
    };
    for (const [ref, o] of list) {
      swap(o);
      doc.context.delete(ref);
      doc.context.assign(to.get(ref)!, o);
    }
    const { trailerInfo: t } = doc.context;
    for (const k of ['Root', 'Info'] as const) t[k] = to.get(t[k] as PDFRef);
    return { name: 'x.pdf', bytes: await doc.save({ useObjectStreams: pack, addDefaultPage: false, updateFieldAppearances: false }) };
  };

  it.each([['обычный', false], ['сжатый', true]])('%s: qpdf ничего не теряет', async (_, pack) => {
    const f = await excerpt(pack);
    expect(f.bytes.length).toBeLessThan(60_000);
    expect(flaws(await loadPdf(f))).toEqual({ fixed: 0, lost: 0, clear: true });
    expect(await texts((await extractPages(f, { pages: '2-3' }))[0])).toEqual(ALL.slice(1, 3));
    expect(await texts((await linearize(f))[0])).toEqual(ALL);
    expect(await texts((await repair(f))[0])).toEqual(ALL);
    const [locked] = await protect(f, { ...(opts('protect') as object), openPassword: 'тайна' } as never);
    expect(await texts((await unlock({ ...locked, password: 'тайна' }))[0])).toEqual(ALL);
  });
});
