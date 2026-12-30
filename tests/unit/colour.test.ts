import { BlendMode, rgb, type PDFPage } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { env, type Raster } from '@/core/env';
import { installNodeEnv } from './node-env';
import { DPI, H, shoot, snap, swap, W, type Line, type Shot } from './snapped';

beforeAll(installNodeEnv);

const channels = (hex: string) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255) as [number, number, number];
/** Обычный снимок листа чуть бледнее самой краски, а здесь она во всю силу: в чистом красном от зелёного и синего не остаётся ничего */
const full: NonNullable<Shot['put']> = async (doc, page, r) => {
  const data = r.data.map((v, i) => (i % 4 === 3 ? v : ((v / 255 - 0.14) / 0.86) * 255));
  page.drawImage(await doc.embedJpg(await env().encodeImage({ ...r, data }, 'image/jpeg', 0.9)), { x: 0, y: 0, width: W, height: H });
};
/** Насколько отличаются строки двух снимков, по всем трём цветам */
const apart = (a: Raster, b: Raster) => {
  let sum = 0;
  for (let y = Math.round((80 * DPI) / 72); y < (106 * DPI) / 72; y++) for (let x = 0; x < a.width; x++) for (let c = 0; c < 3; c++) sum += Math.abs(a.data[(y * a.width + x) * 4 + c] - b.data[(y * a.width + x) * 4 + c]);
  return sum;
};
/** Какая доля разницы между прежней строкой и нужной осталась после замены */
async function left(line: (name: string) => Line[], o: Shot): Promise<number> {
  const file = await snap(line('Кравцов'), o);
  const [before, after, truth] = await Promise.all([file.bytes, await swap(file, 'Кравцов', 'Орловский'), (await snap(line('Орловский'), o)).bytes].map((x) => shoot(x)));
  return apart(after, truth) / apart(before, truth);
}
const line = (name: string): Line[] => [['Договор подписал', 40, 60, 12], [`Директор ${name} Михаил Ильич`, 60, 95, 12, 'Sans-Bold']];
const over = (p: PDFPage, paper: string, blendMode: BlendMode) => p.drawRectangle({ x: 40, y: H - 108, width: 340, height: 30, color: rgb(...channels(paper)), blendMode });

describe('слово на цветной бумаге', () => {
  it.each(['#0070c0', '#ff0000', '#000000'])('белые буквы на полосе %s', async (paper) => {
    // Чёрные буквы на белом становятся белыми на чёрном, а чёрное потом красим
    const draw = (p: PDFPage) => {
      over(p, '#ffffff', BlendMode.Difference);
      over(p, paper, BlendMode.Screen);
    };
    expect(await left(line, { plain: true, colored: true, draw, put: full, seed: paper })).toBeLessThan(0.25);
  });
  it.each(['#ff0000', '#ffc000', '#00b0f0'])('чёрные буквы на %s', async (paper) => {
    expect(await left(line, { plain: true, colored: true, draw: (p) => over(p, paper, BlendMode.Multiply), put: full, seed: paper })).toBeLessThan(0.25);
  });
  it.each(['#4cff3b', '#ff961f'])('слово под маркером %s', async (paper) => {
    // Зерно бумаги под новым словом другое, и совсем ноль не выйдет
    expect(await left(line, { colored: true, draw: (p) => over(p, paper, BlendMode.Multiply), put: full, seed: paper })).toBeLessThan(0.4);
  });
  it('на тёмной полосе зерно стёртого места такое же, как вокруг него, а не как на белом листе', async () => {
    const head = (name: string): Line[] => [['Название товара', 50, 95, 12, 'Sans-Bold'], [name, 200, 95, 12, 'Sans-Bold'], ['Цена', 320, 95, 12, 'Sans-Bold']];
    const o: Shot = { colored: true, seed: 'полоса', draw: (p) => {
      over(p, '#ffffff', BlendMode.Difference);
      over(p, '#1a5aa6', BlendMode.Screen);
    } };
    const [after, truth] = await Promise.all([await swap(await snap(head('Количество'), o), 'Количество', 'Остаток'), (await snap(head('Остаток'), o)).bytes].map((x) => shoot(x)));
    /** Разброс точек там, где стоял конец прежнего слова */
    const grain = (r: Raster, c: number) => {
      const list: number[] = [];
      for (let y = Math.round((87 * DPI) / 72); y < (95 * DPI) / 72; y++) for (let x = Math.round((257 * DPI) / 72); x < (269 * DPI) / 72; x++) list.push(r.data[(y * r.width + x) * 4 + c]);
      const mean = list.reduce((n, v) => n + v, 0) / list.length;
      return Math.sqrt(list.reduce((n, v) => n + (v - mean) ** 2, 0) / list.length);
    };
    for (const c of [0, 1, 2]) {
      expect(grain(after, c)).toBeLessThan(grain(truth, c) * 1.5);
      expect(grain(after, c)).toBeGreaterThan(grain(truth, c) * 0.5);
    }
  });
});
