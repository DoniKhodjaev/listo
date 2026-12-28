import { readXlsx } from '@/core/table';
import { beforeAll, describe, expect, it } from 'vitest';
import { degrees, PDFDict, PDFName, rgb } from '@cantoo/pdf-lib';
import { silentCtx as ctx } from '@/core/env';
import { embedImage, loadPdf } from '@/core/doc';
import { pageWords } from '@/core/layout';
import { withPdfium } from '@/core/pdfium';
import { readOutline } from '@/core/outline';
import * as deco from '@/core/ops/decorate';
import { installNodeEnv } from './node-env';
import { addLink, addTextField, darkness, inspect, makePdf, pixel, samplePng } from './fixtures';

beforeAll(installNodeEnv);

const A4 = [595.28, 841.89];

describe('оформление', () => {
  it('водяной знак ложится на нужные страницы и не мешает тексту', async () => {
    const f = await makePdf({ pages: 2 });
    const [r] = await deco.watermark(f, { kind: 'text', text: 'ОБРАЗЕЦ', size: 0.7, angle: -35, opacity: 0.3, blend: 'normal', under: false, layout: 'one', anchor: 'mc', pages: '2' });
    const i = await inspect(r.bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0]).not.toContain('ОБРАЗЕЦ');
    expect(i.text[1]).toContain('Настоящий договор');
    expect(await darkness(r.bytes, 1, 0.3, 0.4, 0.4, 0.2, 235)).toBeGreaterThan(0.05);
    expect(await darkness(r.bytes, 0, 0.3, 0.4, 0.4, 0.2, 235)).toBe(0);
  });

  it('плитка из картинки, повёрнутая страница', async () => {
    const f = await makePdf({ pages: 1, rotate: 90 });
    const [r] = await deco.watermark(f, { kind: 'image', image: samplePng(), size: 0.2, angle: 20, opacity: 0.4, blend: 'multiply', under: true, layout: 'tile', anchor: 'mc' });
    const i = await inspect(r.bytes);
    expect(i.ok).toBe(true);
    expect(i.sizes[0]).toEqual([842, 595]);
    expect(await darkness(r.bytes, 0, 0, 0, 1, 1, 235)).toBeGreaterThan(0.1);
  });

  it('номера страниц: шаблон, старт, зеркальные поля', async () => {
    const f = await makePdf({ pages: 3 });
    const [r] = await deco.pageNumbers(f, { template: 'лист {стр:3} из {всего}', anchor: 'br', mirror: true, margin: 10, start: 5, size: 11, color: '#000000', plate: false, pages: '2-' });
    const i = await inspect(r.bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0]).not.toContain('лист');
    expect(i.text[1]).toContain('лист 005 из 6');
    expect(i.text[2]).toContain('лист 006 из 6');
    const x = await withPdfium({ name: 'x', bytes: r.bytes }, (d) => [d.find(1, 'лист')[0].boxes[0].x, d.find(2, 'лист')[0].boxes[0].x]);
    expect(x[0]).toBeGreaterThan(400);
    expect(x[1]).toBeLessThan(60);
  });

  it('сквозная нумерация по пачке', async () => {
    const files = [await makePdf({ name: 'а.pdf', pages: 2 }), await makePdf({ name: 'б.pdf', pages: 3 })];
    const r = await deco.bates(files, { template: 'ДЕЛО-{стр:5}', anchor: 'tr', mirror: false, margin: 8, start: 1, size: 10, color: '#000000', plate: true }, ctx);
    expect((await inspect(r[0].bytes)).text[1]).toContain('ДЕЛО-00002');
    expect((await inspect(r[1].bytes)).text[2]).toContain('ДЕЛО-00005');
    expect(r[1].note).toBe('3–5');
  });

  it('колонтитулы с именем файла и линией', async () => {
    const f = await makePdf({ name: 'Отчёт.pdf', pages: 2 });
    const [r] = await deco.headerFooter(f, { tl: '{файл}', br: '{стр}/{всего}', margin: 10, size: 9, color: '#333333', line: true });
    const i = await inspect(r.bytes);
    expect(i.ok).toBe(true);
    expect(i.text[1]).toContain('Отчёт');
    expect(i.text[1]).toContain('2/2');
  });

  it('фон под содержимым', async () => {
    const f = await makePdf({ pages: 1 });
    const [r] = await deco.background(f, { kind: 'color', color: '#ffeeaa', opacity: 1, fit: 'cover', mode: 'under' });
    expect(await pixel(r.bytes, 0, 500, 800)).toEqual([255, 238, 170]);
    expect((await inspect(r.bytes)).text[0]).toContain('Страница 1');
  });

  it('накладывает PDF на PDF с режимом смешивания', async () => {
    const base = await makePdf({ pages: 3 });
    const layer = await makePdf({ pages: 1, text: () => [''], draw: (d) => d.getPage(0).drawRectangle({ x: 0, y: 0, width: A4[0], height: 200, color: rgb(1, 0.9, 0.2) }) });
    const [r] = await deco.overlay(base, { layer, mode: 'over', blend: 'multiply', opacity: 1, repeat: 'last', fit: 'fit' });
    const i = await inspect(r.bytes);
    expect(i.ok).toBe(true);
    const px = await pixel(r.bytes, 2, 300, 780);
    expect(px[2]).toBeLessThan(80);
    const [once] = await deco.overlay(base, { layer, mode: 'over', blend: 'multiply', opacity: 1, repeat: 'stop', fit: 'fit' });
    expect(await pixel(once.bytes, 2, 300, 780)).toEqual([255, 255, 255]);
  });

  it('ставит печать рядом с «М.П.»', async () => {
    const f = await makePdf({ pages: 2, text: (i) => (i ? ['Подпись', '', '', '', 'М.П.'] : ['Без печати']) });
    const [r] = await deco.stamp(f, { image: samplePng(200, 200), width: 38, anchor: 'br', margin: 20, near: 'М.П.', angle: 0, jitter: 0, opacity: 0.9, blend: 'multiply' });
    expect(r.note).toBe('поставлено: 1');
    const c = await withPdfium({ name: 'x', bytes: r.bytes }, (d) => ({ imgs: d.images(1).length, first: d.images(0).length }));
    expect(c.first).toBe(0);
    expect(await darkness(r.bytes, 1, 0.05, 0.17, 0.15, 0.1, 200)).toBeGreaterThan(0.3);
    await expect(deco.stamp(f, { image: samplePng(), width: 38, anchor: 'br', margin: 20, near: 'нет такого', angle: 0, jitter: 0, opacity: 1, blend: 'normal' })).rejects.toThrow('нет текста «нет такого»');
  });
});

describe('цвет', () => {
  const colored = () => makePdf({ pages: 1, draw: (d) => d.getPage(0).drawRectangle({ x: 100, y: 100, width: 200, height: 200, color: rgb(0.9, 0.1, 0.1) }) });
  it('оттенки серого сохраняют текст', async () => {
    const [r] = await deco.colors(await colored(), { mode: 'gray' }, ctx);
    const [a, b, c] = await pixel(r.bytes, 0, 200, 640);
    expect(Math.max(a, b, c) - Math.min(a, b, c)).toBeLessThan(4);
    expect(a).toBeLessThan(130);
    expect((await inspect(r.bytes)).text[0]).toContain('договор');
  });
  it('инверсия и тонировка', async () => {
    const [inv] = await deco.colors(await colored(), { mode: 'invert' }, ctx);
    expect(await pixel(inv.bytes, 0, 500, 800)).toEqual([0, 0, 0]);
    const [tint] = await deco.colors(await colored(), { mode: 'tint', tint: '#f0e0b0' }, ctx);
    expect(await pixel(tint.bytes, 0, 500, 800)).toEqual([240, 224, 176]);
  });
  it('превращение в скан оставляет поиск', async () => {
    const [r] = await deco.rasterize(await colored(), { dpi: 100, look: 'scan', quality: 0.7, keepText: true }, ctx);
    const i = await inspect(r.bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0]).toContain('Настоящий договор составлен');
    const at = await withPdfium({ name: 'x', bytes: r.bytes }, (d) => ({ imgs: d.images(0).length, box: d.find(0, 'договор')[0].boxes[0] }));
    expect(at.box.x).toBeGreaterThan(100);
    expect(at.box.x).toBeLessThan(150);
  });
  it('на наклонённом скане невидимый текст лежит под своими словами', async () => {
    const at: Record<string, [number, number]> = { Начало: [60, 90], Конец: [480, 770] };
    const f = await makePdf({
      // Наклон листа зависит от имени файла: с этим именем листы наклонены сильно и в обе стороны
      name: 'a.pdf', pages: 3, text: () => [],
      draw: async (d, b) => {
        const font = await b.file('LiberationSans-Regular.ttf');
        for (const p of d.getPages()) for (const [word, [x, y]] of Object.entries(at)) p.drawText(word, { x, y: 841.89 - y, size: 16, font });
      },
    });
    // Где чернила слова и где его невидимый текст, на каждой странице
    const places = async (tilt: number) => {
      const [r] = await deco.rasterize(f, { dpi: 100, look: 'scan', quality: 0.8, keepText: true, tilt, noise: 0 }, ctx);
      return withPdfium({ name: 'x', bytes: r.bytes }, (d) => [0, 1, 2].flatMap((i) => {
        const pic = d.render(i, 2);
        return Object.entries(at).map(([word, [x, y]]) => {
          const box = d.find(i, word)[0].boxes[0];
          let [n, sx, sy] = [0, 0, 0];
          for (let yy = (y - 50) * 2; yy < (y + 40) * 2; yy++) {
            for (let xx = Math.max(0, (x - 40) * 2); xx < Math.min(pic.width, (x + 110) * 2); xx++) if (pic.data[(yy * pic.width + xx) * 4] < 120) [n, sx, sy] = [n + 1, sx + xx, sy + yy];
          }
          return { ink: [sx / n / 2, sy / n / 2], text: [box.x + box.w / 2, box.y + box.h / 2] };
        });
      }));
    };
    const [flat, bent] = [await places(0), await places(2)];
    const moved = (k: 'ink' | 'text', i: number) => bent[i][k].map((v, j) => v - flat[i][k][j]);
    expect(Math.max(...bent.map((_, i) => Math.hypot(...moved('ink', i))))).toBeGreaterThan(10);
    for (const i of bent.keys()) for (const j of [0, 1]) expect(Math.abs(moved('ink', i)[j] - moved('text', i)[j]), `слово ${i}`).toBeLessThan(0.7);
  });
});

describe('пометки, ссылки, закладки', () => {
  it('сводит поля формы в страницу', async () => {
    const f = await makePdf({ pages: 1, draw: (d, b) => b.file('LiberationSans-Regular.ttf').then((font) => { const t = addTextField(d, 'фио'); t.setText('Иванов Иван'); t.updateAppearances(font); }) });
    const [r] = await deco.flatten(f);
    const i = await inspect(r.bytes);
    expect(i.text[0]).toContain('Иванов Иван');
    const doc = await loadPdf({ name: 'x', bytes: r.bytes });
    expect(doc.catalog.has(PDFName.of('AcroForm'))).toBe(false);
  });

  it('снимает ссылки и находит адреса', async () => {
    const f = await makePdf({ pages: 1, text: () => ['Сайт https://example.com/путь и почта info@example.com, готово.'], draw: (d) => void addLink(d, 0, 'https://old.example') });
    const [clean] = await deco.links(f, { mode: 'remove' });
    expect(clean.note).toBe('убрано: 1');
    const [r] = await deco.links({ name: 'a.pdf', bytes: clean.bytes }, { mode: 'detect' });
    expect(r.note).toBe('ссылок сделано: 2');
    expect((await inspect(r.bytes)).ok).toBe(true);
    // Второй раз поверх готовых ссылок новые не ложатся
    const [again] = await deco.links({ name: 'a.pdf', bytes: r.bytes }, { mode: 'detect' });
    expect(again.note).toBe('новых адресов нет, ссылки уже стоят');
    const [list] = await deco.links({ name: 'a.pdf', bytes: r.bytes }, { mode: 'list' });
    expect(list.name).toBe('a, ссылки.xlsx');
    const rows = readXlsx(list.bytes);
    expect(rows[1].slice(0, 2)).toEqual(['1', 'https://example.com/путь']);
    expect(decodeURI(rows[1][2])).toBe('https://example.com/путь');
    expect(rows[2]).toEqual(['1', 'info@example.com', 'mailto:info@example.com']);
    await expect(deco.links({ name: 'a.pdf', bytes: clean.bytes }, { mode: 'list' })).rejects.toThrow('нет ссылок');
  });

  it('находит заголовки, делает закладки и оглавление', async () => {
    const f = await makePdf({ pages: 3, text: (i) => [`${i + 1}. Раздел номер ${i + 1}`, 'Обычный текст раздела, который идёт дальше по странице.', 'Ещё строка обычного текста, чтобы было с чем сравнить.'] });
    const [r] = await deco.bookmarks(f, { mode: 'auto' });
    const tree = readOutline(await loadPdf({ name: 'x', bytes: r.bytes }));
    expect(tree.map((t) => t.page)).toEqual([0, 1, 2]);
    expect(tree[1].title).toBe('2. Раздел номер 2');
    const [toc] = await deco.tocPage({ name: 'x.pdf', bytes: r.bytes }, { title: 'Содержание', size: 12, numbering: 'shift' });
    const i = await inspect(toc.bytes);
    expect(i).toMatchObject({ ok: true, pages: 4 });
    expect(i.text[0]).toContain('Содержание');
    expect(i.text[0]).toMatch(/2\. Раздел номер 2/);
    const [man] = await deco.bookmarks(f, { mode: 'manual', text: 'Начало 1\n  Внутри 2\nКонец 3' });
    const t2 = readOutline(await loadPdf({ name: 'x', bytes: man.bytes }));
    expect(t2[0].children[0]).toMatchObject({ title: 'Внутри', page: 1 });
  });

  it('свойства и вложения', async () => {
    const f = await makePdf({ pages: 1 });
    const [r] = await deco.setMeta(f, { title: 'Договор', author: 'Мария', keywords: 'аренда, офис', openWith: 'width' });
    expect(await deco.readMeta({ name: 'x', bytes: r.bytes })).toMatchObject({ title: 'Договор', author: 'Мария' });
    const [clean] = await deco.setMeta({ name: 'x', bytes: r.bytes }, { clear: true });
    expect((await deco.readMeta({ name: 'x', bytes: clean.bytes })).title).toBeUndefined();
    const [a] = await deco.attach(f, { files: [{ name: 'смета.txt', bytes: new TextEncoder().encode('итого 100') }] });
    const out = await deco.extractAttachments({ name: 'x', bytes: a.bytes });
    expect(out[0].name).toBe('смета.txt');
    expect(new TextDecoder().decode(out[0].bytes)).toBe('итого 100');
  });

  it('QR-код и штрихкод', async () => {
    const f = await makePdf({ pages: 2 });
    const [qr] = await deco.barcode(f, { type: 'qrcode', text: 'https://example.com/{стр}', size: 30, anchor: 'br', margin: 10, caption: true, plate: true });
    expect((await inspect(qr.bytes)).ok).toBe(true);
    expect(await darkness(qr.bytes, 0, 0.8, 0.85, 0.13, 0.08)).toBeGreaterThan(0.25);
    const [ean] = await deco.barcode(f, { type: 'code128', text: 'ABC-123', size: 50, anchor: 'tl', margin: 10, caption: false, plate: true });
    expect(await darkness(ean.bytes, 0, 0.05, 0.05, 0.2, 0.03)).toBeGreaterThan(0.25);
    await expect(deco.barcode(f, { type: 'ean13', text: 'буквы', size: 50, anchor: 'tl', margin: 10, caption: false, plate: true })).rejects.toThrow('нужны 12 или 13 цифр');
  });
});

describe('замена и удаление текста', () => {
  it('остаток строки переезжает следом за новым словом, соседняя колонка стоит', async () => {
    const f = await makePdf({ pages: 1, text: () => [''], draw: async (d, b) => {
      const font = await b.file('LiberationSans-Regular.ttf');
      d.getPage(0).drawText('Покупатель ООО «Луч» оплачивает товар', { x: 60, y: 600, size: 12, font });
      d.getPage(0).drawText('Колонка', { x: 450, y: 600, size: 12, font });
    } });
    const at = (bytes: Uint8Array, w: string) => withPdfium({ name: 'x', bytes }, (d) => d.find(0, w)[0]?.boxes[0]);
    const was = await at(f.bytes, 'оплачивает');
    const [r] = await deco.findReplace(f, { find: '«Луч»', replace: '«Северное сияние»', matchCase: true, wholeWord: false });
    const now = await at(r.bytes, 'оплачивает');
    const name = await at(r.bytes, '«Северное сияние»');
    expect(now.x - was.x).toBeGreaterThan(50);
    expect(now.x - (name.x + name.w)).toBeGreaterThan(1);
    expect(now.x - (name.x + name.w)).toBeLessThan(6);
    expect(Math.abs(now.w - was.w)).toBeLessThan(1.5);
    expect((await at(r.bytes, 'Колонка')).x).toBeCloseTo((await at(f.bytes, 'Колонка')).x, 0);
    const [del] = await deco.findReplace(f, { find: 'ООО «Луч»', replace: '', matchCase: true, wholeWord: false });
    expect((await inspect(del.bytes)).text[0]).toMatch(/Покупатель\s+оплачивает товар/);
    expect((await at(del.bytes, 'оплачивает')).x).toBeLessThan(was.x - 40);
  });

  it('слово целиком: внутри других русских слов не трогает', async () => {
    const f = await makePdf({ name: 'a.pdf', pages: 1, text: () => ['Срок и просрочка: срок поставки, сроки, досрочно.'] });
    const text = async (wholeWord: boolean) => (await inspect((await deco.findReplace(f, { find: 'срок', replace: 'ДЕНЬ', matchCase: false, wholeWord }))[0].bytes)).text[0];
    expect(await text(true)).toBe('ДЕНЬ и просрочка: ДЕНЬ поставки, сроки, досрочно.');
    expect((await text(false)).match(/ДЕНЬ/g)).toHaveLength(3);
  });
  it('меняет слово, сохраняя соседние', async () => {
    const f = await makePdf({ pages: 1 });
    const [r] = await deco.findReplace(f, { find: 'двух', replace: 'трёх', matchCase: false, wholeWord: true });
    const i = await inspect(r.bytes);
    expect(i.ok).toBe(true);
    expect(r.note).toBe('замен: 1');
    expect(i.text[0].replace(/\s+/g, ' ')).toContain('трёх');
    expect(i.text[0]).not.toContain('двух');
    expect(i.text[0]).toContain('экземплярах');
  });

  it.each([90, 270, 30])('слово, повёрнутое на %i, меняется на своём месте', async (angle) => {
    const f = await makePdf({
      pages: 1,
      text: () => [],
      draw: async (doc, book) => doc.getPage(0).drawText('Приложение к договору', { x: 300, y: 400, size: 12, font: await book.file('LiberationSerif-Regular.ttf'), rotate: degrees(-angle) }),
    });
    const words = (bytes: Uint8Array) => withPdfium({ name: 'x', bytes }, (d) => pageWords(d.glyphs(0)));
    const [r] = await deco.findReplace(f, { find: 'Приложение', replace: 'Дополнение', matchCase: true, wholeWord: true });
    const [was, now] = [await words(f.bytes), await words(r.bytes)];
    expect(now.map((w) => w.text).sort()).toEqual(['Дополнение', 'договору', 'к']);
    const fresh = now.find((w) => w.text === 'Дополнение')!;
    expect(fresh.angle).toBeCloseTo(angle, 0);
    expect(Math.hypot(fresh.bx! - was[0].bx!, fresh.by - was[0].by)).toBeLessThan(0.5);
    // Места столько же, сжимать новое слово почти не нужно
    const long = (w: (typeof now)[number]) => Math.hypot(w.w, w.h);
    expect(long(fresh) / long(was[0])).toBeGreaterThan(0.9);
  });

  it('не портит картинку под текстом', async () => {
    const f = await makePdf({
      pages: 1,
      text: () => [''],
      draw: async (d, b) => {
        const img = await embedImage(d, samplePng(400, 300));
        const p = d.getPage(0);
        p.drawImage(img, { x: 50, y: 400, width: 400, height: 300 });
        p.drawText('Подпись снимка', { x: 100, y: 550, size: 20, font: await b.file('LiberationSans-Regular.ttf') });
      },
    });
    const before = await pixel(f.bytes, 0, 90, 290);
    const [r] = await deco.findReplace(f, { find: 'Подпись', replace: 'Название', matchCase: false, wholeWord: false });
    expect(await pixel(r.bytes, 0, 90, 290)).toEqual(before);
    const white = await pixel(r.bytes, 0, 104, 285);
    expect(white).not.toEqual([255, 255, 255]);
    expect((await inspect(r.bytes)).text[0]).toContain('Название');
  });

  it('удаляет персональные данные насовсем', async () => {
    const f = await makePdf({ pages: 1, text: () => ['Анкета', 'Телефон +7 (912) 345-67-89, почта ivan@example.com', 'ИНН 7707083893, секретное слово'] });
    const [r] = await deco.redact(f, { words: 'секретное слово', patterns: ['phone', 'email', 'inn'], black: true }, ctx);
    const i = await inspect(r.bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0]).not.toMatch(/912|ivan|7707|секретное/);
    expect(i.text[0]).toContain('Телефон');
    const raw = new TextDecoder('latin1').decode(r.bytes);
    expect(raw).not.toContain('345-67-89');
  });

  it('подпись кривыми под меткой не остаётся в файле', async () => {
    const curve = 'M 0 0 C 10 40 20 -40 30 0 C 40 40 50 -40 60 0 C 70 40 80 -40 90 0 C 100 40 110 -40 120 0 C 130 40 140 -40 150 0 C 160 40 170 -40 180 0 C 190 40 200 -40 210 0 C 220 40 230 -40 240 0';
    const f = await makePdf({ pages: 1, draw: (d) => d.getPage(0).drawSvgPath(curve, { x: 100, y: 400, borderColor: rgb(0, 0, 0.6), borderWidth: 3 }) });
    // Целиком под меткой — фигура удаляется
    const whole = await deco.redact(f, { areas: [{ page: 0, x: 0.1, y: 0.4, w: 0.6, h: 0.25 }], black: false }, ctx);
    expect(await darkness(whole[0].bytes, 0, 0.1, 0.4, 0.6, 0.25, 200)).toBe(0);
    expect(whole[0].note).not.toMatch(/картинкой/);
    // Наполовину — страница становится картинкой, текст рядом остаётся в поиске
    const half = await deco.redact(f, { areas: [{ page: 0, x: 0.1, y: 0.4, w: 0.25, h: 0.25 }], black: false }, ctx);
    expect(half[0].note).toMatch(/страницы картинкой: 1/);
    expect(await darkness(half[0].bytes, 0, 0.1, 0.41, 0.24, 0.23, 200)).toBe(0);
    const i = await inspect(half[0].bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0]).toContain('Настоящий договор');
  });

  it('убирает картинки, оставляя текст', async () => {
    const f = await makePdf({ pages: 1, draw: async (d) => d.getPage(0).drawImage(await embedImage(d, samplePng(60, 60)), { x: 100, y: 100, width: 100, height: 100 }) });
    const [r] = await deco.stripContent(f, { what: 'images' });
    expect(r.note).toBe('убрано объектов: 1');
    expect(await withPdfium({ name: 'x', bytes: r.bytes }, (d) => d.images(0).length)).toBe(0);
    expect((await inspect(r.bytes)).text[0]).toContain('договор');
    void PDFDict;
  });
});
