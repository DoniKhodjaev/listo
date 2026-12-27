import { beforeAll, describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFStream, PDFString, decodePDFRawStream, PDFRawStream, type PDFDocument } from '@cantoo/pdf-lib';
import { silentCtx as ctx, type PdfFile } from '@/core/env';
import { loadPdf } from '@/core/doc';
import { readLinks, readOutline } from '@/core/outline';
import { withPdfium } from '@/core/pdfium';
import { bake } from '@/core/ops/bake';
import { attach, redact } from '@/core/ops/decorate';
import { listFields } from '@/core/ops/forms';
import { installNodeEnv } from './node-env';
import { inspect, makePdf } from './fixtures';

beforeAll(installNodeEnv);

const N = (s: string) => PDFName.of(s);

/** Всё, что можно прочитать в файле: строки, имена и содержимое потоков */
async function everything(bytes: Uint8Array): Promise<string> {
  const doc = await loadPdf({ name: 'x', bytes });
  const out: string[] = [];
  const see = (o: unknown): void => {
    if (o instanceof PDFString || o instanceof PDFHexString) out.push(o.decodeText());
    else if (o instanceof PDFName) out.push(o.decodeText());
    else if (o instanceof PDFArray) o.asArray().forEach(see);
    else if (o instanceof PDFDict) o.entries().forEach(([k, v]) => { see(k); see(v); });
    else if (o instanceof PDFStream) {
      see(o.dict);
      try {
        out.push(new TextDecoder('latin1').decode(o instanceof PDFRawStream ? decodePDFRawStream(o).decode() : o.getContents()));
      } catch { /* картинка */ }
    }
  };
  for (const [, o] of doc.context.enumerateIndirectObjects()) see(o);
  see(doc.context.trailerInfo.Info);
  return out.join('\n');
}

/**
 * Дело на трёх листах. Фамилия стоит в тексте, закладке, названии, адресе ссылки, поле анкеты, комментарии,
 * подсказке для чтения с экрана, именованном месте и старом черновике программы.
 */
async function file(): Promise<PdfFile> {
  const f = await makePdf({
    name: 'Дело.pdf', pages: 3,
    text: (i) => [`Лист ${i + 1}`, 'Клиент Ivanov Pyotr', 'Конец листа'],
    outline: [{ title: 'Ivanov Pyotr', page: 0, children: [] }, { title: 'Опись', page: 1, children: [] }],
    draw: (doc: PDFDocument) => {
      const { context, catalog } = doc;
      doc.setTitle('Дело Ivanov');
      const p = doc.getPages();
      const annot = (o: object) => context.register(context.obj({ Type: 'Annot', ...o } as never));
      for (const [i, page] of p.entries()) {
        const note = annot({ Subtype: 'Text', Rect: [500, 700, 520, 720], Contents: PDFString.of(`Ivanov note ${i}`) });
        page.node.set(N('Annots'), context.obj([
          annot({ Subtype: 'Link', Rect: [60, 100, 90, 120], Dest: PDFString.of('Ivanov') }),
          annot({ Subtype: 'Link', Rect: [60, 140, 90, 160], A: { S: 'URI', URI: PDFString.of('https://example.com/Ivanov') } }),
          note, annot({ Subtype: 'Popup', Rect: [10, 10, 100, 60], Parent: note }),
        ] as never));
      }
      catalog.set(N('Names'), context.obj({ Dests: { Names: [PDFString.of('Ivanov'), [p[2].ref, 'Fit']] } } as never));
      const root = context.nextRef();
      const el = context.register(context.obj({ Type: 'StructElem', S: 'P', P: root, Pg: p[0].ref, K: 0, ActualText: PDFString.of('Ivanov Pyotr') } as never));
      const far = context.register(context.obj({ Type: 'StructElem', S: 'Figure', P: root, Pg: p[1].ref, K: 0, Alt: PDFString.of('Schema') } as never));
      context.assign(root, context.obj({ Type: 'StructTreeRoot', K: [el, far] } as never));
      catalog.set(N('StructTreeRoot'), root);
      p[0].node.set(N('PieceInfo'), context.obj({ App: { Private: PDFString.of('draft Ivanov') } } as never));
      const form = doc.getForm();
      p.forEach((page, i) => {
        const t = form.createTextField(`f${i}`);
        t.setText(i === 1 ? 'Ivanov' : 'свободно');
        t.addToPage(page, { x: 200, y: 200, width: 160, height: 24 });
      });
    },
  });
  return { ...f, bytes: (await attach(f, { files: [{ name: 'list.csv', bytes: new TextEncoder().encode('Ivanov;1') }] }))[0].bytes };
}

describe('скрытие данных', () => {
  it('слово исчезает отовсюду, а поля, ссылки и закладки остаются рабочими', async () => {
    const f = await file();
    expect(await everything(f.bytes)).toContain('Ivanov');
    const [r] = await redact(f, { words: 'Ivanov', black: true }, ctx);
    const info = await inspect(r.bytes);
    expect(info.ok, info.log).toBe(true);
    for (const t of info.text) expect(t).toMatch(/Клиент\s+Pyotr\s+Конец листа/);
    expect(await everything(r.bytes)).not.toMatch(/ivanov/i);
    const doc = await loadPdf({ name: 'x', bytes: r.bytes });
    expect(readOutline(doc).map((o) => o.title)).toEqual(['… Pyotr', 'Опись']);
    expect(doc.getTitle()).toBe('Дело …');
    expect(readLinks(doc).map((l) => l.target ?? l.url)).toEqual(['https://example.com/…', 2, 'https://example.com/…', 2, 'https://example.com/…', 2]);
    // Поле с фамилией впечатано и стёрто, два других по-прежнему заполняются
    expect((await listFields({ name: 'x', bytes: r.bytes })).map((x) => [x.name, x.value])).toEqual([['f0', 'свободно'], ['f2', 'свободно']]);
    expect(r.note).toMatch(/удалено фрагментов: 4, в закладках, полях и свойствах: \d+, убрано вложений: 1/);
  });

  it('область на одном листе не трогает остальной документ', async () => {
    const f = await file();
    const line = await withPdfium(f, (d) => d.find(0, 'Клиент Ivanov Pyotr')[0].boxes[0]);
    const bytes = await bake(f, { erase: {}, assets: {}, objects: [{ id: 'a', kind: 'redact', page: 0, black: true, x: line.x - 2, y: line.y - 2, w: line.w + 4, h: line.h + 4 }] } as never, ctx);
    const { text } = await inspect(bytes);
    expect(text[0]).not.toContain('Ivanov');
    expect(text[1]).toContain('Ivanov');
    const doc = await loadPdf({ name: 'x', bytes });
    expect(readLinks(doc)).toHaveLength(6);
    expect(await listFields({ name: 'x', bytes })).toHaveLength(3);
    expect(readOutline(doc)[0].title).toBe('Ivanov Pyotr');
    // Подсказка о скрытой строке пропала, а на соседнем листе осталась; черновик программы убран
    const all = await everything(bytes);
    expect(all).toContain('Schema');
    expect(all).not.toMatch(/draft Ivanov/);
    expect(doc.context.enumerateIndirectObjects().some(([, o]) => o instanceof PDFDict && o.has(N('ActualText')))).toBe(false);
    expect(doc.getAttachments()).toHaveLength(1);
  });

  it('комментарий под меткой уходит вместе с ответами и окном', async () => {
    const f = await file();
    const [r] = await redact(f, { areas: [{ page: 0, x: 0.8, y: 0.1, w: 0.15, h: 0.1 }], black: false }, ctx);
    expect(await everything(r.bytes)).not.toContain('Ivanov note 0');
    expect(await everything(r.bytes)).toContain('Ivanov note 1');
    const doc = await loadPdf({ name: 'x', bytes: r.bytes });
    expect([0, 1].map((i) => doc.getPage(i).node.Annots()!.size())).toEqual([3, 5]);
  });

  it('ссылка под меткой исчезает вместе с адресом', async () => {
    const f = await makePdf({ pages: 1, draw: (doc) => doc.getPage(0).node.set(N('Annots'), doc.context.obj([{ Type: 'Annot', Subtype: 'Link', Rect: [60, 700, 200, 720], A: { S: 'URI', URI: PDFString.of('https://secret.example') } }] as never)) });
    const [r] = await redact(f, { areas: [{ page: 0, x: 0.05, y: 0.1, w: 0.5, h: 0.1 }], black: true }, ctx);
    expect(await everything(r.bytes)).not.toContain('secret');
  });

  it('подсказки внутри содержимого страницы тоже стираются', async () => {
    const f = await makePdf({
      pages: 1, text: () => [],
      draw: async (doc, book) => {
        const font = await book.file('LiberationSans-Regular.ttf');
        const { node } = doc.getPage(0);
        node.set(N('Resources'), doc.context.obj({ Font: { F: font.ref }, Properties: { P: { ActualText: PDFString.of('Petrov') } } } as never));
        node.set(N('Contents'), doc.context.register(doc.context.stream(`/Span <</Lang (ru) /ActualText (Sidorov)>> BDC BT /F 14 Tf 60 700 Td ${font.encodeText('Сидоров и партнёры')} Tj ET EMC /Span /P BDC BT /F 14 Tf 60 660 Td ${font.encodeText('Петров')} Tj ET EMC`)));
      },
    });
    const [r] = await redact(f, { areas: [{ page: 0, x: 58 / 595, y: 126 / 842, w: 64 / 595, h: 20 / 842 }], black: true }, ctx);
    const all = await everything(r.bytes);
    expect(all).not.toMatch(/Sidorov|Petrov/);
    expect((await inspect(r.bytes)).text[0]).toContain('партнёры');
  });

  it('узкий или неразрывный пробел между инициалами и фамилией ничего не прячет от поиска', async () => {
    const f = await makePdf({ pages: 1, text: () => ['Директор А.\u202fС.\u202fПетрова', 'Приказ подписала А.\u00a0С.\u00a0Петрова лично'] });
    const [r] = await redact(f, { words: 'А. С. Петрова', black: true }, ctx);
    const text = (await inspect(r.bytes)).text[0];
    expect(text).not.toContain('Петрова');
    expect(text).toContain('Директор');
    expect(text).toContain('лично');
    expect(r.note).toContain('удалено фрагментов: 2');
  });

  it('если искать нечего, файл возвращается прежним', async () => {
    const f = await file();
    const [r] = await redact(f, { words: 'Кузнецов', black: true }, ctx);
    expect(r.bytes).toEqual(f.bytes);
    expect(r.note).toBe('ничего не найдено, но вложения (1) программа не проверяет');
    // Слова нет на страницах, но оно есть в закладке
    const [t] = await redact(await makePdf({ pages: 1, outline: [{ title: 'Кузнецов', page: 0, children: [] }] }), { words: 'кузнецов', black: true }, ctx);
    expect(t.note).toBe('удалено фрагментов: 0, в закладках, полях и свойствах: 1');
    // Выбраны не все страницы: остальной документ человек просил не трогать
    const [p] = await redact(f, { words: 'Ivanov', black: true, pages: '1' }, ctx);
    expect(readOutline(await loadPdf({ name: 'x', bytes: p.bytes }))[0].title).toBe('Ivanov Pyotr');
    expect((await inspect(p.bytes)).text[1]).toContain('Ivanov');
  });

  it('с картинками вместо страниц в файле нет ничего, кроме страниц', async () => {
    const [r] = await redact(await file(), { words: 'Ivanov', black: true, paranoid: true }, ctx);
    const doc = await loadPdf({ name: 'x', bytes: r.bytes });
    expect(doc.catalog.keys().map((k) => k.decodeText()).sort()).toEqual(['Pages', 'Type']);
    expect(doc.getTitle()).toBeUndefined();
    expect((await inspect(r.bytes)).text).toEqual(['', '', '']);
  });
});
