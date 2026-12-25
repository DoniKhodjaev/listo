import { beforeAll, describe, expect, it } from 'vitest';
import { silentCtx as ctx } from '@/core/env';
import { loadPdf } from '@/core/doc';
import { readOutline, type OutlineNode } from '@/core/outline';
import { withPdfium } from '@/core/pdfium';
import { assemble, checkPdf, runQpdf } from '@/core/qpdf';
import { interleave } from '@/core/ops/compose';
import { deletePages, extractPages, merge, split } from '@/core/ops/organize';
import { protect } from '@/core/ops/security';
import { installNodeEnv } from './node-env';
import { makePdf } from './fixtures';

beforeAll(installNodeEnv);

const textOf = (bytes: Uint8Array, page = 0) => withPdfium({ name: 'x', bytes }, (d) => d.text(page).split('\n')[0].trim());
const pagesOf = (bytes: Uint8Array) => withPdfium({ name: 'x', bytes }, (d) => d.pageCount);
const marks = async (bytes: Uint8Array) => {
  const flat = (nodes: OutlineNode[]): string[] => nodes.flatMap((n) => [`${n.title}:${n.page}`, ...flat(n.children)]);
  return flat(readOutline(await loadPdf({ name: 'x', bytes })));
};

describe('много страниц и файлов', () => {
  it('режет тысячу страниц по одной', async () => {
    const f = await makePdf({ pages: 1000 });
    const parts = await split(f, { mode: 'every', every: 1 }, ctx);
    expect(parts).toHaveLength(1000);
    for (const i of [0, 9, 10, 499, 999]) expect(await textOf(parts[i].bytes)).toBe(`Страница ${i + 1}`);
    expect(parts[998].name).toContain('0999 стр 999');
    expect((await checkPdf(parts[500].bytes)).ok).toBe(true);
    const bySize = await split(f, { mode: 'size', sizeMb: 0.2 }, ctx);
    expect(bySize.length).toBeGreaterThan(3);
    expect((await Promise.all(bySize.map((p) => pagesOf(p.bytes)))).reduce((a, b) => a + b, 0)).toBe(1000);
    const some = await extractPages(f, { pages: '1000, 3-5', separate: true });
    expect(await Promise.all(some.map((p) => textOf(p.bytes)))).toEqual(['Страница 1000', 'Страница 3', 'Страница 4', 'Страница 5']);
    expect(some[0].name).toContain('стр 1000');
  });

  it('склеивает сотни файлов и перемешивает длинные', async () => {
    const files = Array.from({ length: 6 }, () => makePdf({ pages: 1 }));
    const six = await Promise.all(files);
    const many = Array.from({ length: 600 }, (_, i) => ({ ...six[i % 6], name: `${i}.pdf`, bytes: six[i % 6].bytes.slice() }));
    const [all] = await merge(many, { bookmarks: true, padOdd: false }, ctx);
    expect(await pagesOf(all.bytes)).toBe(600);
    expect(await marks(all.bytes)).toHaveLength(600);
    const [a, b] = await Promise.all([makePdf({ pages: 800, text: (i) => [`Лицо ${i + 1}`] }), makePdf({ pages: 800, text: (i) => [`Оборот ${i + 1}`] })]);
    const [mixed] = await interleave([a, b], { reverseSecond: true });
    expect(await pagesOf(mixed.bytes)).toBe(1600);
    expect(await textOf(mixed.bytes, 1598)).toBe('Лицо 800');
    expect(await textOf(mixed.bytes, 1599)).toBe('Оборот 1');
  });

  it('движок выдерживает долгую работу', async () => {
    const f = await makePdf({ pages: 1 });
    for (let i = 0; i < 900; i++) expect((await assemble([{ bytes: f.bytes, pages: [0] }])).length).toBeGreaterThan(500);
  });

  it('пароль может быть любым: с пробелами, русским, похожим на команду', async () => {
    const f = await makePdf({ pages: 1 });
    for (const password of ['два  слова', ' пробел в начале', '@собака', '--encrypt', '{0}', '"кавычки\'']) {
      const [locked] = await protect(f, { openPassword: password, allowPrint: 'full', allowCopy: true, allowEdit: true, allowComments: true, allowForms: true, allowAssemble: true, algorithm: 'aes256' });
      const open = (p: string) => runQpdf([locked.bytes], [`--password=${p}`, '--decrypt', '{0}', '{out}']);
      expect((await open(password)).out, password).toBeTruthy();
      expect((await open('мимо')).out, password).toBeNull();
    }
  });
});

describe('закладки у части документа', () => {
  const node = (title: string, page: number, children: OutlineNode[] = []): OutlineNode => ({ title, page, children });
  const book = () => makePdf({ pages: 6, outline: [node('Введение', 0), node('Глава 1', 1, [node('1.1', 2), node('1.2', 3)]), node('Глава 2', 4, [node('2.1', 5)])] as never });

  it('в каждом куске остаются только свои', async () => {
    const [a, b, c] = await split(await book(), { mode: 'every', every: 2 }, ctx);
    expect(await marks(a.bytes)).toEqual(['Введение:0', 'Глава 1:1']);
    // Начало главы осталось в прошлом куске, но её разделы здесь: глава ведёт к первому из них
    expect(await marks(b.bytes)).toEqual(['Глава 1:0', '1.1:0', '1.2:1']);
    expect(await marks(c.bytes)).toEqual(['Глава 2:0', '2.1:1']);
    const chapters = await split(await book(), { mode: 'bookmarks' }, ctx);
    expect(await marks(chapters[1].bytes)).toEqual(['Глава 1:0', '1.1:1', '1.2:2']);
  });

  it('после удаления страниц мёртвых закладок нет', async () => {
    const [r] = await deletePages(await book(), { pages: '1, 5-6' });
    expect(await marks(r.bytes)).toEqual(['Глава 1:0', '1.1:1', '1.2:2']);
    expect((await checkPdf(r.bytes)).ok).toBe(true);
  });
});
