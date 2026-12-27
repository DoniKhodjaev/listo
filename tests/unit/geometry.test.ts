import { describe, expect, it } from 'vitest';
import type { MarkObj, MeasureObj, ShapeObj } from '@/core/ops/bake';
import { layLines, stretchGap } from '@/core/fonts';
import { absolute, angleTo, around, fromPoints, fromStrokes, outer, sizeFrom, snap, spin, stretch, turnWith } from '@/editor/geometry';

const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);
/** Где на странице оказался угол повёрнутой рамки */
const corner = (o: { x: number; y: number; w: number; h: number; angle?: number }, fx: number, fy: number) => {
  const [dx, dy] = spin((fx - 0.5) * o.w, (fy - 0.5) * o.h, o.angle);
  return [o.x + o.w / 2 + dx, o.y + o.h / 2 + dy];
};

describe('геометрия редактора', () => {
  it('тянем за угол: противоположный стоит на месте при любом повороте', () => {
    for (const angle of [0, 30, 90, 215]) {
      const o = { x: 100, y: 80, w: 120, h: 60, angle };
      const r = { ...stretch(o, 'se', 14, 23), angle };
      const [a, b] = [corner(o, 0, 0), corner(r, 0, 0)];
      near(a[0], b[0]);
      near(a[1], b[1]);
      // А сам угол уехал ровно за курсором
      const [c, d] = [corner(o, 1, 1), corner(r, 1, 1)];
      near(d[0] - c[0], 14);
      near(d[1] - c[1], 23);
    }
  });

  it('с сохранением пропорций и от центра', () => {
    const r = stretch({ x: 0, y: 0, w: 100, h: 50 }, 'e', 50, 0, { keep: true });
    near(r.w / r.h, 2);
    near(r.x, 0);
    near(r.y + r.h / 2, 25);
    const c = stretch({ x: 0, y: 0, w: 100, h: 50 }, 'se', 10, 10, { center: true });
    near(c.x + c.w / 2, 50);
    near(c.w, 120);
  });

  it('меньше минимума не сжимается и не выворачивается', () => {
    const r = stretch({ x: 0, y: 0, w: 100, h: 50 }, 'se', -500, -500);
    expect([r.w, r.h]).toEqual([4, 4]);
    near(r.x, 0);
  });

  it('угол поворота прилипает к прямым и к шагу', () => {
    const o = { x: 0, y: 0, w: 10, h: 10 };
    expect(angleTo(o, [5, -50])).toBe(0);
    expect(angleTo(o, [55, 5])).toBe(90);
    expect(angleTo(o, [5.5, -50])).toBe(0);
    expect(angleTo(o, [40, -40], 15)).toBe(45);
  });

  it('четыре поворота листа возвращают объект на место', () => {
    const [W, H] = [595, 842];
    const mark: MarkObj = { id: 'm', page: 0, kind: 'mark', style: 'highlight', color: '#ffe066', x: 10, y: 20, w: 100, h: 12, boxes: [{ x: 10, y: 20, w: 100, h: 12 }] };
    const shape: ShapeObj = { id: 's', page: 0, kind: 'shape', shape: 'rect', width: 1, x: 40, y: 700, w: 90, h: 30, angle: 20 };
    for (const o of [mark, shape]) {
      let r = o;
      for (let i = 0; i < 4; i++) r = turnWith(r, i % 2 ? W : H);
      near(r.x, o.x);
      near(r.y, o.y);
      expect(r.angle ?? 0).toBeCloseTo(o.angle ?? 0);
    }
    const once = turnWith(mark, H);
    expect(once.boxes[0]).toEqual({ x: H - 20 - 12, y: 10, w: 12, h: 100 });
  });

  it('измерение поворачивается вместе с листом по точкам: подпись не ложится набок', () => {
    const [W, H] = [600, 800];
    const wall = { id: 'm', page: 0, kind: 'shape', shape: 'line', stroke: '#bf3420', width: 1, measure: { what: 'length', by: 100, unit: 'm' }, ...fromPoints([[100, 200], [300, 260]]) } as MeasureObj;
    const once = turnWith(wall, H);
    expect(once.angle).toBeUndefined();
    absolute(once).flat().forEach((v, i) => near(v, [H - 200, 100, H - 260, 300][i]));
    let r = wall;
    for (let i = 0; i < 4; i++) r = turnWith(r, i % 2 ? W : H);
    absolute(r).flat().forEach((v, i) => near(v, [100, 200, 300, 260][i]));
  });

  it('рамки, точки и штрихи', () => {
    const r = outer({ x: 0, y: 0, w: 100, h: 20, angle: 90 });
    near(r.w, 20);
    near(r.h, 100);
    near(around([{ x: 0, y: 0, w: 10, h: 10 }, { x: 50, y: 5, w: 10, h: 10 }]).w, 60);
    expect(fromPoints([[10, 5], [10, 25]])).toMatchObject({ x: 10, y: 5, w: 0, h: 20, points: [[0, 0], [0, 1]] });
    expect(fromStrokes([[0, 0, 0.5, 20, 10, 0.9]])).toMatchObject({ w: 20, h: 10, strokes: [[0, 0, 0.5, 1, 1, 0.9]] });
    const s = sizeFrom({ x: 0, y: 0, w: 100, h: 20 }, 60, 40, 1, 0);
    expect(s).toEqual({ x: 40, y: 0, w: 60, h: 40 });
  });

  it('притягивание выбирает ближайшую линию', () => {
    expect(snap({ x: 97, y: 40, w: 20, h: 10 }, [100, 119], [], 4)).toMatchObject({ dx: 2, gx: 119 });
    expect(snap({ x: 50, y: 40, w: 20, h: 10 }, [100], [100], 4)).toEqual({ dx: 0, dy: 0, gx: undefined, gy: undefined });
  });
});

describe('строки по ширине', () => {
  const measure = (s: string) => s.length;
  it('последняя строка абзаца не растягивается', () => {
    const lines = layLines('аа бб вв гг\nдд', 6, measure);
    expect(lines).toEqual(['аа бб', 'вв гг\n', 'дд\n']);
    expect(lines.map((l) => stretchGap(l, 6, measure(l.trimEnd())))).toEqual([1, 0, 0]);
  });
});
