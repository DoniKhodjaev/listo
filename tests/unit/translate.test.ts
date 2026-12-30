import fs from 'node:fs';
import path from 'node:path';
import { BlendMode, rgb, type PDFPage } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { env, silentCtx as ctx, type PdfFile, type Raster } from '@/core/env';
import { FontBook, loadPdf, savePdf } from '@/core/doc';
import { Bergamot } from '@/core/bergamot';
import { readLinks, readOutline } from '@/core/outline';
import { pageWords } from '@/core/layout';
import { withPdfium } from '@/core/pdfium';
import { seenGlyphs } from '@/core/scanned';
import { rasterize } from '@/core/ops/decorate';
import { applyTranslation, readMarkup, settleLinks, sideBySide, translatePlan } from '@/core/ops/translate';
import { addLink, darkness, inspect, makePdf } from './fixtures';
import { installNodeEnv } from './node-env';
import { apart, snap, type Line } from './snapped';

beforeAll(installNodeEnv);

/** Лист с заголовком, абзацем, таблицей в линейках и строкой оглавления */
const handbook = () => makePdf({
  pages: 1,
  text: () => [],
  outline: [{ title: 'Garden rules', page: 0, children: [] }],
  draw: async (doc, book) => {
    const page = doc.getPage(0);
    const [bold, plain] = [await book.file('LiberationSans-Bold.ttf'), await book.file('LiberationSans-Regular.ttf')];
    const put = (text: string, x: number, y: number, size = 11, font = plain, color = rgb(0, 0, 0)) => page.drawText(text, { x, y, size, font, color });
    put('Garden rules', 60, 760, 22, bold, rgb(0, 0.25, 0.55));
    put('The garden belongs to everyone who takes care of it. Each member', 60, 720);
    put('looks after one plot and helps with the shared beds.', 60, 705);
    put('Tools and water', 60, 670);
    for (let x = 150; x < 500; x += 4) put('.', x, 670);
    put('12', 510, 670);
    for (const [i, [a, b, c]] of [['Size', 'What is included', 'Price'], ['Small', 'One bed and a watering can', '$40.00'], ['Large', 'Three beds and a compost bin', '$95.00']].entries()) {
      const y = 620 - i * 24;
      put(a, 66, y);
      put(b, 136, y);
      put(c, 406, y);
    }
    for (let i = 0; i < 4; i++) page.drawLine({ start: { x: 60, y: 636 - i * 24 }, end: { x: 480, y: 636 - i * 24 }, thickness: 0.8, color: rgb(0, 0, 0) });
    for (const x of [60, 130, 400, 480]) page.drawLine({ start: { x, y: 636 }, end: { x, y: 564 }, thickness: 0.8, color: rgb(0, 0, 0) });
    addLink(doc, 0, 'https://example.com', [60, 702, 320, 716]);
    doc.setTitle('Garden rules');
  },
});

const WORDS: Record<string, string> = {
  'Garden rules': 'Правила сада',
  'The garden belongs to everyone who takes care of it. Each member looks after one plot and helps with the shared beds.': 'Сад принадлежит всем, кто о нём заботится. Каждый участник ухаживает за своим участком и помогает на общих грядках.',
  'Tools and water': 'Инструменты и вода',
  Size: 'Размер',
  'What is included': 'Что входит',
  Price: 'Цена',
  Small: 'Маленький',
  'One bed and a watering can': 'Одна грядка и лейка',
  Large: 'Большой',
  'Three beds and a compost bin': 'Три грядки и ящик для компоста',
};
const bare = (html: string) => html.replace(/<[^>]*>/g, '');

async function translated(file: PdfFile) {
  const plan = await translatePlan(file, {}, ctx);
  const unknown = plan.units.filter((u) => u.html && !WORDS[bare(u.html)]).map((u) => bare(u.html));
  const r = await applyTranslation(file, { units: plan.units, texts: plan.units.map((u) => WORDS[bare(u.html)] ?? null), titles: plan.titles.map((t) => WORDS[t] ?? t), lang: 'ru' }, ctx);
  return { plan, unknown, r, out: { name: file.name, bytes: r.bytes } };
}
const places = (f: PdfFile) => withPdfium(f, (d) => pageWords(d.glyphs(0)));

/** Доля тёмных точек в рамке, заданной в пунктах от верхнего левого угла */
const ink = (bytes: Uint8Array, x: number, y: number, w: number, h: number, level = 128) => darkness(bytes, 0, x / 595.28, y / 841.89, w / 595.28, h / 841.89, level);

describe('перевод страницы', () => {
  it('делит лист на заголовок, абзац, ячейки и строку оглавления', async () => {
    const plan = await translatePlan(await handbook(), {}, ctx);
    expect(plan.units.map((u) => bare(u.html)).sort()).toEqual(Object.keys(WORDS).sort());
    expect(plan.titles).toEqual(['Garden rules', 'Garden rules']);
    expect(plan.units.find((u) => bare(u.html) === 'Tools and water')?.dots?.char).toBe('.');
    expect(plan.blank).toEqual([]);
  });

  it('ставит перевод на место исходного текста, а числа, линейки и ссылки оставляет', async () => {
    const file = await handbook();
    const { r, out } = await translated(file);
    const info = await inspect(r.bytes);
    const text = info.text[0].replace(/\s+/g, ' ');
    expect(text).toContain('Правила сада');
    expect(text).toContain('Сад принадлежит всем');
    for (const old of ['Garden', 'belongs', 'included', 'compost']) expect(text).not.toContain(old);
    for (const kept of ['12', '$40.00', '$95.00']) expect(text).toContain(kept);
    const [before, after] = [await places(file), await places(out)];
    const [was, now] = [before.find((w) => w.text === 'Garden')!, after.find((w) => w.text === 'Правила')!];
    expect(Math.abs(was.x - now.x)).toBeLessThan(1.5);
    expect(Math.abs(was.by - now.by)).toBeLessThan(1);
    // Перевод не вылезает из своей колонки и не наезжает на цену
    const cell = after.filter((w) => ['компоста', 'лейка'].includes(w.text));
    expect(cell.length).toBe(2);
    for (const w of cell) expect(w.x + w.w).toBeLessThan(400);
    expect(await ink(r.bytes, 62, 841.89 - 637, 416, 3)).toBeGreaterThan(0.2);
    const doc = await loadPdf(out);
    expect(doc.getTitle()).toBe('Правила сада');
    expect(readOutline(doc)[0].title).toBe('Правила сада');
    expect(readLinks(doc).map((l) => l.url)).toEqual(['https://example.com']);
    expect(r.tight).toEqual([]);
  });

  it('номер заголовка по центру едет вместе с ним, а у пункта списка остаётся на своём месте', async () => {
    const file = await makePdf({
      pages: 1,
      text: () => [],
      draw: async (doc, book) => {
        const page = doc.getPage(0);
        const [bold, plain] = [await book.file('LiberationSans-Bold.ttf'), await book.file('LiberationSans-Regular.ttf')];
        const put = (text: string, x: number, y: number, size = 11, font = plain) => page.drawText(text, { x, y, size, font });
        const title = '1. Garden rules';
        put(title, 297.64 - bold.widthOfTextAtSize(title, 16) / 2, 760, 16, bold);
        const date = '24. December 2026';
        put(date, 535 - plain.widthOfTextAtSize(date, 11), 730);
        ['1.1. The garden belongs to everyone who takes care of it, and each member', 'looks after one plot and helps with the shared beds in spring and in', 'autumn, when there is a lot of work.'].forEach((s, i) => put(s, 60, 700 - i * 15));
      },
    });
    const plan = await translatePlan(file, {}, ctx);
    expect(plan.units.map((u) => bare(u.html).slice(0, 18))).toEqual(['1. Garden rules', '24. December 2026', 'The garden belongs']);
    const long = 'Правила большого общего сада для всех';
    const r = await applyTranslation(file, { units: plan.units, texts: [`1. ${long}`, '24 декабря 2026 года', null], titles: [], lang: 'ru' }, ctx);
    const words = await places({ name: file.name, bytes: r.bytes });
    const line = words.filter((w) => Math.abs(w.by - words.find((x) => x.text === 'Правила')!.by) < 1).sort((x, y) => x.x - y.x);
    expect(line.map((w) => w.text).join(' ')).toBe(`1. ${long}`);
    line.slice(1).forEach((w, i) => expect(w.x, w.text).toBeGreaterThan(line[i].x + line[i].w));
    expect(Math.abs((line[0].x + line.at(-1)!.x + line.at(-1)!.w) / 2 - 297.64)).toBeLessThan(2);
    expect(words.filter((w) => w.text === '1.1.').map((w) => w.x)).toEqual((await places(file)).filter((w) => w.text === '1.1.').map((w) => w.x));
  });

  it('на скане закрашивает старые буквы бумагой и сохраняет линейки', async () => {
    const [shot] = await rasterize(await handbook(), { dpi: 150, look: 'color', quality: 0.9, keepText: true }, ctx);
    const file = { name: 'скан.pdf', bytes: shot.bytes };
    const { plan, unknown, r } = await translated(file);
    expect(unknown).toEqual([]);
    expect(plan.units.every((u) => u.cover)).toBe(true);
    const text = (await inspect(r.bytes)).text[0].replace(/\s+/g, ' ');
    expect(text).toContain('Правила сада');
    expect(text).not.toContain('Garden');
    // Заголовок в новом файле короче: там, где кончалось старое слово, теперь чистая бумага
    const old = (await places(file)).find((w) => w.text === 'rules')!;
    const fresh = (await places({ name: 'x', bytes: r.bytes })).find((w) => w.text === 'сада')!;
    if (old.x + old.w > fresh.x + fresh.w + 6) expect(await ink(r.bytes, fresh.x + fresh.w + 3, old.y, old.x + old.w - fresh.x - fresh.w - 3, old.h, 200)).toBeLessThan(0.02);
    const ruler = (bytes: Uint8Array) => Promise.all([636, 612, 588, 564].map((y) => ink(bytes, 62, 841.89 - y - 2, 416, 4, 190)));
    const [before, after] = [await ruler(file.bytes), await ruler(r.bytes)];
    before.forEach((v, i) => {
      expect(v, 'линейка на скане есть').toBeGreaterThan(0.15);
      expect(after[i], `линейка ${i + 1} после перевода`).toBeGreaterThan(v * 0.9);
    });
    const title = plan.units.find((u) => bare(u.html) === 'Garden rules')!;
    expect(title.cover!.length).toBe(2);
  });

  it('на косом снимке клетки таблицы те же, что на прямом, а перевод идёт вдоль строк', async () => {
    const goods = [['1', 'Стол письменный дубовый', 'шт.', '12', '14 350,00'], ['2', 'Кресло офисное чёрное', 'шт.', '18', '9 890,50'], ['3', 'Бумага для принтера', 'пач.', '150', '389,90'], ['4', 'Доставка и подъём', 'усл.', '1', '18 500,00'], ['5', 'Сборка мебели', 'усл.', '2', '24 000,00']];
    const right = { right: true } as const;
    const lines: Line[] = [['№', 38, 70], ['Наименование', 90, 70], ['Ед.', 225, 70], ['Число', 256, 70], ['Цена, руб.', 312, 70], ...goods.flatMap(([n, name, unit, count, price], i): Line[] => {
      const y = 90 + i * 20;
      return [[n, 40, y], [name, 55, y], [unit, 219, y], [count, 285, y, 11, 'Serif-Regular', right], [price, 365, y, 11, 'Serif-Regular', right]];
    })];
    const draw = (p: PDFPage) => {
      for (let i = 0; i < 7; i++) p.drawLine({ start: { x: 34, y: 244 - i * 20 }, end: { x: 372, y: 244 - i * 20 }, thickness: 0.7 });
      for (const x of [34, 51, 212, 250, 292, 372]) p.drawLine({ start: { x, y: 244 }, end: { x, y: 124 }, thickness: 0.7 });
    };
    for (const tilt of [0, 1.5, -1.5, 4, -4]) {
      const { units } = await translatePlan(await snap(lines, { tilt, draw }), {}, ctx);
      // Номер и название стоят рядом, но между ними линейка: это две клетки
      expect(units.map((u) => bare(u.html)), `${tilt}°`).toEqual(['Наименование', ...goods.map((g) => g[1]), 'Ед.', ...goods.map((g) => g[2]), 'Число', 'Цена, руб.']);
      for (const u of units) expect(Math.abs((u.turn?.deg ?? 0) - tilt), `${tilt}° ${bare(u.html)}`).toBeLessThan(0.3);
    }
    // Базовая линия перевода повёрнута вместе с листом
    const file = await snap(lines, { tilt: 4, draw });
    const plan = await translatePlan(file, {}, ctx);
    const r = await applyTranslation(file, { units: plan.units, texts: plan.units.map((u) => (bare(u.html) === 'Стол письменный дубовый' ? 'Oak writing desk' : null)), titles: [], lang: 'en' }, ctx);
    const words = (await places({ name: 'x', bytes: r.bytes })).filter((w) => ['Oak', 'writing', 'desk'].includes(w.text));
    const old = (await places(file)).find((w) => w.text === 'Стол')!;
    expect(words.map((w) => w.text)).toEqual(['Oak', 'writing', 'desk']);
    for (const w of words) expect(Math.abs(w.angle - 4)).toBeLessThan(0.3);
    expect(Math.hypot(words[0].x - old.x, words[0].by - old.by)).toBeLessThan(2);
  });

  it('тень на листе и цветная шапка без линеек не склеивают соседние клетки', async () => {
    const lines: Line[] = [
      ['Договор поставки составлен в двух экземплярах на русском языке', 40, 40], ['Ед.', 60, 70], ['Кол-во', 86, 70], ['Цена', 131, 70],
      ...[['шт.', '12', '350'], ['пач.', '150', '389'], ['усл.', '1', '185']].flatMap(([unit, count, price], i): Line[] => [[unit, 60, 90 + i * 20], [count, 86, 90 + i * 20], [price, 131, 90 + i * 20]]),
    ];
    const draw = (p: PDFPage) => {
      // Левый край листа в тени, а вертикальные линейки в шапке не напечатаны
      for (let i = 0; i < 30; i++) p.drawRectangle({ x: 40 + i * 4, y: 170, width: 4, height: 74, color: rgb(0.5 + i * 0.016, 0.5 + i * 0.016, 0.5 + i * 0.016), opacity: 0.9, blendMode: BlendMode.Multiply });
      for (const x of [54, 83, 125, 160]) p.drawLine({ start: { x, y: 224 }, end: { x, y: 164 }, thickness: 0.7 });
    };
    for (const tilt of [0, 3]) {
      const { units } = await translatePlan(await snap(lines, { tilt, draw }), {}, ctx);
      expect(units.map((u) => bare(u.html)), `${tilt}°`).toEqual(['Договор поставки составлен в двух экземплярах на русском языке', 'Ед.', 'шт.', 'пач.', 'усл.', 'Кол-во', 'Цена']);
    }
  });

  it.each([['маркер', 11, 18], ['маркер', 11, 13.2], ['маркер', 13, 15.6], ['рамка', 11, 18], ['рамка', 9, 15], ['рамка вокруг каждого слова', 11, 18]])('слова, которые выделил %s, остаются в своём предложении: буквы %s, шаг строк %s', async (look, size, step) => {
    const lines = ['The tenant must pay the rent [before the fifth day] of every month,', 'otherwise the landlord may ask for a [penalty of two percent] for each', 'day of the delay until [the whole] debt has been paid.'];
    const file = await makePdf({ pages: 1, text: () => [], draw: async (doc, book) => {
      const page = doc.getPage(0);
      const font = await book.file('LiberationSans-Regular.ttf');
      const each = look === 'рамка вокруг каждого слова';
      for (const [i, line] of lines.entries()) {
        const y = 720 - i * step;
        let [x, from, open] = [40, 0, false];
        for (const word of line.split(' ')) {
          const text = word.replace(/[[\]]/g, '');
          const wide = font.widthOfTextAtSize(text, size);
          open ||= word[0] === '[';
          if (word[0] === '[' || each) from = x - 1.5;
          const box = { x: from, y: y - size * 0.27, width: x + wide + 1.5 - from, height: size * 1.2 };
          if (open && (word.at(-1) === ']' || each)) page.drawRectangle(look === 'маркер' ? { ...box, color: rgb(1, 0.93, 0.3), blendMode: BlendMode.Multiply } : { ...box, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 0.7 });
          open &&= word.at(-1) !== ']';
          page.drawText(text, { x, y, size, font });
          // Строка растянута по ширине, поэтому просветы шире обычных
          x += wide + size * 0.42;
        }
      }
    } });
    expect((await translatePlan(file, {}, ctx)).units.map((u) => bare(u.html))).toEqual([lines.join(' ').replace(/[[\]]/g, '')]);
  });

  it('скан рядом с набранным текстом: слова снимка уходят из-под перевода, а ссылка на них переезжает', async () => {
    const lines: Line[] = [['Приложение к договору', 50, 95], ['Сумма 14 350,00 рублей', 50, 115]];
    const doc = await loadPdf(await snap(lines, { put: async (d, page, r) => {
      page.drawImage(await d.embedJpg(await env().encodeImage(r, 'image/jpeg', 0.95)), { x: 0, y: 0, width: 420, height: 300 });
      const font = await new FontBook(d).file('LiberationSerif-Regular.ttf');
      for (let i = 0; i < 4; i++) page.drawText('Стороны подтверждают, что сведения верны', { x: 50, y: 120 - i * 16, size: 11, font });
    } }));
    addLink(doc, 0, 'https://example.com', [50, 200, 160, 216]);
    const file = { name: 'скан.pdf', bytes: await savePdf(doc) };
    const { units } = await translatePlan(file, {}, ctx);
    const r = await applyTranslation(file, { units, texts: units.map((u) => bare(u.html).replace('Приложение к договору', 'Annex')), titles: [], lang: 'en' }, ctx);
    const text = (await inspect(r.bytes)).text[0];
    expect(text).toContain('Annex');
    expect(text).not.toContain('Приложение');
    expect(readLinks(await loadPdf({ name: 'x', bytes: r.bytes })).filter((l) => l.url)).toHaveLength(1);
  });

  it('клетки одной строки не становятся строками одной клетки', async () => {
    const goods = [['1', 'Стол письменный', '14 350,00'], ['2', 'Кресло офисное', '9 890,50'], ['3', 'Бумага для принтера', '389,90']];
    const lines: Line[] = [
      // Строка над таблицей разбита на две части, поэтому таблица начинается с неё, а длинная строка под ней накрывает первые две колонки
      ['ООО «Северный Ветер»', 40, 32], ['Банк «Капитал»', 280, 32], ['Плательщик: Кравцов Илья Андреевич', 40, 60], ['№', 44, 84], ['Наименование', 64, 84], ['Цена, руб.', 312, 84],
      ...goods.flatMap(([n, name, price], i): Line[] => [[n, 46, 104 + i * 20], [name, 64, 104 + i * 20], [price, 365, 104 + i * 20, 11, 'Serif-Regular', { right: true }]]),
      ['Итого:', 270, 164], ['24 630,40', 365, 164, 11, 'Serif-Regular', { right: true }],
    ];
    const draw = (p: PDFPage) => {
      for (let i = 0; i < 6; i++) p.drawLine({ start: { x: 38, y: 230 - i * 20 }, end: { x: 372, y: 230 - i * 20 }, thickness: 0.7 });
      for (const x of [38, 59, 306, 372]) p.drawLine({ start: { x, y: 230 }, end: { x, y: x > 59 || x < 40 ? 130 : 150 }, thickness: 0.7 });
    };
    const { units } = await translatePlan(await snap(lines, { draw }), {}, ctx);
    expect(units.map((u) => bare(u.html)).sort()).toEqual(['Банк «Капитал»', 'Бумага для принтера', 'Итого:', 'Кресло офисное', 'Наименование', 'ООО «Северный Ветер»', 'Плательщик: Кравцов Илья Андреевич', 'Стол письменный', 'Цена, руб.']);
  });

  it('слово уходит из-под перевода, даже если распознаватель обвёл его намного выше букв', async () => {
    const lines: Line[] = [['Договор поставки товара', 50, 95], ['Сумма платежа', 50, 150], ['14 350,00 рублей', 50, 170]];
    for (const tall of [1, 2.4]) {
      const { units } = await translatePlan(await snap(lines, { tall }), {}, ctx);
      expect(units.flatMap((u) => u.cover ?? []), `рамки выше в ${tall}`).toHaveLength(8);
    }
  });

  it('лист без слов снимка: буквы ушли, а бумага и линейки те же, что в готовом файле', async () => {
    const draw = (p: PDFPage) => [80, 100, 120].forEach((y) => p.drawLine({ start: { x: 40, y: 300 - y }, end: { x: 380, y: 300 - y }, thickness: 0.8 }));
    const file = await snap([['Договор поставки товара', 50, 95], ['Сумма 14 350,00 рублей', 50, 115]], { draw });
    await withPdfium(file, async (d) => {
      const { patches } = await seenGlyphs(d, 0);
      const [bare, exact, was] = [d.bared(0, 2, patches), await d.view(0, 2, { erase: { scan: patches } }), d.render(0, 2)];
      /** Средняя яркость куска и самая тёмная его точка: зерно под стёртыми словами у двух листов разное, а бумага одна */
      const look = (r: Raster) => {
        const list = Array.from({ length: 14 * 2 * 300 }, (_, i) => r.data[((170 + ((i / 300) | 0)) * r.width + 90 + (i % 300)) * 4]);
        return [list.reduce((a, b) => a + b) / list.length, Math.min(...list)];
      };
      const [[a, dark], [b, least], [, letters]] = [look(bare), look(exact), look(was)];
      expect(letters).toBeLessThan(80);
      expect(Math.abs(a - b)).toBeLessThan(1);
      expect(dark).toBeGreaterThan(least - 10);
      expect(apart(bare, was, { x: 200, y: 70, w: 180, h: 60 }, 2)).toBe(0);
    });
  });

  it('ставит оригинал и перевод рядом', async () => {
    const file = await handbook();
    const { out } = await translated(file);
    const [pair] = await sideBySide(file, out, { name: 'пара.pdf' });
    const info = await inspect(pair.bytes);
    expect(info.pages).toBe(1);
    expect(info.text[0]).toContain('Garden rules');
    expect(info.text[0]).toContain('Правила сада');
  });
});

describe('разметка перевода', () => {
  it('держит начертание слов и склеивает слово со знаком другого начертания', () => {
    const [a, b, c] = readMarkup('Один <span i="1">жирный</span>, ещё &amp; хвост', 2);
    expect(a).toEqual([{ text: 'Один', s: 0 }]);
    expect(b).toEqual([{ text: 'жирный', s: 1 }, { text: ',', s: 0 }]);
    expect(c).toEqual([{ text: 'ещё', s: 0 }]);
  });
  it('ссылка стоит ровно на адресе, а запятая после ссылки в неё не попадает', () => {
    const unit = (html: string) => ({ html, styles: [{}, { href: 'x' }] }) as unknown as Parameters<typeof settleLinks>[1];
    const say = (from: string, to: string) => settleLinks(readMarkup(to, 2), unit(from)).map((c) => c.map((b) => (b.s ? `[${b.text}]` : b.text)).join('')).join(' ');
    expect(say('Write to <span i="1">a@b.com</span>.', 'Напишите <span i="1">на a@b.com.</span>')).toBe('Напишите на [a@b.com].');
    expect(say('See <span i="1">our website</span>, please', 'Смотрите <span i="1">наш сайт,</span> пожалуйста')).toBe('Смотрите [наш] [сайт], пожалуйста');
    expect(say('Read <span i="1">the rules</span>', '<span i="1">Правила</span> прочитайте')).toBe('[Правила] прочитайте');
  });
  it('незнакомый номер стиля не ломает вёрстку', () => {
    expect(readMarkup('<span i="7">слово</span>', 2)).toEqual([[{ text: 'слово', s: 0 }]]);
  });
});

describe('словарь', () => {
  const dir = path.resolve('node_modules/@langle/mt-en-ru');
  it.skipIf(!fs.existsSync(dir))('переводит и держит разметку', async () => {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as { gemmPrecision: string; files: Record<string, { parts: { path: string }[] }> };
    const engine = await Bergamot.open(fs.readFileSync(path.resolve('node_modules/@anylang/bergamot-wasm/build/bergamot-translator-worker.wasm')));
    engine.load('en-ru', m.gemmPrecision, Object.fromEntries(Object.entries(m.files).map(([k, f]) => [k, new Uint8Array(Buffer.concat(f.parts.map((p) => fs.readFileSync(path.join(dir, p.path)))))])));
    const [a, b] = engine.translate('en-ru', ['The garden is open every day.', 'Please close the <span i="1">gate</span>.']);
    expect(a).toMatch(/сад/i);
    expect(a).toMatch(/кажд/i);
    expect(b).toMatch(/<span i="1">[^<]*ворот[^<]*<\/span>/i);
  });
});
