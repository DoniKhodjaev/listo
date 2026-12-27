import fs from 'node:fs';
import path from 'node:path';
import { rgb } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { silentCtx as ctx, type PdfFile } from '@/core/env';
import { loadPdf } from '@/core/doc';
import { Bergamot } from '@/core/bergamot';
import { readLinks, readOutline } from '@/core/outline';
import { pageWords } from '@/core/layout';
import { withPdfium } from '@/core/pdfium';
import { rasterize } from '@/core/ops/decorate';
import { applyTranslation, readMarkup, settleLinks, sideBySide, translatePlan } from '@/core/ops/translate';
import { addLink, darkness, inspect, makePdf } from './fixtures';
import { installNodeEnv } from './node-env';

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
