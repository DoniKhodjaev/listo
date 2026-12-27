import { PDFName, type PDFDocument } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { withPdfium } from '@/core/pdfium';
import type { Point } from '@/core/measure';
import { Net } from '@/viewer/snap';
import { installNodeEnv } from './node-env';
import { makePdf } from './fixtures';

beforeAll(installNodeEnv);

const N = PDFName.of;
const H = 841.89;
/** Нарисовать на странице готовыми командами PDF */
const draw = (doc: PDFDocument, ops: string, resources?: object) => {
  const page = doc.getPage(0);
  page.node.set(N('Contents'), doc.context.register(doc.context.stream(ops)));
  if (resources) page.node.set(N('Resources'), doc.context.obj(resources as never));
};
const lines = async (ops: string, more: object = {}, form?: string) => {
  const f = await makePdf({ pages: 1, text: () => [''], ...more, draw: (doc: PDFDocument) => draw(doc, ops, form ? { XObject: { F: doc.context.register(doc.context.stream(form, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1000, 1000], Matrix: [2, 0, 0, 2, 10, 20] })) } } : undefined) });
  const flat = await withPdfium(f, (d) => d.strokes(0));
  return Array.from({ length: flat.length / 4 }, (_, i) => [...flat.slice(i * 4, i * 4 + 4)].map((v) => Math.round(v * 10) / 10));
};
const y = (v: number) => Math.round((H - v) * 10) / 10;

describe('линии чертежа', () => {
  it('отрезки и стороны рамок — в видимых координатах листа', async () => {
    expect(await lines('100 700 m 300 700 l S')).toEqual([[100, y(700), 300, y(700)]]);
    const box = await lines('100 500 50 80 re S');
    expect(box).toHaveLength(4);
    expect(box.map(([a, b, c, d]) => Math.round(Math.hypot(c - a, d - b))).sort()).toEqual([50, 50, 80, 80]);
    // Контур, который замкнула команда h, замкнут и для нас
    expect(await lines('0 0 m 100 0 l 100 100 l h S')).toHaveLength(3);
  });

  it('повёрнутый лист и матрицы внутри форм учтены', async () => {
    expect(await lines('100 700 m 300 700 l S', { rotate: 90 })).toEqual([[700, 100, 700, 300]]);
    expect(await lines('q 1 0 0 1 5 0 cm /F Do Q', {}, '10 10 m 60 10 l S')).toEqual([[35, y(40), 135, y(40)]]);
    expect(await lines('2 0 0 2 0 0 cm 10 10 m 60 10 l S')).toEqual([[20, y(20), 120, y(20)]]);
  });

  it('у кривых берём только концы, а невидимое обрезание не берём вовсе', async () => {
    expect(await lines('100 100 m 100 200 200 200 200 100 c S')).toEqual([[100, y(100), 100, y(100)], [200, y(100), 200, y(100)]]);
    expect(await lines('0 0 300 300 re W n 10 10 m 20 10 l S')).toEqual([[10, y(10), 20, y(10)]]);
  });
});

describe('прилипание к чертежу', () => {
  /** Комната 200 на 100 и перегородка посередине */
  const room = Float32Array.from([[100, 100, 300, 100], [300, 100, 300, 200], [300, 200, 100, 200], [100, 200, 100, 100], [200, 90, 200, 210], [400, 400, 500, 500]].flat());
  const net = new Net(room);
  const near = ({ at, how }: { at: Point; how: string }) => [how, Math.round(at[0] * 100) / 100, Math.round(at[1] * 100) / 100];

  it('углы и пересечения ловятся раньше линий', () => {
    expect(near(net.catch([102, 97], 6))).toEqual(['end', 100, 100]);
    expect(near(net.catch([203, 103], 6))).toEqual(['cross', 200, 100]);
    expect(near(net.catch([150, 104], 6))).toEqual(['line', 150, 100]);
    expect(near(net.catch([452, 448], 6))).toEqual(['line', 450, 450]);
    expect(near(net.catch([150, 150], 6))).toEqual(['free', 150, 150]);
  });

  it('от первой точки ловится и перпендикуляр к стене', () => {
    expect(near(net.catch([153, 102], 6, { from: [150, 160] }))).toEqual(['foot', 150, 100]);
    // Далеко от перпендикуляра остаётся просто линия
    expect(near(net.catch([170, 102], 6, { from: [150, 160] }))).toEqual(['line', 170, 100]);
  });

  it('точки других измерений тоже ловятся', () => {
    expect(near(net.catch([151, 149], 6, { more: [[150, 150]] }))).toEqual(['end', 150, 150]);
  });

  it('с Shift линия идёт ровно и упирается в стену, а не мимо неё', () => {
    expect(near(net.catch([240, 154], 6, { from: [150, 150], straight: true }))).toEqual(['free', 240, 150]);
    expect(near(net.catch([297, 154], 6, { from: [150, 150], straight: true }))).toEqual(['cross', 300, 150]);
    const [, x, d] = near(net.catch([350, 352], 6, { from: [150, 150], straight: true }));
    expect(x).toBe(d);
  });

  it('без чертежа под руками точка остаётся там, где её поставили', () => {
    expect(near(new Net(new Float32Array()).catch([10.5, 20.25], 6))).toEqual(['free', 10.5, 20.25]);
  });

  it('на листе с сотней тысяч линий отвечает сразу', () => {
    const many = new Float32Array(400_000);
    for (let i = 0; i < 100_000; i++) many.set([(i * 7.3) % 2300, (i * 3.1) % 3300, ((i * 7.3) % 2300) + (i % 90), ((i * 3.1) % 3300) + (i % 70)], i * 4);
    const big = new Net(many);
    const start = performance.now();
    for (let i = 0; i < 200; i++) big.catch([i * 11, i * 16], 8, { from: [0, 0] });
    expect(performance.now() - start).toBeLessThan(600);
  });
});
