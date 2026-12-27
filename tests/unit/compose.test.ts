import { beforeAll, describe, expect, it } from 'vitest';
import { compose } from '@/core/ops/compose';
import { findSheet, flat, polygon, scanFind, scanFlat, type Quad } from '@/core/ops/scan';
import { getOutline } from '@/core/ops/organize';
import type { Raster } from '@/core/env';
import { jpegInfo, pngDpi } from '@/core/picture';
import { encodePng, installNodeEnv } from './node-env';
import { inspect, makePdf } from './fixtures';

beforeAll(installNodeEnv);

describe('доска страниц', () => {
  it('собирает документ из страниц разных файлов, с поворотом и пустым листом', async () => {
    const a = await makePdf({ name: 'а.pdf', pages: 3, text: (i) => [`А${i + 1}`], outline: [{ title: 'Глава', page: 2, children: [] }, { title: 'Лишняя', page: 1, children: [{ title: 'Внутри', page: 0, children: [] }] }] });
    const b = await makePdf({ name: 'б.pdf', pages: 2, size: [400, 300], text: (i) => [`Б${i + 1}`] });
    const [out] = await compose([a, b], { name: 'сборка.pdf', pages: [{ file: 1, page: 1 }, { file: 0, page: 2, turn: 90 }, {}, { file: 0, page: 0 }] });
    const r = await inspect(out.bytes);
    expect(r.ok, r.log).toBe(true);
    expect(r.text.map((t) => t.replace(/\s+/g, ''))).toEqual(['Б2', 'А3', '', 'А1']);
    expect(r.sizes).toEqual([[400, 300], [842, 595], [842, 595], [595, 842]]);
    const o = await getOutline({ name: 'x', bytes: out.bytes });
    expect(o.map((n) => [n.title, n.page])).toEqual([['Глава', 1], ['Внутри', 3]]);
  });

  it('одна и та же страница может стоять несколько раз', async () => {
    const a = await makePdf({ pages: 2, text: (i) => [`А${i + 1}`] });
    const [out] = await compose([a], { name: 'x.pdf', pages: [{ file: 0, page: 1 }, { file: 0, page: 1, turn: 180 }, { file: 0, page: 0 }] });
    const r = await inspect(out.bytes);
    expect(r.ok, r.log).toBe(true);
    expect(r.text.map((t) => t.replace(/\s+/g, ''))).toEqual(['А2', 'А2', 'А1']);
  });

  it('объясняет, почему нельзя сохранить пустой документ', async () => {
    const a = await makePdf();
    await expect(compose([a], { name: 'x.pdf', pages: [] })).rejects.toThrow('ни одной страницы');
    await expect(compose([a], { name: 'x.pdf', pages: [{}] })).rejects.toThrow('только пустые листы');
  });
});

/** «Фото»: лист под углом на цветном столе */
function photo(quad: Quad, table: [number, number, number], w = 640, h = 480): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  const pts = quad.map(([x, y]) => [x * w, y * h]);
  const inside = (x: number, y: number) => pts.every(([ax, ay], i) => {
    const [bx, by] = pts[(i + 1) % 4];
    return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0;
  });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    const shade = 0.82 + (0.18 * x) / w;
    const c = inside(x + 0.5, y + 0.5) ? [238 * shade, 236 * shade, 230 * shade] : table;
    data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255;
  }
  // «Текст» на листе
  for (let k = 0; k < 14; k++) for (let i = 0; i < 90; i++) {
    const u = 0.15 + (i / 90) * 0.7;
    const v = 0.15 + k * 0.05;
    const top = [pts[0][0] + (pts[1][0] - pts[0][0]) * u, pts[0][1] + (pts[1][1] - pts[0][1]) * u];
    const bot = [pts[3][0] + (pts[2][0] - pts[3][0]) * u, pts[3][1] + (pts[2][1] - pts[3][1]) * u];
    const x = Math.round(top[0] + (bot[0] - top[0]) * v);
    const y = Math.round(top[1] + (bot[1] - top[1]) * v);
    if (i % 7) for (const d of [0, 1]) { const p = ((y + d) * w + x) * 4; data[p] = data[p + 1] = data[p + 2] = 40; }
  }
  return { width: w, height: h, data };
}

const far = (a: Quad, b: Quad) => Math.max(...a.map(([x, y], i) => Math.hypot(x - b[i][0], y - b[i][1])));

describe('скан с камеры', () => {
  const real: Quad = [[0.22, 0.1], [0.74, 0.14], [0.86, 0.92], [0.12, 0.86]];

  it.each([['тёмный стол', [60, 48, 40]], ['зелёный коврик', [31, 91, 75]], ['светлое дерево', [205, 160, 100]]] as const)('находит углы листа: %s', (_, table) => {
    const q = findSheet(photo(real, [...table]));
    expect(q).not.toBeNull();
    expect(far(q!, real)).toBeLessThan(0.02);
  });

  it('говорит, что лист не найден, если его нет', async () => {
    const data = new Uint8ClampedArray(300 * 200 * 4).fill(255);
    for (let i = 0; i < 300 * 200; i++) data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 90 + ((i * 7919) % 23);
    const r = await scanFind(encodePng({ width: 300, height: 200, data }));
    expect(r.sure).toBe(false);
    expect(r.quad).toHaveLength(4);
  });

  it('выпрямляет перспективу и поворачивает', async () => {
    const src = photo(real, [31, 91, 75]);
    const r = flat(src, real, 1000);
    // По углам ровного листа — бумага, а не стол
    for (const [x, y] of [[4, 4], [r.width - 5, 4], [r.width - 5, r.height - 5], [4, r.height - 5]]) expect(r.data[(y * r.width + x) * 4]).toBeGreaterThan(150);
    expect(polygon([[0, 0], [2, 0], [2, 2], [0, 2]])).toBe(4);
    const png = encodePng(src);
    const straight = await scanFlat(png, { quad: real, look: 'none' });
    const turned = await scanFlat(png, { quad: real, look: 'bw', turn: 90 });
    expect(turned.width).toBe(straight.height);
    expect(turned.height).toBe(straight.width);
    expect(turned.mime).toBe('image/png');
    await expect(scanFlat(png, { quad: [[0.5, 0.5], [0.5, 0.5], [0.5, 0.5], [0.5, 0.5]], look: 'none' })).rejects.toThrow('Углы листа');
  });

  it('лист со сканера уже ровный: остаётся точка в точку и помнит свой размер', async () => {
    // Letter: у снимка с телефона такие пропорции сошли бы за A4
    const [w, h] = [1275, 1650];
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let x = 100; x < 900; x++) for (let c = 0; c < 3; c++) data[(200 * w + x) * 4 + c] = 0;
    const png = encodePng({ width: w, height: h, data });
    const whole: Quad = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const r = await scanFlat(png, { quad: whole, look: 'none', dpi: 150 });
    expect([r.width, r.height, r.mime, jpegInfo(r.bytes).dpi]).toEqual([w, h, 'image/jpeg', 150]);
    const turned = await scanFlat(png, { quad: whole, look: 'bw', turn: 90, dpi: 150 });
    expect([turned.width, turned.height, pngDpi(turned.bytes)]).toEqual([h, w, 150]);
    // Половина листа остаётся половиной, а уменьшенная картинка для экрана показывает те же пропорции
    const half = await scanFlat(png, { quad: [[0, 0], [1, 0], [1, 0.5], [0, 0.5]], look: 'none', dpi: 150 });
    expect([half.width, half.height]).toEqual([w, h / 2]);
    const shown = await scanFlat(png, { quad: whole, look: 'none', dpi: 150, max: 825 });
    expect([shown.width, shown.height]).toEqual([638, 825]);
  });
});
