import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PageScale } from '@/core/measure-pdf';
import type { FileNote } from '@/core/notes';
import type { MeasureObj, Obj } from '@/core/ops/bake';

// Экран просмотра узнаёт ширину окна, как только его загрузили
let ruler: typeof import('@/viewer/measuring');
let marks: typeof import('@/viewer/marks');
beforeAll(async () => {
  vi.stubGlobal('innerWidth', 1400);
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  [ruler, marks] = await Promise.all([import('@/viewer/measuring'), import('@/viewer/marks')]);
});

const wall = (id: string, by: number, more: object = {}) => ({ id, page: 0, kind: 'shape', shape: 'line', stroke: '#bf3420', width: 1.2, size: 10, x: 100, y: 200, w: 200, h: 0, points: [[0, 0], [1, 0]], measure: { what: 'length', by, unit: 'm' }, ...more }) as MeasureObj;
const snap = (objects: Obj[] = []) => ({ source: {} as never, objects, erase: {}, values: {} });

describe('в каком масштабе мерить лист', () => {
  const plan: PageScale = { page: 0, box: { x: 0, y: 0, w: 600, h: 800 }, by: 100, unit: 'mm' };
  const detail: PageScale = { page: 0, box: { x: 300, y: 500, w: 200, h: 200 }, by: 20, unit: 'm' };
  const ask = (more: object = {}) => ruler.scaleFor({ page: 0, liked: 'm', scales: [], marks: [], words: [], ...more });

  it('пока масштаб неизвестен, меряем саму бумагу', () => {
    expect(ask()).toEqual({ by: 1, unit: 'mm', from: 'none' });
    expect(ask({ liked: 'ft' })).toEqual({ by: 1, unit: 'in', from: 'none' });
  });

  it('важнее всего выбор человека, потом запись в файле, готовые измерения, надпись на листе и выбор на соседнем листе', () => {
    const known = { last: { by: 500, unit: 'm' }, words: ['План', 'М 1:50'], marks: marks.marksOf(snap([wall('a', 25)]), []), scales: [plan], set: { by: 200, unit: 'cm' } };
    const from = ['set', 'file', 'mark', 'sheet', 'last'];
    const by = [200, 100, 25, 50, 500];
    const left = ['set', 'scales', 'marks', 'words', 'last'] as const;
    from.forEach((how, i) => expect(ask(Object.fromEntries(left.slice(i).map((k) => [k, known[k]])))).toMatchObject({ from: how, by: by[i] }));
  });

  it('у врезки на том же листе масштаб свой', () => {
    expect(ask({ scales: [plan, detail], at: [100, 100] })).toMatchObject({ by: 100, unit: 'mm' });
    expect(ask({ scales: [plan, detail], at: [350, 600] })).toMatchObject({ by: 20, unit: 'm' });
    // Место ещё не выбрано: отвечаем за самую большую часть листа
    expect(ask({ scales: [detail, plan] })).toMatchObject({ by: 100 });
    expect(ask({ scales: [detail], at: [10, 10] })).toMatchObject({ from: 'none' });
  });

  it('две разные надписи на листе ничего не решают, а равенство в дюймах приносит и единицы', () => {
    expect(ask({ words: ['1:100', 'Узел 1, М 1:20'] })).toMatchObject({ from: 'none' });
    expect(ask({ words: ['SCALE: 1/4" = 1\'-0"'] })).toEqual({ by: 48, unit: 'ft', from: 'sheet' });
  });
});

describe('масштаб поменяли', () => {
  const file: FileNote = { page: 0, at: 3, kind: 'length', box: { x: 90, y: 180, w: 220, h: 30 }, boxes: [], color: '#bf3420', text: 'Стена', width: 1.2, size: 10, points: [100, 200, 300, 200], measure: { what: 'length', by: 1, unit: 'mm' }, replies: [] };

  it('измерения пересчитываются вместе, и чужие тоже: на их месте появляются свои', () => {
    const d = snap([wall('a', 1), wall('b', 20)]);
    const next = ruler.recount(d, marks.marksOf(d, [file]).filter((m) => m.ruler!.measure.by === 1), { by: 100, unit: 'm' });
    expect(next.objects.map((o) => (o as MeasureObj).measure)).toEqual([{ what: 'length', by: 100, unit: 'm' }, { what: 'length', by: 20, unit: 'm' }, { what: 'length', by: 100, unit: 'm' }]);
    expect(next.objects[2]).toMatchObject({ kind: 'shape', text: 'Стена', x: 100, y: 200, w: 200, h: 0, size: 10 });
    expect(next.erase).toEqual({ 0: { notes: [3] } });
  });
});
