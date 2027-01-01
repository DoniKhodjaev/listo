import { beforeAll, describe, expect, it } from 'vitest';
import { PDFHexString, PDFName, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import type { PdfFile } from '@/core/env';
import { loadPdf } from '@/core/doc';
import { operators, rewrite, withoutKeys } from '@/core/content';
import { checkPdf } from '@/core/qpdf';
import { withPdfium } from '@/core/pdfium';
import { layerList, setLayers } from '@/core/ops/decorate';
import { installNodeEnv } from './node-env';
import { makePdf, pixel } from './fixtures';

beforeAll(installNodeEnv);

const N = (s: string) => PDFName.of(s);
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const string = (b: Uint8Array | null) => b && String.fromCharCode(...b);

describe('команды страницы', () => {
  it('делятся правильно, что бы ни лежало в строках и картинках', () => {
    const image = `BI /W 2 /H 2 /BPC 8 /CS /G ID \x00EI\x01\xff EI`;
    const src = `q % примечание (не строка\n/F1 12 Tf (a \\) ( b ) c) Tj [<41 42> -120.5 (x)] TJ /Span <</A [1 2 <</B (>>)>>] /C (EMC)>> BDC\n${image}\nEMC 1 0 0 1 .5 -3 cm true /X gs T* Q`;
    const ops = [...operators(bytes(src.replace(/[^\x00-\xff]/g, '?')))];
    expect(ops.map((o) => o.name)).toEqual(['q', 'Tf', 'Tj', 'TJ', 'BDC', 'BI', 'EMC', 'cm', 'gs', 'T*', 'Q']);
    expect(ops.map((o) => o.args.length)).toEqual([0, 2, 1, 1, 2, 0, 0, 6, 2, 0, 0]);
    expect(rewrite(bytes('q Q'), () => null)).toBeNull();
    expect(string(rewrite(bytes('q (a) Tj Q'), ({ name }) => (name === 'Tj' ? '' : null)))).toBe('q  Q');
  });

  it('новая команда не слипается с прошлой, даже если между ними не было пробела', () => {
    const given = (code: string) => string(rewrite(bytes(code), ({ name }) => (name === 'gs' ? '2 w' : null)));
    expect(given('RG/G1 gs/G2 gs 0 0 1 1 re')).toBe('RG 2 w 2 w 0 0 1 1 re');
    expect(given('RG /G1 gs\n/G2 gs')).toBe('RG 2 w\n2 w');
  });

  it('ключ убирается из словаря, остальные на месте', () => {
    expect(withoutKeys('<</MCID 3 /ActualText (a >> b) /Lang (ru)>>', ['ActualText'])).toBe('<</MCID 3 /Lang (ru)>>');
    expect(withoutKeys('<< /Alt <FEFF> >>', ['Alt'])).toBe('<< >>');
    expect(withoutKeys('<</MCID 3>>', ['ActualText'])).toBeNull();
  });
});

const RED = [255, 0, 0];
const WHITE = [255, 255, 255];
const spot = (f: Uint8Array, i: number) => pixel(f, 0, 30 + i * 40, 30);

/** Квадраты в ряд, каждый рисуется по-своему. Скрыты слои «Б» и «Г». */
async function drawing(): Promise<PdfFile> {
  return makePdf({
    name: 'Чертёж.pdf', pages: 1, size: [400, 200], text: () => [],
    draw: async (doc: PDFDocument, book) => {
      const { context, catalog } = doc;
      const [a, b, v, g] = ['А', 'Б', 'В', 'Г'].map((n) => context.register(context.obj({ Type: 'OCG', Name: PDFHexString.fromText(n) } as never)));
      const mark = (o: object) => context.register(context.obj({ Type: 'OCMD', ...o } as never));
      catalog.set(N('OCProperties'), context.obj({ OCGs: [a, b, v, g], D: { BaseState: 'ON', OFF: [b, g], Order: [a, b, v, g] } } as never));
      const box = (i: number) => `1 0 0 rg ${20 + i * 40} 160 20 20 re f`;
      const form = (i: number, extra: object = {}, content = box(i), resources = {}) => context.register(context.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 200], Resources: resources, ...extra } as never));
      const font = await book.file('LiberationSans-Regular.ttf');
      const page = doc.getPage(0);
      page.node.set(N('Resources'), context.obj({
        Font: { F: font.ref },
        Properties: { A: a, B: b, G: g, Any: mark({ OCGs: [a, b] }), All: mark({ OCGs: [a, b], P: 'AllOn' }), Not: mark({ VE: ['Not', b] }), Text: { MCID: 1 } },
        XObject: { Fb: form(5, { OC: b }), Inner: form(6, {}, `/OC /Z BDC ${box(6)} EMC ${box(7)}`, { Properties: { Z: g } }) },
      } as never));
      page.node.set(N('Contents'), context.obj([
        context.register(context.stream(`/OC /A BDC ${box(0)} EMC /OC /B BDC /Text BMC ${box(1)} BT /F 12 Tf 20 20 Td ${font.encodeText('Тайна')} Tj ET EMC EMC /O`)),
        context.register(context.stream(`C /Any BDC ${box(2)} EMC /OC /All BDC ${box(3)} EMC /OC /Not BDC ${box(4)} EMC /Fb Do /Inner Do`)),
      ].reverse().reverse() as never));
      page.node.set(N('Annots'), context.obj([
        { Type: 'Annot', Subtype: 'Square', Rect: [340, 160, 360, 180], OC: b, AP: { N: form(8) }, C: [1, 0, 0] },
        { Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10], OC: a, A: { S: 'URI', URI: PDFString.of('https://example.com') } },
      ] as never));
    },
  });
}

describe('инструмент «Слои»', () => {
  it('перечисляет слои и говорит, какие видны', async () => {
    expect(await layerList(await drawing())).toEqual([{ name: 'А', on: true }, { name: 'Б', on: false }, { name: 'В', on: true }, { name: 'Г', on: false }]);
    expect(await layerList(await makePdf({ pages: 1 }))).toEqual([]);
  });

  it('переключает видимость, и её можно вернуть', async () => {
    const f = await drawing();
    const [r] = await setLayers(f, { show: { А: false, Б: true }, burn: false });
    expect(r.note).toBe('переключено слоёв: 2');
    expect((await layerList(r)).map((l) => l.on)).toEqual([false, true, true, false]);
    expect([await spot(r.bytes, 0), await spot(r.bytes, 1)]).toEqual([WHITE, RED]);
    const [back] = await setLayers({ name: f.name, bytes: r.bytes }, { show: { А: true, Б: false }, burn: false });
    expect([await spot(back.bytes, 0), await spot(back.bytes, 1)]).toEqual([RED, WHITE]);
  });

  it('удаляет скрытое из файла, а видимое оставляет как было', async () => {
    const f = await drawing();
    const [r] = await setLayers(f, { show: {}, burn: true });
    expect(r.note).toBe('удалено скрытых слоёв: 2');
    expect((await checkPdf(r.bytes)).ok).toBe(true);
    for (let i = 0; i < 8; i++) expect([i, await spot(r.bytes, i)]).toEqual([i, await spot(f.bytes, i)]);
    expect(await withPdfium(f, (d) => d.text(0))).toContain('Тайна');
    expect(await withPdfium({ name: 'x', bytes: r.bytes }, (d) => d.text(0))).not.toContain('Тайна');
    const doc = await loadPdf({ name: 'x', bytes: r.bytes });
    expect(doc.catalog.has(N('OCProperties'))).toBe(false);
    const left = doc.context.enumerateIndirectObjects().flatMap(([, o]: [unknown, PDFObject]) => o.toString().match(/\/OC(G|MD)?\b.{0,40}/g) ?? []);
    expect(left).toEqual([]);
    expect(doc.getPage(0).node.Annots()!.size()).toBe(1);
  });

  it('не трогает файл без слоёв и лишний раз не пересохраняет', async () => {
    const f = await makePdf({ pages: 1 });
    expect((await setLayers(f, { show: { А: true }, burn: true }))[0]).toMatchObject({ note: 'слоёв нет', bytes: f.bytes });
    const d = await drawing();
    expect((await setLayers(d, { show: { А: true, Щ: false }, burn: false }))[0]).toMatchObject({ note: 'менять нечего', bytes: d.bytes });
  });
});
