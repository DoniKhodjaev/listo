import { beforeAll, describe, expect, it } from 'vitest';
import { silentCtx as ctx } from '@/core/env';
import { loadPdf } from '@/core/doc';
import { readOutline } from '@/core/outline';
import { parseGroups, parsePages } from '@/core/pages';
import { compactRange } from '@/core/qpdf';
import { interleave } from '@/core/ops/compose';
import * as org from '@/core/ops/organize';
import { installNodeEnv } from './node-env';
import { addLink, darkness, inspect, makePdf } from './fixtures';

beforeAll(installNodeEnv);

describe('номера страниц', () => {
  it('разбирает диапазоны, чётность и обратный порядок', () => {
    expect(parsePages('1-3, 5, 8-', 10)).toEqual([0, 1, 2, 4, 7, 8, 9]);
    expect(parsePages('', 3)).toEqual([0, 1, 2]);
    expect(parsePages('чет', 5)).toEqual([1, 3]);
    expect(parsePages('нечёт', 5)).toEqual([0, 2, 4]);
    expect(parsePages('3-1', 5)).toEqual([2, 1, 0]);
    expect(parsePages('последняя', 7)).toEqual([6]);
    expect(parsePages('-2', 7)).toEqual([0, 1]);
    expect(() => parsePages('9', 3)).toThrow(/нет: в файле 3/);
    expect(() => parsePages('абв', 3)).toThrow(/Не понял/);
    expect(parseGroups('1-2; 3, 5', 6)).toEqual([[0, 1], [2, 4]]);
    expect(compactRange([0, 1, 2, 5, 4, 3, 7])).toBe('1-3,6-4,8');
  });
});

describe('сборка и разрезание', () => {
  it('объединяет файлы и делает закладки по именам', async () => {
    const a = await makePdf({ name: 'Акт.pdf', pages: 3, outline: [{ title: 'Раздел', page: 1, children: [] }] });
    const b = await makePdf({ name: 'Счёт.pdf', pages: 2, text: (i) => [`Счёт лист ${i + 1}`] });
    const [r] = await org.merge([a, b], { bookmarks: true, padOdd: false }, ctx);
    const info = await inspect(r.bytes);
    expect(info).toMatchObject({ ok: true, pages: 5 });
    expect(info.text[3]).toContain('Счёт лист 1');
    const tree = readOutline(await loadPdf({ name: 'm', bytes: r.bytes }));
    expect(tree.map((t) => [t.title, t.page])).toEqual([['Акт', 0], ['Счёт', 3]]);
    expect(tree[0].children[0]).toMatchObject({ title: 'Раздел', page: 1 });
  });

  it('добавляет пустую страницу после нечётного файла', async () => {
    const a = await makePdf({ pages: 3 });
    const [r] = await org.merge([a, await makePdf({ pages: 1 })], { bookmarks: false, padOdd: true }, ctx);
    const info = await inspect(r.bytes);
    expect(info.pages).toBe(5);
    expect(info.text[3]).toBe('');
  });

  it('чередует лицевые и оборотные стороны', async () => {
    const front = await makePdf({ pages: 2, text: (i) => [`Лицо ${i + 1}`] });
    const back = await makePdf({ pages: 2, text: (i) => [`Оборот ${i + 1}`] });
    const [r] = await interleave([front, back], { reverseSecond: true });
    expect((await inspect(r.bytes)).text).toEqual(['Лицо 1', 'Оборот 2', 'Лицо 2', 'Оборот 1']);
  });

  it.each([
    [{ mode: 'every', every: 2 }, [2, 2, 1]],
    [{ mode: 'ranges', ranges: '1-3; 5' }, [3, 1]],
    [{ mode: 'parity' }, [3, 2]],
    [{ mode: 'text', text: 'страница 3' }, [2, 3]],
    [{ mode: 'size', sizeMb: 0.05 }, null],
  ] as const)('разрезает: %o', async (o, sizes) => {
    const f = await makePdf({ pages: 5 });
    const out = await org.split(f, o as org.SplitOptions, ctx);
    const infos = await Promise.all(out.map((x) => inspect(x.bytes)));
    expect(infos.every((i) => i.ok)).toBe(true);
    if (sizes) expect(infos.map((i) => i.pages)).toEqual(sizes);
    else expect(infos.reduce((s, i) => s + i.pages, 0)).toBe(5);
    expect(new Set(out.map((x) => x.name)).size).toBe(out.length);
  });

  it('разрезает по закладкам и по пустым страницам', async () => {
    const f = await makePdf({ pages: 5, blank: [2], outline: [{ title: 'Введение', page: 0, children: [] }, { title: 'Глава / 1', page: 3, children: [] }] });
    const byMarks = await org.split(f, { mode: 'bookmarks' }, ctx);
    expect(byMarks.map((x) => x.name)).toEqual(['тест — 1 Введение.pdf', 'тест — 2 Глава 1.pdf']);
    const byBlank = await org.split(f, { mode: 'blank' }, ctx);
    expect(await Promise.all(byBlank.map(async (x) => (await inspect(x.bytes)).pages))).toEqual([2, 2]);
  });

  it('удаляет, вытаскивает, переставляет и поворачивает', async () => {
    const f = await makePdf({ pages: 4 });
    expect((await inspect((await org.deletePages(f, { pages: '2' }))[0].bytes)).text.map((t) => t.split('\n')[0])).toEqual(['Страница 1', 'Страница 3', 'Страница 4']);
    expect((await inspect((await org.extractPages(f, { pages: '4,1' }))[0].bytes)).text.map((t) => t.split('\n')[0])).toEqual(['Страница 4', 'Страница 1']);
    expect(await org.extractPages(f, { pages: '1-3', separate: true })).toHaveLength(3);
    expect((await inspect((await org.reorder(f, { mode: 'reverse' }))[0].bytes)).text[0]).toContain('Страница 4');
    expect((await inspect((await org.reorder(f, { mode: 'repeat', times: 2 }))[0].bytes)).pages).toBe(8);
    const rot = await inspect((await org.rotatePages(f, { angle: 90, pages: '1' }))[0].bytes);
    expect(rot.sizes[0]).toEqual([842, 595]);
    expect(rot.sizes[1]).toEqual([595, 842]);
    await expect(org.deletePages(f, { pages: '1-4' })).rejects.toThrow(/все страницы/);
  });

  it('вставляет пустые, убирает пустые и повторы', async () => {
    const f = await makePdf({ pages: 3 });
    const withBlank = (await org.insertBlank(f, { where: 'every', every: 1 }))[0];
    expect((await inspect(withBlank.bytes)).pages).toBe(6);
    const clean = (await org.removeBlank({ name: 'b.pdf', bytes: withBlank.bytes }, { sensitivity: 3 }))[0];
    expect((await inspect(clean.bytes)).pages).toBe(3);
    const twice = (await org.reorder(f, { mode: 'repeat', times: 3 }))[0];
    const uniq = (await org.removeDuplicates({ name: 'd.pdf', bytes: twice.bytes }, { tolerance: 1 }, ctx))[0];
    expect((await inspect(uniq.bytes)).pages).toBe(3);
  });
});

describe('вёрстка', () => {
  it('несколько страниц на листе, брошюра, плакат, лента', async () => {
    const f = await makePdf({ pages: 5 });
    const n = await inspect((await org.nup(f, { perSheet: 4, paper: 'A4', orientation: 'auto', margin: 5, gap: 3, border: true, order: 'rows' }))[0].bytes);
    expect(n).toMatchObject({ ok: true, pages: 2 });
    expect(n.text[0]).toContain('Страница 4');
    const two = await inspect((await org.nup(f, { perSheet: 2, paper: 'A4', orientation: 'auto', margin: 5, gap: 3, border: false, order: 'rows' }))[0].bytes);
    expect(two.sizes[0]).toEqual([842, 595]);
    const b = await inspect((await org.booklet(f, { paper: 'A4', margin: 5, gutter: 0, rtl: false }))[0].bytes);
    expect(b).toMatchObject({ ok: true, pages: 4 });
    expect(b.text[1]).toContain('Страница 2');
    const p = await inspect((await org.poster(f, { cols: 2, rows: 2, paper: 'A4', overlap: 10, marks: true }))[0].bytes);
    expect(p).toMatchObject({ ok: true, pages: 20 });
    const long = await inspect((await org.longPage(f, { gap: 0, direction: 'vertical', background: '#ffffff' }))[0].bytes);
    expect(long.pages).toBe(1);
    expect(long.sizes[0][1]).toBe(Math.round(841.89 * 5));
  });

  it.each([0, 90, 180, 270])('повёрнутая на %i° страница не разворачивается при вёрстке', async (rotate) => {
    const f = await makePdf({ pages: 1, rotate, size: [600, 800] });
    const before = await darkness(f.bytes, 0, 0, 0, 0.5, 0.5);
    const [r] = await org.resize(f, { paper: 'custom', width: rotate % 180 ? (800 * 25.4) / 72 : (600 * 25.4) / 72, height: rotate % 180 ? (600 * 25.4) / 72 : (800 * 25.4) / 72, orientation: 'auto', fit: 'fit' });
    expect((await inspect(r.bytes)).ok).toBe(true);
    expect(await darkness(r.bytes, 0, 0, 0, 0.5, 0.5)).toBeCloseTo(before, 3);
    const [l] = await org.longPage(f, { gap: 0, direction: 'vertical', background: '#ffffff' });
    expect(await darkness(l.bytes, 0, 0, 0, 0.5, 0.5)).toBeCloseTo(before, 3);
  });

  it('обрезает поля и действительно стирает лишнее', async () => {
    const f = await makePdf({ pages: 1, draw: async (doc, book) => doc.getPage(0).drawText('Колонтитул внизу', { x: 60, y: 30, size: 10, font: await book.file('LiberationSans-Regular.ttf') }) });
    const auto = await inspect((await org.crop(await makePdf({ pages: 1 }), { mode: 'auto', pad: 5 }))[0].bytes);
    expect(auto.sizes[0][1]).toBeLessThan(150);
    const kept = await inspect((await org.crop(f, { mode: 'manual', bottom: 30 }))[0].bytes);
    expect(kept.sizes[0][1]).toBe(Math.round(841.89 - (30 * 72) / 25.4));
    const erased = (await org.crop(f, { mode: 'manual', bottom: 30, erase: true }))[0].bytes;
    const { runQpdf } = await import('@/core/qpdf');
    const raw = await runQpdf([erased], ['--qdf', '--object-streams=disable', '{0}', '{out}']);
    expect((await inspect(raw.out!)).text[0]).not.toContain('Колонтитул');
    expect((await inspect(raw.out!)).text[0]).toContain('договор');
  });

  it('меняет формат и поля, ссылка остаётся на своём месте', async () => {
    const f = await makePdf({ pages: 1, draw: (doc) => void addLink(doc, 0, 'https://example.com') });
    const [r] = await org.resize(f, { paper: 'A5', orientation: 'auto', fit: 'fit' });
    const info = await inspect(r.bytes);
    expect(info.sizes[0]).toEqual([420, 595]);
    const doc = await loadPdf({ name: 'r', bytes: r.bytes });
    const rect = doc.getPage(0).node.Annots()!.lookup(0) as never as { lookup(k: unknown): { asArray(): { asNumber(): number }[] } };
    const { PDFName } = await import('@cantoo/pdf-lib');
    expect(rect.lookup(PDFName.of('Rect')).asArray()[0].asNumber()).toBeCloseTo(60 * 0.7071, 0);
    const [m] = await org.addMargins(f, { top: 10, right: 0, bottom: 0, left: 20, mirror: false, keepSize: false });
    expect((await inspect(m.bytes)).sizes[0]).toEqual([Math.round(595.28 + (20 * 72) / 25.4), Math.round(841.89 + (10 * 72) / 25.4)]);
  });

  it('режет развороты пополам в правильном порядке', async () => {
    const f = await makePdf({
      pages: 1, size: [842, 595], text: () => [],
      draw: async (doc, book) => {
        const font = await book.file('LiberationSans-Regular.ttf');
        doc.getPage(0).drawText('Левая', { x: 100, y: 300, size: 30, font });
        doc.getPage(0).drawText('Правая', { x: 550, y: 300, size: 30, font });
      },
    });
    const r = await inspect((await org.splitSpreads(f, { direction: 'vertical', rtl: false, skipPortrait: true, overlap: 0 }))[0].bytes);
    expect(r.sizes).toEqual([[421, 595], [421, 595]]);
    expect(r.ok).toBe(true);
  });

  it('находит перекос скана', async () => {
    const f = await makePdf({ pages: 1, text: () => Array.from({ length: 24 }, () => 'Строка текста для проверки наклона страницы документа') });
    const { transformPage } = org;
    const { chain, rotate, translate } = await import('@/core/matrix');
    const doc = await loadPdf(f);
    transformPage(doc.getPage(0), chain(translate(-297, -421), rotate(-3), translate(297, 421)), 595, 842);
    const { savePdf } = await import('@/core/doc');
    const crooked = { name: 'c.pdf', bytes: await savePdf(doc) };
    const [r] = await org.deskew(crooked, {}, ctx);
    expect(r.note).toContain('выровнено страниц: 1');
    const { withPdfium } = await import('@/core/pdfium');
    const angle = await withPdfium({ name: 'r', bytes: r.bytes }, (d) => d.glyphs(0).find((g) => g.c === 'т')!.angle);
    expect(Math.min(angle, 360 - angle)).toBeLessThan(0.3);
  });
});
