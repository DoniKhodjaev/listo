import { degrees } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { newPdf, savePdf } from '@/core/doc';
import { silentCtx as ctx } from '@/core/env';
import { withPdfium } from '@/core/pdfium';
import { joint, pageBlocks, paragraphText, toLine, type Word } from '@/core/layout';
import { rasterize } from '@/core/ops/decorate';
import { toGray } from '@/core/pixels';
import * as text from '@/core/ops/text';
import { installNodeEnv } from './node-env';
import { inspect, makePdf } from './fixtures';

beforeAll(installNodeEnv);

describe('слой распознавания', () => {
  it.each([90, 180, 270])('невидимое слово лежит на видимом, даже если оно повёрнуто на %i', async (angle) => {
    const src = await makePdf({
      pages: 1,
      text: () => [],
      draw: async (doc, book) => doc.getPage(0).drawText('Схема', { x: 300, y: 400, size: 12, font: await book.file('LiberationSerif-Regular.ttf'), rotate: degrees(-angle) }),
    });
    const { was, words } = await withPdfium(src, (d) => ({ was: d.find(0, 'Схема')[0].boxes[0], words: text.wordsFromGlyphs(d.glyphs(0)) }));
    expect(words).toHaveLength(1);
    const doc = await newPdf();
    await text.addWordsLayer(doc, doc.addPage([595.28, 841.89]), words);
    const now = await withPdfium({ name: 'x', bytes: await savePdf(doc) }, (d) => d.find(0, 'Схема')[0].boxes[0]);
    const both = (x: 'x' | 'y', w: 'w' | 'h') => Math.max(0, Math.min(was[x] + was[w], now[x] + now[w]) - Math.max(was[x], now[x]));
    expect((both('x', 'w') * both('y', 'h')) / (was.w * was.h)).toBeGreaterThan(0.95);
  });

  it.each([0, 90, 180, 270])('кладёт слова точно на место при повороте %i', async (rotate) => {
    const src = await makePdf({ pages: 1, rotate, text: () => [''] });
    const plan = await text.ocrPlan(src, { force: false });
    expect(plan.pages).toHaveLength(1);
    const words = [
      { text: 'Привет,', x: 100, y: 200, w: 80, h: 16 },
      { text: 'мир!', x: 188, y: 200, w: 50, h: 16 },
    ];
    const { bytes } = await text.applyOcr(src, { pages: [{ index: 0, words, trust: 90 }], replace: true });
    const i = await inspect(bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0]).toBe('Привет, мир!');
    const b = await withPdfium({ name: 'x', bytes }, (d) => d.find(0, 'мир!')[0].boxes[0]);
    expect(b.x).toBeCloseTo(188, 0);
    expect(b.w).toBeGreaterThan(40);
    expect(b.w).toBeLessThan(56);
    expect(b.y).toBeGreaterThan(192);
    expect(b.y).toBeLessThan(206);
    const again = await text.applyOcr({ name: 'x', bytes }, { pages: [{ index: 0, words: [words[0]], trust: 90 }], replace: true });
    expect((await inspect(again.bytes)).text[0]).toBe('Привет,');
  });

  /** Слова страницы на своих местах, но прочитанные «со снимка» */
  const readAs = async (f: Awaited<ReturnType<typeof makePdf>>, line: string) => {
    const boxes = await withPdfium(f, (d) => text.wordsFromGlyphs(d.glyphs(0)));
    const said = line.split(' ');
    expect(boxes).toHaveLength(said.length);
    return boxes.map((b, i) => ({ ...b, text: said[i] }));
  };

  it('обычный текст страницы второй раз не пишет, а недостающее добавляет', async () => {
    const line = 'Стороны договорились о передаче имущества покупателю';
    const f = await makePdf({ pages: 1, text: () => [line] });
    const words = [...(await readAs(f, line)), { text: 'Печать', x: 300, y: 600, w: 60, h: 14 }];
    const r = await text.applyOcr(f, { pages: [{ index: 0, words, trust: 92 }], replace: true });
    expect(r.redrawn).toBe(0);
    const i = await inspect(r.bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0].split(/\s+/)).toEqual([...line.split(' '), 'Печать']);
  });

  it('текст с испорченной кодировкой заменяет вместе со страницей, закладки остаются', async () => {
    const line = 'Стороны договорились о передаче имущества покупателю';
    const f = await makePdf({ pages: 2, text: () => ['Ñòîðîíû äîãîâîðèëèñü î ïåðåäà÷å èìóùåñòâà ïîêóïàòåëþ'], outline: [{ title: 'Раздел', page: 1, children: [] }] as never });
    const words = await readAs(f, line);
    const sure = await text.applyOcr(f, { pages: [{ index: 0, words, trust: 91 }], replace: true });
    expect(sure.redrawn).toBe(1);
    const i = await inspect(sure.bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0]).toBe(line);
    expect(i.text[1]).toContain('Ñòîðîíû');
    expect((await text.stats({ name: 'x', bytes: sure.bytes })).bookmarks).toBe(1);
    expect(new TextDecoder('latin1').decode(sure.bytes).match(/\/Subtype ?\/Image/g)?.length ?? 0).toBeLessThanOrEqual(1);
    // Снимок выглядит так же, как страница до него
    const dark = (b: Uint8Array) => withPdfium({ name: 'x', bytes: b }, (d) => toGray(d.render(0, 1)).reduce((s, v) => s + (v < 128 ? 1 : 0), 0));
    const [was, now] = [await dark(f.bytes), await dark(sure.bytes)];
    expect(was).toBeGreaterThan(300);
    expect(Math.abs(now - was) / was).toBeLessThan(0.25);
    // Неуверенному распознаванию страницу не отдаём
    const unsure = await text.applyOcr(f, { pages: [{ index: 0, words, trust: 40 }], replace: true });
    expect(unsure.redrawn).toBe(0);
    expect((await inspect(unsure.bytes)).text[0]).toContain('Ñòîðîíû');
  });

  it('у скана с видимым штампом меняет старый слой и не трогает штамп', async () => {
    const stamp = 'Документ подписан электронной подписью директора завода';
    const f = await makePdf({ pages: 1, text: () => [stamp] });
    const mine = await readAs(f, stamp);
    const old = await text.applyOcr(f, { pages: [{ index: 0, trust: 50, words: [{ text: 'плохо', x: 80, y: 400, w: 60, h: 12 }] }], replace: false });
    expect((await inspect(old.bytes)).text[0]).toContain('плохо');
    const body = 'Акт приёмки товара составлен двадцатого декабря комиссией'.split(' ').map((t, k) => ({ text: t, x: 60 + (k % 3) * 120, y: 400 + Math.floor(k / 3) * 30, w: 100, h: 12 }));
    const r = await text.applyOcr({ name: 'x', bytes: old.bytes }, { pages: [{ index: 0, trust: 93, words: [...mine, ...body] }], replace: true });
    expect(r.redrawn).toBe(0);
    const words = (await inspect(r.bytes)).text[0].split(/\s+/);
    expect(words).not.toContain('плохо');
    expect(words.filter((w) => w === 'подписью')).toHaveLength(1);
    expect(words).toContain('комиссией');
  });

  it('страницы с текстом пропускает, если не попросили иначе', async () => {
    const f = await makePdf({ pages: 3, blank: [1] });
    expect((await text.ocrPlan(f, { force: false })).pages.map((p) => p.index)).toEqual([1]);
    expect((await text.ocrPlan(f, { force: true })).pages).toHaveLength(3);
  });
});

describe('поиск, сравнение, сведения', () => {
  it('ищет по нескольким файлам, е и ё равны', async () => {
    const a = await makePdf({ name: 'а.pdf', pages: 2, text: (i) => [`Счёт номер ${i + 1}`] });
    const b = await makePdf({ name: 'б.pdf', pages: 1, text: () => [''] });
    const r = await text.searchFiles([a, b], { query: 'счет номер' }, ctx);
    expect(r.hits.map((h) => [h.file, h.page, h.match])).toEqual([[0, 0, 'Счёт номер'], [0, 1, 'Счёт номер']]);
    expect(r.hits[0].boxes.length).toBeGreaterThan(0);
    expect(r.empty).toEqual([1]);
  });

  it('поиску всё равно, какой пробел стоит в документе, а какой напечатали', async () => {
    const spaces = { обычный: ' ', неразрывный: '\u00a0', узкий: '\u202f', тонкий: '\u2009' };
    const missed: string[] = [];
    for (const [there, a] of Object.entries(spaces)) {
      const f = await makePdf({ pages: 1, text: () => [`Пеня${a}0,1${a}% за${a}каждый день`] });
      for (const [here, b] of Object.entries(spaces)) {
        const boxes = await withPdfium(f, (d) => d.find(0, `0,1${b}% за${b}каждый`));
        if (boxes.length !== 1 || boxes[0]!.boxes[0]!.w < 60) missed.push(`в документе ${there}, в поиске ${here}`);
      }
    }
    expect(missed).toEqual([]);
    // Пробелы по краям искать не мешают, а слитно написанное остаётся слитным
    const f = await makePdf({ pages: 1, text: () => ['Пеня 0,1\u00a0% за день'] });
    expect(await withPdfium(f, (d) => [d.find(0, '\u00a0% за ').length, d.find(0, '0,1%').length])).toEqual([1, 0]);
  });

  it('показывает вокруг находки целые слова и различает регистр у буквы Е', async () => {
    const lines = ['Стороны договорились о том, что передача имущества начинается Ежедневно', 'после подписания настоящего документа обеими сторонами без исключения', 'и продолжается до полного исполнения обязательств'];
    const a = await makePdf({ name: 'а.pdf', pages: 1, text: () => lines });
    const [h] = (await text.searchFiles([a], { query: 'Ежедневно', matchCase: true }, ctx)).hits;
    const words = new Set(lines.join(' ').split(' '));
    expect(h.before.startsWith('…')).toBe(true);
    expect(h.after.endsWith('…')).toBe(true);
    for (const w of `${h.before} ${h.after}`.replace(/…/g, ' ').trim().split(/\s+/)) expect(words).toContain(w);
    expect((await text.searchFiles([a], { query: 'ежедневно', matchCase: true }, ctx)).hits).toHaveLength(0);
  });

  it('находит изменения в тексте', async () => {
    const lines = (sum: string, extra: string[] = []) => ['Договор аренды', `Сумма составляет ${sum} рублей в месяц.`, 'Срок действия один год.', ...extra];
    const a = await makePdf({ name: 'было.pdf', pages: 1, text: () => lines('10 000') });
    const b = await makePdf({ name: 'стало.pdf', pages: 1, text: () => lines('15 000', ['Добавлен новый пункт.']) });
    const r = await text.compare(a, b, { visual: false }, ctx);
    expect(r.changes.map((c) => c.kind)).toEqual(['changed', 'added']);
    expect(r.changes[0]).toMatchObject({ before: '10', after: '15' });
    expect(r.changes[1].after).toBe('Добавлен новый пункт.');
    expect(r.similarity).toBeGreaterThan(0.7);
    const rep = await text.compareReport(a, b, r);
    expect((await inspect(rep.bytes)).ok).toBe(true);
  });

  it('сравнивает сканы картинкой', async () => {
    const mk = async (t: string) => (await rasterize(await makePdf({ pages: 1, text: () => ['Скан документа', t] }), { dpi: 90, look: 'gray', quality: 0.9, keepText: false }, ctx))[0];
    const r = await text.compare(await mk('одно'), await mk('совсем другое'), { visual: true }, ctx);
    expect(r.visualOnly).toBe(true);
    expect(r.changes.length).toBeGreaterThan(0);
    const same = await text.compare(await mk('одно'), await mk('одно'), { visual: true }, ctx);
    expect(same.changes).toHaveLength(0);
  });

  it('считает статистику', async () => {
    const s = await text.stats(await makePdf({ pages: 2 }));
    expect(s).toMatchObject({ pages: 2, encrypted: false, images: 0, formats: [{ label: 'A4', count: 2 }] });
    expect(s.words).toBe(2 * 12);
    expect(s.fonts[0]).toMatchObject({ embedded: true });
  });

  it('имя файла из содержимого', async () => {
    const f = await makePdf({ name: 'scan001.pdf', pages: 1, text: () => ['Счёт № 1452 от 03.02.2026'] });
    expect(await text.smartName(f, { template: 'Счёт {текст:№\\s*(\\d+)} ({номер:3})', index: 4 })).toBe('Счёт 1452 (005)');
    expect(await text.smartName(f, { template: '{строка}', index: 0 })).toBe('Счёт № 1452 от 03.02.2026');
  });
});

describe('разбор вёрстки', () => {
  const blocks = async (f: Awaited<ReturnType<typeof makePdf>>) => withPdfium(f, (d) => pageBlocks(d.glyphs(0), d.page(0).width));

  it('заголовок, абзац с переносом, список', async () => {
    const f = await makePdf({
      pages: 1, text: () => [],
      draw: async (d, b) => {
        const p = d.getPage(0);
        const font = await b.file('LiberationSerif-Regular.ttf');
        p.drawText('Общие положения', { x: 60, y: 760, size: 20, font });
        ['Арендодатель передаёт арендатору помещение по дого-', 'вору на срок, указанный в приложении, и обязуется не', 'мешать.'].forEach((t, i) => p.drawText(t, { x: 60, y: 720 - i * 16, size: 12, font }));
        ['1. Первый пункт', '2. Второй пункт'].forEach((t, i) => p.drawText(t, { x: 60, y: 640 - i * 16, size: 12, font }));
      },
    });
    const r = await blocks(f);
    expect(r.map((b) => b.kind)).toEqual(['paragraph', 'paragraph', 'paragraph', 'paragraph']);
    const ps = r.filter((b) => b.kind === 'paragraph');
    expect(ps[0].heading).toBe(1);
    expect(paragraphText(ps[1])).toBe('Арендодатель передаёт арендатору помещение по договору на срок, указанный в приложении, и обязуется не мешать.');
    expect(ps[2].list).toBe('number');
  });

  it('таблица', async () => {
    const rows = [['Товар', 'Кол-во', 'Цена'], ['Бумага', '10', '250,00'], ['Скрепки', '3', '45,50'], ['Папка', '', '99,00']];
    const f = await makePdf({
      pages: 1, text: () => [],
      draw: async (d, b) => {
        const font = await b.file('LiberationSans-Regular.ttf');
        rows.forEach((r, i) => r.forEach((c, k) => c && d.getPage(0).drawText(c, { x: 60 + k * 160, y: 700 - i * 18, size: 11, font })));
      },
    });
    const r = await blocks(f);
    expect(r).toHaveLength(1);
    const t = r[0];
    if (t.kind !== 'table') throw new Error('ожидалась таблица');
    expect(t.rows.map((x) => x.cells.map((c) => c.text))).toEqual(rows);
  });

  it('список с телефонами между двумя абзацами не распадается на строки', async () => {
    const names = ['Белов Игорь Олегович', 'Цой Елена', 'Белов Игорь Олегович', 'Смирнов Алексей', 'Рахимов Тимур', 'Иванов Пётр Сергеевич', 'Петрова Ольга Николаевна', 'Белов Игорь Олегович', 'Смирнов Алексей', 'Мирзаев Акмал Рустамович', 'Рахимов Тимур', 'Рахимов Тимур', 'Соколова Мария Андреевна', 'Смирнов Алексей', 'Иванов Пётр Сергеевич', 'Константинопольская Екатерина', 'Ким Анна', 'Мирзаев Акмал Рустамович', 'Мирзаев Акмал Рустамович', 'Мирзаев Акмал Рустамович'];
    const posts = ['Специалист по закупкам', 'Кассир', 'Начальник отдела кадров', 'Юрист', 'Директор', 'Главный бухгалтер', 'Главный бухгалтер', 'Аналитик', 'Менеджер по продажам', 'Специалист по закупкам', 'Аналитик', 'Технолог производства', 'Юрист', 'Директор', 'Главный бухгалтер', 'Директор', 'Главный бухгалтер', 'Менеджер по продажам', 'Директор', 'Специалист по закупкам'];
    const rows = [['№', 'ФИО', 'Должность', 'Телефон'], ...names.map((n, i) => [`${i + 1}`, n, posts[i], `+998 ${20 + i * 3} ${300 + i * 17} ${10 + i} ${90 - i}`])];
    const f = await makePdf({ pages: 1, text: () => [], draw: async (d, b) => {
      const font = await b.file('LiberationSans-Regular.ttf');
      const put = (t: string, x: number, y: number) => d.getPage(0).drawText(t, { x, y: 842 - y, size: 11, font });
      ['Обязуется передать товар покупателю в срок, указанный договором, а покупатель принимает', 'и оплачивает его на условиях, которые стороны согласовали заранее, если иное не следует', 'из письма или закона.'].forEach((t, i) => put(t, 36, 60 + i * 14));
      rows.forEach((r, i) => r.forEach((c, k) => put(c, [36, 87.5, 295, 467][k], 108 + i * 18)));
      ['Отвечает за убытки, причинённые другой стороне по своей вине, и возмещает их полностью', 'в течение десяти дней.'].forEach((t, i) => put(t, 36, 500 + i * 14));
    } });
    const tables = (await blocks(f)).filter((b) => b.kind === 'table');
    expect(tables.map((t) => t.rows.map((r) => r.cells.map((c) => c.text)))).toEqual([rows]);
  });

  it('рваный край не рвёт предложение, а короткая строка с точкой кончает абзац', async () => {
    const f = await makePdf({ pages: 1, text: () => [], draw: async (d, book) => {
      const font = await book.file('LiberationSans-Regular.ttf');
      ['Участник сада ухаживает за своим участком и', 'помогает на общих грядках не меньше двух часов.', 'Калитка закрыта.', 'Инструменты лежат в сарае, ключ висит у входа на гвозде.'].forEach((t, i) => d.getPage(0).drawText(t, { x: 60, y: 700 - i * 15, size: 11, font }));
    } });
    expect((await blocks(f)).map((b) => b.kind === 'paragraph' && paragraphText(b))).toEqual([
      'Участник сада ухаживает за своим участком и помогает на общих грядках не меньше двух часов.', 'Калитка закрыта.', 'Инструменты лежат в сарае, ключ висит у входа на гвозде.',
    ]);
  });

  it('иероглифы соединяет без пробелов, а слова с пробелом', () => {
    expect(joint('花园', '属于')).toBe('');
    expect(joint('です。', '会員')).toBe('');
    expect(joint('정원은', '돌보는')).toBe(' ');
    expect(joint('PDF', '文件')).toBe(' ');
    const word = (text: string, x: number, w: number) => ({ text, x, y: 0, w, h: 12, by: 10, size: 12, font: 'a', bold: false, italic: false, serif: false, mono: false, color: '#000000', angle: 0 }) as Word;
    expect(toLine([word('每月至少', 0, 48), word('帮忙', 52, 24), word('价格', 110, 24)]).text).toBe('每月至少帮忙 价格');
  });

  it('список коротких слов остаётся списком', async () => {
    const f = await makePdf({ pages: 1, text: () => [], draw: async (d, book) => {
      const font = await book.file('LiberationSans-Regular.ttf');
      ['яблоки', 'груши', 'сливы из сада', 'На общих грядках растут морковь, свёкла, лук и капуста.'].forEach((t, i) => d.getPage(0).drawText(t, { x: 60, y: 700 - i * 15, size: 11, font }));
    } });
    expect((await blocks(f)).length).toBe(4);
  });

  it('две колонки читаются по очереди', async () => {
    const f = await makePdf({
      pages: 1, text: () => [],
      draw: async (d, b) => {
        const font = await b.file('LiberationSerif-Regular.ttf');
        for (let i = 0; i < 14; i++) {
          d.getPage(0).drawText(`Левая колонка, строка номер ${i + 1} текста`, { x: 50, y: 700 - i * 14, size: 11, font });
          d.getPage(0).drawText(`Правая колонка, строка номер ${i + 1} тут`, { x: 320, y: 700 - i * 14, size: 11, font });
        }
      },
    });
    const all = (await blocks(f)).map((b) => (b.kind === 'paragraph' ? paragraphText(b) : 'ТАБЛИЦА')).join('\n');
    expect(all).not.toContain('ТАБЛИЦА');
    expect(all.indexOf('Левая колонка, строка номер 14')).toBeLessThan(all.indexOf('Правая колонка, строка номер 1 '));
  });
});
