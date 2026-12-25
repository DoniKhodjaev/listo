import { beforeAll, describe, expect, it } from 'vitest';
import { PDFName, type PDFDocument } from '@cantoo/pdf-lib';
import { silentCtx as ctx } from '@/core/env';
import { withPdfium } from '@/core/pdfium';
import { pageNumbers, redact } from '@/core/ops/decorate';
import { merge, resize, rotatePages } from '@/core/ops/organize';
import { installNodeEnv } from './node-env';
import { makePdf } from './fixtures';

beforeAll(installNodeEnv);

const N = (s: string) => PDFName.of(s);
const put = (key: string, value: number[]) => (doc: PDFDocument): void => {
  doc.getPage(0).node.set(N(key), doc.context.obj(value));
};

/** Что видно на первой странице: размер, текст и сколько на листе краски */
interface Seen { size: string; ink: number; text: string }
const look = (bytes: Uint8Array): Promise<Seen> => withPdfium({ name: 'x', bytes }, (d) => {
  const { width, height } = d.page(0);
  const r = d.render(0, 2);
  let dark = 0;
  for (let i = 0; i < r.data.length; i += 4) if (r.data[i] < 128) dark++;
  return { size: `${Math.round(width)}×${Math.round(height)}`, ink: dark / 4, text: d.text(0) };
});

describe('испорченная рамка страницы', () => {
  it.each([
    ['обрезка мимо листа', put('CropBox', [1000, 1000, 1200, 1200]), '420×595'],
    ['обрезка нулевого размера', put('CropBox', [0, 0, 0, 0]), '420×595'],
    ['углы записаны наоборот', put('MediaBox', [420, 595, 0, 0]), '420×595'],
    ['лист нулевого размера', put('MediaBox', [0, 0, 0, 0]), '612×792'],
    ['размер из трёх чисел', put('MediaBox', [0, 0, 420]), '612×792'],
    ['размера нет', (doc: PDFDocument): void => { doc.getPage(0).node.delete(N('MediaBox')); }, '612×792'],
    ['начало не в нуле', put('MediaBox', [-100, -50, 420, 595]), '520×645'],
  ] as const)('%s: лист виден, и инструменты с ним работают', async (_, spoil, size) => {
    const f = await makePdf({ pages: 2, size: [420, 595], draw: spoil });
    const plain = await look((await makePdf({ pages: 2, size: [420, 595] })).bytes);
    const same = (now: Seen, want: string) => {
      expect(now.size).toBe(want);
      expect(now.text).toContain('Страница 1');
      expect(now.ink).toBeGreaterThan(plain.ink * 0.4);
    };
    same(await look(f.bytes), size);
    const run = async (r: Promise<{ bytes: Uint8Array }[]>) => look((await r)[0].bytes);
    same(await run(merge([f, f], { bookmarks: false, padOdd: false }, ctx)), size);
    same(await run(rotatePages(f, { angle: 90 })), size.split('×').reverse().join('×'));
    same(await run(resize(f, { paper: 'A5', mode: 'fit', orientation: 'auto' } as never)), '420×595');
    const numbered = await run(pageNumbers(f, { template: 'с. {n}', anchor: 'bc', mirror: false, margin: 10, start: 1, size: 10, color: '#000000', plate: false }));
    same(numbered, size);
    expect(numbered.text).toContain('с. 1');
    const clean = await run(redact(f, { words: 'Страница', black: true }, ctx));
    expect([clean.size, clean.text.includes('Страница'), clean.text.includes('Настоящий')]).toEqual([size, false, true]);
  });
});
