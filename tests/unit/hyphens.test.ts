import { PDFName, type PDFRef } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { newPdf, savePdf } from '@/core/doc';
import { pageBlocks, pageLines, paragraphText, type Paragraph } from '@/core/layout';
import { withPdfium } from '@/core/pdfium';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);

/** Чужой файл: на листе стоит text, а знак code в нём записан кодом unicode. Рисунок знака — чёрточка или пустота шириной gap */
async function foreign(lines: string[], unicode: string, gap?: number): Promise<Uint8Array> {
  const doc = await newPdf();
  const page = doc.addPage([400, 200]);
  const { context } = doc;
  const map = (rows: string) => context.register(context.flateStream(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange ${rows} endcmap end end`));
  const every = map(`1 beginbfchar <2D> <${unicode}> endbfchar 2 beginbfrange <20> <2C> <0020> <2E> <7E> <002E> endbfrange`);
  let font: PDFRef;
  if (gap === undefined) font = context.register(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding', ToUnicode: every }));
  else {
    const draw = (s: string) => context.register(context.stream(s));
    font = context.register(context.obj({
      Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 500, 700], FontMatrix: [0.001, 0, 0, 0.001, 0, 0], FirstChar: 45, LastChar: 97, Resources: {},
      Widths: Array.from({ length: 53 }, (_, i) => (i ? 500 : gap)), CharProcs: { a: draw('500 0 0 0 400 600 d1 0 0 400 600 re f'), none: draw(`${gap} 0 d0`) },
      Encoding: { Type: 'Encoding', Differences: [45, PDFName.of('none'), 97, PDFName.of('a')] }, ToUnicode: every,
    } as never));
  }
  page.node.setFontDictionary(PDFName.of('F'), font);
  page.node.set(PDFName.of('Contents'), context.register(context.stream(`BT /F 12 Tf 14 TL 20 160 Td ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`)));
  return savePdf(doc);
}

const read = async (...a: Parameters<typeof foreign>) => {
  const glyphs = await withPdfium({ name: 'x', bytes: await foreign(...a) }, (d) => d.glyphs(0));
  return { lines: pageLines(glyphs).map((l) => l.text), text: pageBlocks(glyphs, 400).map((b) => paragraphText(b as Paragraph)).join(' ') };
};

describe('чёрточки в чужих файлах', () => {
  const lines = ['North-western wind blows over the bet-', 'ter part of the coast'];

  it('видимый мягкий перенос внутри строки остаётся дефисом, а в конце склеивает слово', async () => {
    const r = await read(lines, '00AD');
    expect(r.lines).toEqual(lines);
    expect(r.text).toBe('North-western wind blows over the better part of the coast');
  });

  it('слово, которое перенёс Chrome, тоже склеивается: у него чёрточка своя', async () => {
    expect((await read(lines, '2010')).text).toBe('North\u2010western wind blows over the better part of the coast');
  });

  it('невидимый знак слово не рвёт, а настоящий промежуток остаётся', async () => {
    expect((await read(['aa-aa'], '00AD', 0)).lines).toEqual(['aaaa']);
    expect((await read(['aa-aa'], '00AD', 500)).lines).toEqual(['aa aa']);
  });
});
