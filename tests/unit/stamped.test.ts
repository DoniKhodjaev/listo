import { BlendMode, rgb, type PDFPage } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Raster } from '@/core/env';
import type { Box } from '@/core/pdfium';
import { installNodeEnv } from './node-env';
import { DPI, H, shoot, snap, swap, type Line, type Shot } from './snapped';

beforeAll(installNodeEnv);

const BLUE = rgb(0.3, 0.38, 0.78);
/** Печать: толстое кольцо, тонкое внутри и надпись. Она ложится на строки 100, 114 и 128. Буквы надписи рисуем линиями, чтобы в слой текста они не попали. */
const stamp = (page: PDFPage) => {
  const ink = { borderColor: BLUE, color: BLUE, blendMode: BlendMode.Multiply };
  for (const [size, borderWidth] of [[44, 2.4], [30, 1]]) page.drawCircle({ x: 230, y: H - 112, size, borderWidth, borderColor: BLUE, blendMode: BlendMode.Multiply });
  [...'НЕТНЕ'].forEach((c, i) => {
    const [x, y] = [208 + i * 9.4, H - 119];
    if (c !== 'Т') page.drawRectangle({ ...ink, borderWidth: 0, x, y, width: 1.8, height: 10 });
    if (c === 'Н') page.drawRectangle({ ...ink, borderWidth: 0, x: x + 5, y, width: 1.8, height: 10 });
    if (c === 'Т') page.drawRectangle({ ...ink, borderWidth: 0, x: x + 2.6, y, width: 1.8, height: 10 });
    for (const v of { Н: [4.2], Е: [0, 4.2, 8.4], Т: [8.4] }[c]!) page.drawRectangle({ ...ink, borderWidth: 0, x, y: y + v, width: 6.8, height: 1.6 });
  });
};
const page = (word: string, year = '2025'): Line[] => [
  [`Общество в лице директора ${year} года Анны Сергеевны,`, 50, 100],
  [`действующей на основании ${word} и договора, далее`, 50, 114],
  ['заключили настоящий договор о следующем.', 50, 128],
];
const o: Shot = { plain: true, colored: true, draw: stamp };
/** Где стоит печать */
const seal: Box = { x: 183, y: 65, w: 94, h: 94 };

/** Насколько два снимка расходятся: в среднем и сколько точек разошлось так, что это видно */
function differ(a: Raster, b: Raster, box: Box): { mean: number; seen: number } {
  const k = DPI / 72;
  let [sum, seen, n] = [0, 0, 0];
  for (let y = Math.round(box.y * k); y < (box.y + box.h) * k; y++) for (let x = Math.round(box.x * k); x < (box.x + box.w) * k; x++) {
    const p = (y * a.width + x) * 4;
    const d = Math.max(...[0, 1, 2].map((c) => Math.abs(a.data[p + c] - b.data[p + c])));
    [sum, seen, n] = [sum + d, seen + +(d > 60), n + 1];
  }
  return { mean: sum / n, seen };
}

describe('слово, на котором стоит печать', () => {
  it('меняется, а печать остаётся целой', async () => {
    const file = await snap(page('устава'), o);
    const [before, after, truth] = await Promise.all([file.bytes, await swap(file, 'устава', 'приказа'), (await snap(page('приказа'), o)).bytes].map((b) => shoot(b)));
    const [was, now] = [differ(before, truth, seal), differ(after, truth, seal)];
    expect(was.seen).toBeGreaterThan(200);
    expect(now.mean / was.mean).toBeLessThan(0.3);
    expect(now.seen).toBeLessThan(was.seen * 0.1);
  });

  it('уходит, а печать под ним продолжается', async () => {
    const lines = (word: string): Line[] => [['Стороны заключили настоящий договор', 50, 60], [word, 212, 114]];
    const file = await snap(lines('устава'), o);
    const [before, after, truth] = await Promise.all([file.bytes, await swap(file, 'устава', ''), (await snap(lines(''), o)).bytes].map((b) => shoot(b)));
    const [was, now] = [differ(before, truth, seal), differ(after, truth, seal)];
    expect(now.mean / was.mean).toBeLessThan(0.32);
    expect(now.seen).toBeLessThan(was.seen * 0.15);
  });

  it('сдвигается вслед за соседом, а печать стоит', async () => {
    const lines = (word: string): Line[] => [[`Общество в ${word} директора 2025 года Анны,`, 50, 100], ...page('устава').slice(1)];
    const file = await snap(lines('лице'), o);
    const [before, after, truth] = await Promise.all([file.bytes, await swap(file, 'лице', 'качестве'), (await snap(lines('качестве'), o)).bytes].map((b) => shoot(b)));
    const [was, now] = [differ(before, truth, seal), differ(after, truth, seal)];
    expect(was.seen).toBeGreaterThan(200);
    expect(now.mean / was.mean).toBeLessThan(0.3);
    expect(now.seen).toBeLessThan(was.seen * 0.1);
  });
});

it('синее слово в чёрной строке меняется и остаётся синим', async () => {
  // Само слово рисуем поверх: в строке на его месте пусто
  const lines = (name: string): Line[] => [['Подробнее на сайте', 50, 100], [name, 146, 100, 11, 'Serif-Regular', { color: [0.05, 0.2, 0.8] }], ['в разделе новостей', 200, 100]];
  const own: Shot = { plain: true, colored: true };
  const file = await snap(lines('поставка'), own);
  const [before, after, truth] = await Promise.all([file.bytes, await swap(file, 'поставка', 'перевозка'), (await snap(lines('перевозка'), own)).bytes].map((b) => shoot(b)));
  const word: Box = { x: 140, y: 88, w: 56, h: 18 };
  expect(differ(after, truth, word).mean / differ(before, truth, word).mean).toBeLessThan(0.25);
});
