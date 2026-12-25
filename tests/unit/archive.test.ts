import { AFRelationship, BlendMode, PDFArray, PDFDict, PDFName, PDFString, cmyk, rgb, type PDFDocument, type PDFRef } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadPdf } from '@/core/doc';
import { silentCtx as ctx, type PdfFile } from '@/core/env';
import { withPdfium } from '@/core/pdfium';
import { checkPdfA, toPdfA, type ArchiveLevel } from '@/core/ops/archive';
import { protect } from '@/core/ops/security';
import { darkness, inspect, makePdf, pixel, samplePng } from './fixtures';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);

const N = PDFName.of;
const faults = async (file: PdfFile, level?: string) => {
  const r = await checkPdfA(file, { level }, ctx);
  return Object.fromEntries(r.checks.filter((c) => !c.ok).map((c) => [c.id, [c.detail.join(', '), c.pages.join()].filter(Boolean).join(' @')]));
};
const make = async (file: PdfFile, level: ArchiveLevel = '2B') => (await toPdfA(file, { level }, ctx))[0];
const annot = (d: PDFDocument, page: number, dict: Record<string, unknown>) => d.getPage(page).node.addAnnot(d.context.register(d.context.obj({ Type: 'Annot', Rect: [60, 60, 160, 90], ...dict } as never)));
const look = (d: PDFDocument) => paint(d, '1 0 0');
function paint(d: PDFDocument, color: string): PDFRef {
  const s = d.context.stream(`${color} rg 0 0 100 30 re f`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 30] } as never);
  return d.context.register(s);
}

describe('проверка PDF/A', () => {
  it('обычному файлу не хватает метки, профиля и номера, и больше ни в чём его не винят', async () => {
    const f = await makePdf({ pages: 2 });
    expect(await faults(f)).toEqual({ file: 'id', mark: '', color: 'RGB @0,1' });
    expect(await faults({ name: 'x', bytes: new Uint8Array([...f.bytes, 32, 32, 65]) })).toMatchObject({ file: 'eof, id' });
  });
  it('называет, что именно мешает и на какой странице', async () => {
    const f = await makePdf({
      pages: 3, draw: async (d) => {
        d.getPage(1).drawText('Loose', { x: 60, y: 300, size: 20, font: await d.embedFont('Helvetica') });
        d.getPage(2).drawRectangle({ x: 60, y: 200, width: 50, height: 50, color: cmyk(1, 0, 0, 0), opacity: 0.5, blendMode: BlendMode.Multiply });
        d.addJavaScript('a', 'app.alert(1)');
        d.catalog.set(N('OpenAction'), d.context.obj({ S: 'Launch', F: PDFString.of('a.exe') }));
        await d.attach(new Uint8Array([1, 2, 3]), 'счёт.xml', { mimeType: 'text/xml', afRelationship: AFRelationship.Data });
        annot(d, 0, { Subtype: 'Square', AP: { N: look(d), D: look(d) }, F: 4 });
        annot(d, 1, { Subtype: 'Square', AP: { N: look(d) }, F: 2 });
      },
    });
    expect(await faults(f, '2B')).toMatchObject({ fonts: 'Helvetica @1', color: 'RGB, CMYK @0,1,2', actions: 'Launch, JavaScript', files: 'счёт.xml', annots: '0,1' });
    const first = await faults(f, '1B');
    expect(first).toMatchObject({ transparency: '2', files: 'счёт.xml', xref: '' });
    expect(await faults(f, '2B')).not.toHaveProperty('transparency');
    expect(await faults(f, '3B')).not.toHaveProperty('files');
  });
  it('замечает пароль и чужую часть стандарта', async () => {
    const f = await makePdf({ pages: 1 });
    const [locked] = await protect(f, { ownerPassword: 'secret', allowPrint: 'none', allowCopy: false, allowEdit: false, allowComments: false, allowForms: false, allowAssemble: false, algorithm: 'aes256' });
    expect(await faults({ name: 'x', bytes: locked.bytes })).toHaveProperty('locked');
    const ready = await make(f, '2B');
    expect((await checkPdfA({ name: 'x', bytes: ready.bytes }, {}, ctx)).claim).toBe('2B');
    expect(await faults({ name: 'x', bytes: ready.bytes }, '3B')).toEqual({ mark: 'PDF/A-2b' });
    expect(await faults({ name: 'x', bytes: ready.bytes }, '2A')).toMatchObject({ mark: 'PDF/A-2b', tags: '' });
  });
});

describe('преобразование в PDF/A', () => {
  it('на каждом уровне проходит собственную проверку', async () => {
    const f = await makePdf({
      pages: 3, draw: async (d) => {
        const image = await d.embedPng(samplePng(60, 40));
        d.getPage(0).drawImage(image, { x: 60, y: 200, width: 120, height: 80 });
        d.getPage(1).drawText('Loose text', { x: 60, y: 300, size: 20, font: await d.embedFont('Helvetica') });
        d.getPage(2).drawRectangle({ x: 60, y: 200, width: 50, height: 50, color: cmyk(1, 0, 0, 0), opacity: 0.5 });
        d.addJavaScript('a', 'app.alert(1)');
      },
    });
    for (const level of ['1B', '2B', '2U', '3B'] as const) {
      const r = await make(f, level);
      const file = { name: 'x', bytes: r.bytes };
      expect((await checkPdfA(file, {}, ctx)).claim).toBe(level);
      expect(await faults(file)).toEqual({});
      expect(await inspect(r.bytes)).toMatchObject({ ok: true, pages: 3 });
      expect(r.warn).toBeUndefined();
      // Прозрачность первая часть стандарта не разрешает, остальным страница нужна как есть
      expect(r.note ?? '').toMatch(level === '1B' ? /1 страница картинкой/ : /^((?!картинкой).)*$/);
    }
  });
  it('невстроенные шрифты вкладывает: текст остаётся текстом и на своём месте', async () => {
    const f = await makePdf({
      pages: 1, size: [400, 400], text: () => [' '], draw: async (d) => {
        const p = d.getPage(0);
        p.drawText('Helvetica fi 123', { x: 40, y: 300, size: 24, font: await d.embedFont('Helvetica-Bold') });
        p.drawText('Courier {}', { x: 40, y: 240, size: 24, font: await d.embedFont('Courier') });
        p.drawText('✔✘●', { x: 40, y: 180, size: 24, font: await d.embedFont('ZapfDingbats') });
        // Старый русский файл: Arial не вложен, а буквы названы по именам
        const cyr = d.context.register(d.context.obj({
          Type: 'Font', Subtype: 'TrueType', BaseFont: 'Arial', FirstChar: 65, LastChar: 68, Widths: [667, 656, 542, 677],
          FontDescriptor: { Type: 'FontDescriptor', FontName: 'Arial', Flags: 32, FontBBox: [-665, -325, 2000, 1006], ItalicAngle: 0, Ascent: 905, Descent: -212, CapHeight: 716, StemV: 80 },
          Encoding: { Type: 'Encoding', BaseEncoding: 'WinAnsiEncoding', Differences: [65, 'afii10017', 'afii10018', 'afii10020', 'afii10021'] },
        }));
        p.node.setFontDictionary(N('Cyr'), cyr);
        p.node.addContentStream(d.context.register(d.context.stream('BT /Cyr 24 Tf 40 120 Td (ABCD) Tj ET')));
      },
    });
    const r = await make(f, '2U');
    expect(r.note).toMatch(/вложены недостающие шрифты: Helvetica-Bold, Courier, ZapfDingbats, Arial/);
    const [a, b] = await Promise.all([f.bytes, r.bytes].map((bytes) => withPdfium({ name: 'x', bytes }, (d) => ({ text: d.text(0).trim(), pic: d.render(0, 1), fonts: d.glyphs(0).map((g) => [g.c, Math.round(g.bx), Math.round(g.by)].join()) }))));
    expect(b.text).toBe(a.text);
    expect(b.text).toContain('АБГД');
    expect(b.fonts).toEqual(a.fonts);
    let far = 0;
    for (let i = 0; i < a.pic.data.length; i += 4) if (Math.abs(a.pic.data[i] - b.pic.data[i]) > 90) far++;
    expect(far).toBeLessThan(40);
  });
  it('типографские цвета получают профиль и на экране не меняются', async () => {
    const f = await makePdf({ pages: 1, size: [200, 200], text: () => [' '], draw: (d) => d.getPage(0).drawRectangle({ x: 0, y: 0, width: 200, height: 200, color: cmyk(0.8, 0.3, 0.1, 0.05) }) });
    const r = await make(f);
    const [was, now] = [await pixel(f.bytes, 0, 100, 100), await pixel(r.bytes, 0, 100, 100)];
    was.forEach((v, i) => expect(Math.abs(v - now[i])).toBeLessThan(4));
  });
  it('поля остаются полями, скрытое не всплывает, а сценарии и лишние действия уходят', async () => {
    const f = await makePdf({
      pages: 1, draw: async (d) => {
        const form = d.getForm();
        const field = form.createTextField('Имя');
        field.setText('Anna');
        field.addToPage(d.getPage(0), { x: 60, y: 400, width: 200, height: 24 });
        form.createCheckBox('Да').addToPage(d.getPage(0), { x: 60, y: 350, width: 20, height: 20 });
        annot(d, 0, { Subtype: 'Square', Rect: [300, 100, 400, 130], AP: { N: paint(d, '0 0 0') }, F: 2 });
        annot(d, 0, { Subtype: 'Link', A: { S: 'URI', URI: PDFString.of('https://example.com') } });
        annot(d, 0, { Subtype: 'Link', A: { S: 'JavaScript', JS: PDFString.of('1') } });
      },
    });
    const r = await make(f, '3B');
    const doc = await loadPdf({ name: 'x', bytes: r.bytes });
    expect(doc.getForm().getFields().map((x) => x.getName())).toEqual(['Имя', 'Да']);
    expect(doc.getForm().getTextField('Имя').getText()).toBe('Anna');
    const kinds = Array.from({ length: doc.getPage(0).node.Annots()!.size() }, (_, i) => doc.getPage(0).node.Annots()!.lookup(i, PDFDict));
    expect(kinds.filter((a) => a.lookup(N('Subtype')) === N('Square'))).toHaveLength(0);
    expect(kinds.filter((a) => a.lookup(N('Subtype')) === N('Link')).map((a) => a.has(N('A')))).toEqual([true, false]);
    expect(await darkness(r.bytes, 0, 300 / 595, 1 - 130 / 842, 100 / 595, 30 / 842)).toBe(0);
    expect(r.note ?? '').not.toMatch(/картинкой/);
  });
  it('пометку без готового рисунка впечатывает, а не теряет', async () => {
    const f = await makePdf({ pages: 1, draw: (d) => annot(d, 0, { Subtype: 'Highlight', Rect: [60, 100, 260, 130], QuadPoints: [60, 130, 260, 130, 60, 100, 260, 100], C: [1, 1, 0], F: 4 }) });
    const r = await make(f);
    expect(await pixel(r.bytes, 0, 150, 842 - 115)).toEqual([255, 255, 0]);
    expect(await faults({ name: 'x', bytes: r.bytes })).toEqual({});
  });
  it('о пропавших вложениях говорит, а 3b их сохраняет', async () => {
    const f = await makePdf({ pages: 1, draw: async (d) => { await d.attach(new TextEncoder().encode('<a/>'), 'счёт.xml', { mimeType: 'text/xml' }); } });
    expect((await make(f, '2B')).warn).toMatch(/PDF\/A-2b не разрешает вложения.*счёт\.xml/);
    const r = await make(f, '3B');
    expect(r.warn).toBeUndefined();
    expect((await loadPdf({ name: 'x', bytes: r.bytes })).catalog.lookup(N('AF'), PDFArray).lookup(0, PDFDict).has(N('AFRelationship'))).toBe(true);
    expect(await faults({ name: 'x', bytes: r.bytes })).toEqual({});
  });
  it('сведения о документе сохраняет, чужие поля описания убирает', async () => {
    const f = await makePdf({
      pages: 1, draw: (d) => {
        d.setTitle('Договор «А & Б»');
        d.setAuthor('Анна');
        const xmp = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:pdfx="http://ns.adobe.com/pdfx/1.3/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" photoshop:City="Казань"><pdfx:Company>ООО</pdfx:Company></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
        d.catalog.set(N('Metadata'), d.context.register(d.context.stream(new TextEncoder().encode(xmp), { Type: 'Metadata', Subtype: 'XML' })));
      },
    });
    expect(await faults(f)).toMatchObject({ fields: 'pdfx' });
    for (const level of ['1B', '2B'] as const) {
      const r = await make(f, level);
      expect(await faults({ name: 'x', bytes: r.bytes })).toEqual({});
      const text = new TextDecoder().decode(r.bytes);
      expect(text).toContain('Договор «А &amp; Б»');
      expect(text).not.toContain('pdfx');
      expect((await loadPdf({ name: 'x', bytes: r.bytes })).getAuthor()).toBe('Анна');
    }
  });
  it('слои первой части не положены: видимое остаётся, скрытое уходит', async () => {
    const f = await makePdf({
      pages: 1, size: [200, 200], text: () => [' '], draw: (d) => {
        const on = d.context.register(d.context.obj({ Type: 'OCG', Name: PDFString.of('on') }));
        const off = d.context.register(d.context.obj({ Type: 'OCG', Name: PDFString.of('off') }));
        d.catalog.set(N('OCProperties'), d.context.obj({ OCGs: [on, off], D: { OFF: [off], Order: [on] } }));
        const page = d.getPage(0);
        page.node.normalizedEntries().Resources.set(N('Properties'), d.context.obj({ A: on, B: off }));
        page.node.addContentStream(d.context.register(d.context.stream('/OC /A BDC 0 0 1 rg 0 0 100 100 re f EMC /OC /B BDC 1 0 0 rg 100 100 100 100 re f EMC')));
      },
    });
    expect(await faults(f, '2B')).toHaveProperty('layers');
    for (const level of ['1B', '2B'] as const) {
      const r = await make(f, level);
      expect(await faults({ name: 'x', bytes: r.bytes })).toEqual({});
      expect(await pixel(r.bytes, 0, 50, 150)).toEqual([0, 0, 255]);
      expect(await pixel(r.bytes, 0, 150, 50)).toEqual([255, 255, 255]);
    }
  });
});

it('каждый невстроенный шрифт рисуется своими буквами, даже если в файле их несколько', async () => {
  const one = async (names: string[]) => {
    const f = await makePdf({ pages: 1, size: [300, 200], text: () => [' '], draw: async (d) => { for (const [i, n] of names.entries()) d.getPage(0).drawText('iiii', { x: 20, y: 150 - i * 50, size: 40, font: await d.embedFont(n), color: rgb(0, 0, 0) }); } });
    return darkness(f.bytes, 0, 0, names.indexOf('Courier') * 0.25 + 0.02, 1, 0.24);
  };
  // У Courier буква «i» с широкими засечками: если вместо неё нарисован Helvetica, чёрного станет меньше
  expect(Math.abs((await one(['Helvetica', 'Courier'])) - (await one(['Courier'])))).toBeLessThan(0.002);
});
