import { describe, expect, it } from 'vitest';
import type { Raster } from '@/core/env';
import { eraseStamps } from '@/core/ocr/stamp';
import { toGray } from '@/core/pixels';

type Rgb = [number, number, number];
const DPI = 300;
const [PAPER, BLACK, BLUE, YELLOW]: Rgb[] = [[250, 250, 250], [22, 22, 22], [70, 95, 205], [255, 238, 90]];
const paint = (w: number, h: number, at: (x: number, y: number) => Rgb): Raster => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...at(x, y), 255], (y * w + x) * 4);
  return { width: w, height: h, data };
};
/** Строка чёрных «букв» посередине листа: штрихи по 6 точек, как у обычного текста */
const letter = (x: number, y: number) => x > 40 && x < 560 && Math.abs(y - 200) < 16 && (x + 2) % 15 < 6;
const ring = (x: number, y: number, r = 150) => Math.abs(Math.hypot(x - 300, y - 200) - r) < 5;
const withoutStamps = (r: Raster, dpi: number) => { eraseStamps(r, dpi); return toGray(r); };
const at = (g: Uint8Array, x: number, y: number) => g[y * 600 + x];

describe('Печать поверх текста', () => {
  it('цветной круг, который пересекает строку, исчезает, а буквы под ним остаются', () => {
    const r = paint(600, 400, (x, y) => (letter(x, y) ? BLACK : ring(x, y) ? BLUE : PAPER));
    const g = withoutStamps(r, DPI);
    expect(at(g, 300, 50)).toBe(255);
    expect(at(g, 300, 350)).toBe(255);
    for (let x = 41; x < 560; x += 2) for (let y = 186; y < 214; y += 5) if (letter(x, y)) expect(at(g, x, y)).toBeLessThan(40);
  });

  it('и тёмную печать отличает от чёрных букв', () => {
    const r = paint(600, 400, (x, y) => (letter(x, y) ? BLACK : ring(x, y) ? [34, 42, 125] : PAPER));
    const g = withoutStamps(r, DPI);
    expect(at(g, 300, 50)).toBe(255);
    expect(at(g, 146, 200)).toBe(255);
    expect(at(g, 150, 200)).toBeLessThan(40);
  });

  it('вместе с кругом уходит и надпись внутри печати', () => {
    const inner = (x: number, y: number) => Math.abs(y - 130) < 12 && Math.abs(x - 300) < 80 && x % 20 < 9;
    const r = paint(600, 400, (x, y) => (letter(x, y) ? BLACK : ring(x, y) || inner(x, y) ? BLUE : PAPER));
    expect(at(withoutStamps(r, DPI), 300, 130)).toBe(255);
  });

  it('подпись поверх печати не мешает её найти', () => {
    const pen = (x: number, y: number) => Math.abs(y - (300 - (x - 100) * 0.45)) < 3 && x > 100 && x < 560;
    const inner = (x: number, y: number) => Math.abs(y - 130) < 12 && Math.abs(x - 260) < 30 && x % 20 < 9;
    const r = paint(600, 400, (x, y) => (letter(x, y) ? BLACK : pen(x, y) ? [25, 45, 150] : ring(x, y) || inner(x, y) ? BLUE : PAPER));
    const g = withoutStamps(r, DPI);
    for (const [x, y] of [[260, 130], [300, 50], [120, 291], [540, 102]]) expect(at(g, x, y), `${x} ${y}`).toBeGreaterThan(200);
  });

  it('надписи цветного бланка оставляет, даже если в его клетки впечатан чёрный текст', () => {
    const line = (x: number, y: number) => (y % 60 < 3 || x % 290 < 3) && y < 1190;
    const label = (x: number, y: number) => Math.abs(y - 40) < 10 && x > 20 && x < 200 && x % 20 < 9;
    const typed = (x: number, y: number) => y > 90 && y < 126 && x > 20 && x < 500 && (x + 2) % 15 < 6;
    const r = paint(880, 1200, (x, y) => (typed(x, y) ? BLACK : line(x, y) || label(x, y) ? BLUE : PAPER));
    const before = toGray(r);
    const g = withoutStamps(r, DPI);
    expect(g[40 * 880 + 44]).toBe(before[40 * 880 + 44]);
    expect(g[121 * 880 + 38]).toBeGreaterThan(200);
  });

  it('белые буквы на цветной шапке таблицы оставляет, даже когда к ней примыкают чёрные линии и печать', () => {
    const head = (x: number, y: number) => x > 20 && x < 580 && y > 60 && y < 130;
    const word = (x: number, y: number) => Math.abs(y - 95) < 12 && x > 60 && x < 540 && x % 15 < 6;
    const line = (x: number, y: number) => (Math.abs(y - 131) < 2 || x % 140 < 3) && x > 20 && x < 580 && y > 60;
    const r = paint(600, 400, (x, y) => (word(x, y) ? PAPER : line(x, y) || letter(x, y) ? BLACK : head(x, y) ? [31, 58, 105] : ring(x, y, 120) ? BLUE : PAPER));
    const g = withoutStamps(r, DPI);
    expect(at(g, 300, 95)).toBe(250);
    expect(at(g, 307, 95)).toBeLessThan(90);
    expect(at(g, 299, 319)).toBe(255);
  });

  it('цветной текст, который ничего не закрывает, не трогает', () => {
    const r = paint(600, 400, (x, y) => (letter(x, y) ? BLUE : letter(x, y - 100) ? BLACK : PAPER));
    const before = toGray(r);
    expect(withoutStamps(r, DPI)).toEqual(before);
  });

  it('печать на пустом месте оставляет: её текст тоже можно прочесть', () => {
    const r = paint(600, 400, (x, y) => (ring(x, y, 60) ? BLUE : letter(x, y - 150) ? BLACK : PAPER));
    const before = toGray(r);
    expect(withoutStamps(r, DPI)).toEqual(before);
  });

  it('след маркера под буквами становится бумагой', () => {
    const r = paint(600, 400, (x, y) => (letter(x, y) ? BLACK : Math.abs(y - 200) < 24 && x > 100 && x < 400 ? YELLOW : PAPER));
    const g = withoutStamps(r, DPI);
    expect(at(g, 120, 200)).toBeLessThan(40);
    expect(at(g, 127, 200)).toBeGreaterThan(245);
  });

  it('цветную кайму у чёрных букв, которую рисует плохой сканер, не принимает за печать', () => {
    const r = paint(600, 400, (x, y) => (letter(x, y) ? BLACK : letter(x - 1, y) ? [200, 90, 90] : PAPER));
    const before = toGray(r);
    expect(withoutStamps(r, DPI)).toEqual(before);
  });
});
