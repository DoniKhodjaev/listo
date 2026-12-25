import { beforeAll, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { PDFString, rgb } from '@cantoo/pdf-lib';
import { silentCtx as ctx } from '@/core/env';
import { embedImage } from '@/core/doc';
import { parseCsv, readXlsx, toNumber, writeXlsx } from '@/core/table';
import * as out from '@/core/ops/convert-out';
import { installNodeEnv } from './node-env';
import { makePdf, samplePng } from './fixtures';

beforeAll(installNodeEnv);

const TABLE = [['Товар', 'Кол-во', 'Цена'], ['Бумага', '10', '1 250,00'], ['Скрепки', '3', '45,50'], ['Папка', '7', '99,00']];

/** Договор: заголовок, два абзаца, список, таблица и картинка */
const contract = (pages = 1) => makePdf({
  name: 'Договор.pdf', pages, text: () => [],
  draw: async (d, b) => {
    const font = await b.file('LiberationSerif-Regular.ttf');
    const bold = await b.file('LiberationSerif-Bold.ttf');
    const img = await embedImage(d, samplePng(300, 200));
    d.getPages().forEach((p, n) => {
      const at = (t: string, x: number, y: number, size = 12, f = font) => p.drawText(t, { x, y, size, font: f });
      at('ООО «Ромашка»', 250, 820, 9);
      at(`Договор поставки ${n + 1}`, 60, 770, 22, bold);
      at('Поставщик обязуется передать товар покупателю в срок и в ко-', 60, 730);
      at('личестве, указанном в приложении к настоящему договору.', 60, 714);
      at('Важное условие:', 60, 684, 12, bold);
      at('оплата в течение пяти дней.', 160, 684);
      at('• первый пункт', 60, 654);
      at('• второй пункт', 60, 638);
      TABLE.forEach((r, i) => r.forEach((c, k) => at(c, 60 + k * 150, 590 - i * 18, 11)));
      p.drawImage(img, { x: 60, y: 330, width: 210, height: 140 });
      p.drawRectangle({ x: 60, y: 300, width: 300, height: 4, color: rgb(0.8, 0.1, 0.1) });
      at(`Страница ${n + 1}`, 270, 30, 9);
    });
  },
});

const zipText = (bytes: Uint8Array, path: string) => strFromU8(unzipSync(bytes)[path]);

describe('PDF в картинки', () => {
  it('страницы, длинная картинка, комикс', async () => {
    const f = await contract(3);
    const pages = await out.toImages(f, { format: 'png', dpi: 72, quality: 0.8, color: 'color', transparent: false, layout: 'pages', pages: '2-3' }, ctx);
    expect(pages.map((p) => p.name)).toEqual(['Договор-02.png', 'Договор-03.png']);
    const [long] = await out.toImages(f, { format: 'jpeg', dpi: 36, quality: 0.8, color: 'gray', transparent: false, layout: 'long' }, ctx);
    expect(long.name).toBe('Договор.jpg');
    const [cbz] = await out.toImages(f, { format: 'jpeg', dpi: 36, quality: 0.8, color: 'color', transparent: false, layout: 'cbz' }, ctx);
    expect(Object.keys(unzipSync(cbz.bytes))).toEqual(['0001.jpg', '0002.jpg', '0003.jpg']);
  });
  it('достаёт исходные картинки без повторов', async () => {
    const r = await out.extractImages(await contract(3), { minSize: 20 }, ctx);
    expect(r).toHaveLength(1);
    expect(r[0].note).toBe('300 × 200');
    await expect(out.extractImages(await makePdf(), { minSize: 1 }, ctx)).rejects.toThrow(/нет картинок/);
  });
});

describe('PDF в текст', () => {
  it('склеивает переносы и убирает колонтитулы', async () => {
    const [r] = await out.toText(await contract(4), { layout: 'flow', dropRunning: true, pageMarks: false }, ctx);
    const t = new TextDecoder().decode(r.bytes);
    expect(t).toContain('в срок и в количестве, указанном в приложении к настоящему договору.');
    expect(t).not.toMatch(/ООО «Ромашка»|Страница \d/);
    expect(t).toContain('Бумага\t10\t1 250,00');
  });
  it('сохраняет расположение строк', async () => {
    const [r] = await out.toText(await contract(1), { layout: 'lines', dropRunning: false, pageMarks: false }, ctx);
    expect(new TextDecoder().decode(r.bytes)).toMatch(/Бумага {10,}10 {10,}1 250,00/);
    const [blank] = await makePdf({ pages: 1, text: () => [''] }).then((f) => [f]);
    await expect(out.toText(blank, { layout: 'flow', dropRunning: true, pageMarks: false }, ctx)).rejects.toThrow(/нет текста/);
  });
  it('Markdown с таблицей и картинкой', async () => {
    const r = await out.toMarkdown(await contract(1), { pictures: true, dropRunning: true }, ctx);
    const md = new TextDecoder().decode(r[0].bytes);
    expect(md).toMatch(/^# Договор поставки 1$/m);
    expect(md).toContain('| Бумага | 10 | 1 250,00 |');
    expect(md).toContain('**Важное условие:** оплата');
    expect(md).toContain('- первый пункт\n- второй пункт');
    expect(r).toHaveLength(2);
  });
  it('HTML: текст потоком и точная копия', async () => {
    const f = await contract(1);
    const [flow] = await out.toHtml(f, { mode: 'flow', pictures: true, dropRunning: false }, ctx);
    const h = new TextDecoder().decode(flow.bytes);
    expect(h).toContain('<h1>Договор поставки 1</h1>');
    expect(h).toContain('<li>первый пункт</li>');
    expect(h).toContain('<td>Скрепки</td>');
    const [exact] = await out.toHtml(f, { mode: 'exact', pictures: true, dropRunning: false }, ctx);
    const e = new TextDecoder().decode(exact.bytes);
    expect(e).toContain('background-image:url(data:image/');
    expect(e).toContain('Договор поставки 1');
  });
});

describe('PDF в офисные форматы', () => {
  it('Word: абзацы, список, таблица, картинка', async () => {
    const [r] = await out.toDocx(await contract(2), { pictures: true, dropRunning: true, pageBreaks: false }, ctx);
    const x = zipText(r.bytes, 'word/document.xml');
    expect(x).toContain('в срок и в количестве');
    expect(x).toContain('<w:tbl>');
    expect(x).toContain('<w:drawing>');
    expect(x).toContain('w:val="Heading1"');
    expect(x).toContain('w:w="11906"');
  });
  it('Excel: числа остаются числами, таблица через страницу одна', async () => {
    const [r] = await out.toXlsx(await contract(1), { mode: 'tables', numbers: true }, ctx);
    expect(readXlsx(r.bytes)).toEqual([['Товар', 'Кол-во', 'Цена'], ['Бумага', '10', '1250'], ['Скрепки', '3', '45.5'], ['Папка', '7', '99']]);
    const [csv] = await out.toCsvFiles(await contract(1), { mode: 'tables', separator: ';' }, ctx);
    expect(parseCsv(new TextDecoder().decode(csv.bytes))).toEqual(TABLE);
    await expect(out.toXlsx(await makePdf({ pages: 1 }), { mode: 'tables', numbers: true }, ctx)).rejects.toThrow(/не нашлось таблиц/);
    // После распознавания таблиц может не быть: тогда переносим весь текст
    const [all] = await out.toXlsx(await makePdf({ pages: 1 }), { mode: 'auto', numbers: true }, ctx);
    expect(readXlsx(all.bytes).flat().join(' ')).toContain('экземплярах');
  });
  it('PowerPoint: текст правится, фон без текста', async () => {
    const [r] = await out.toPptx(await contract(2), { editable: true, dpi: 100 }, ctx);
    const files = unzipSync(r.bytes);
    expect(strFromU8(files['ppt/slides/slide2.xml'])).toContain('Договор поставки 2');
    expect(Object.keys(files).filter((n) => /media\/.+\.(png|jpe?g)$/.test(n)).length).toBeGreaterThan(0);
  });
  it('EPUB с главами по заголовкам', async () => {
    const [r] = await out.toEpub(await contract(3), { pictures: true, dropRunning: true }, ctx);
    const files = unzipSync(r.bytes);
    expect(Object.keys(files)[0]).toBe('mimetype');
    expect(strFromU8(files['OEBPS/nav.xhtml']).match(/<li>/g)).toHaveLength(3);
    expect(strFromU8(files['OEBPS/ch2.xhtml'])).toContain('Договор поставки 2');
  });
});

describe('таблицы', () => {
  it('узнаёт числа и не трогает номера', () => {
    expect(toNumber('1 250,50')).toEqual({ value: 1250.5, style: 3 });
    expect(toNumber('15%')).toEqual({ value: 0.15, style: 4 });
    expect(toNumber('007')).toBeNull();
    expect(toNumber('40702810900000012345')).toBeNull();
    expect(toNumber('+7 912')).toBeNull();
  });
  it('XLSX читается обратно', () => {
    const rows = [['Имя', 'Сумма'], ['Пётр & Ко <тест>', '12,5'], ['', 'строка\nвторая']];
    expect(readXlsx(writeXlsx([{ name: 'Лист/1', rows, header: true }]))).toEqual([['Имя', 'Сумма'], ['Пётр & Ко <тест>', '12.5'], ['', 'строка\nвторая']]);
    expect(parseCsv('a;"б;в ""г"""\n1;2')).toEqual([['a', 'б;в "г"'], ['1', '2']]);
  });
});

describe('ссылки переезжают вместе с текстом', () => {
  const doc = () => makePdf({
    name: 'Ссылки.pdf', pages: 1, text: () => ['Подробнее на сайте example.com, там всё есть.', 'Обычная строка без адресов.'],
    draw: (d) => {
      const page = d.getPage(0);
      const at = (rect: number[], url: string) => page.node.addAnnot(d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) } })));
      at([0, 0, 0, 0], 'https://nowhere.example');
      // Накрываем всю первую строку, кроме последних слов: точное место слова зависит от шрифта
      at([60, 760, 220, 800], 'https://example.com/a(b)');
    },
  });
  it('в Word, HTML и Markdown', async () => {
    const f = await doc();
    const [word] = await out.toDocx(f, { pictures: false, dropRunning: false, pageBreaks: false }, ctx);
    expect(zipText(word.bytes, 'word/_rels/document.xml.rels')).toContain('https://example.com/a(b)');
    expect(zipText(word.bytes, 'word/document.xml')).toContain('<w:hyperlink');
    const [html] = await out.toHtml(f, { mode: 'flow', pictures: false, dropRunning: false }, ctx);
    expect(strFromU8(html.bytes)).toMatch(/<a href="https:\/\/example\.com\/a\(b\)">.*Подробнее на сайте.*<\/a>/);
    const [md] = await out.toMarkdown(f, { pictures: false, dropRunning: false }, ctx);
    expect(strFromU8(md.bytes)).toMatch(/\[[^\]]+\]\(https:\/\/example\.com\/a%28b%29\)/);
  });
  it('скрипт в адресе не переносится', async () => {
    const f = await makePdf({ name: 'x.pdf', pages: 1, text: () => ['Нажмите сюда'], draw: (d) => { d.getPage(0).node.addAnnot(d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 700, 500, 842], A: { S: 'URI', URI: PDFString.of('javascript:alert(1)') } }))); } });
    const [html] = await out.toHtml(f, { mode: 'flow', pictures: false, dropRunning: false }, ctx);
    expect(strFromU8(html.bytes)).not.toContain('javascript');
  });
});
