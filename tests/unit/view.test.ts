import { beforeAll, describe, expect, it, vi } from 'vitest';
import { toLine, type Line, type Word } from '@/core/layout';
import type { FileNote } from '@/core/notes';
import type { Obj } from '@/core/ops/bake';
import { rowsOf, shownBox, toSheet, toShown, turned, type Turn } from '@/viewer/spread';

// Экран просмотра узнаёт ширину окна, как только его загрузили
let pick: typeof import('@/viewer/pick');
let marks: typeof import('@/viewer/marks');
beforeAll(async () => {
  vi.stubGlobal('innerWidth', 1400);
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  [pick, marks] = await Promise.all([import('@/viewer/pick'), import('@/viewer/marks')]);
});

const word = (text: string, x: number, y: number): Word => ({ text, x, y, w: text.length * 6, h: 12, by: y + 10, size: 12, font: 'Arial', bold: false, italic: false, serif: false, mono: false, color: '#000000', angle: 0 });
const sheet = (n: number): Line[] => [toLine([word(`Лист${n}`, 50, 100), word('начало', 92, 100)]), toLine([word('середина', 50, 116)]), toLine([word('конец', 50, 132)])];

describe('листы на экране', () => {
  const A4 = { width: 595, height: 842 };
  const wide = { width: 842, height: 595 };

  it('по одному, разворотами и разворотами с обложкой', () => {
    const pages = [A4, A4, wide, A4];
    expect(rowsOf(pages, 'one', 0).map((r) => r.pages)).toEqual([[0], [1], [2], [3]]);
    const two = rowsOf(pages, 'two', 0);
    expect(two.map((r) => r.pages)).toEqual([[0, 1], [2, 3]]);
    expect(two[1]).toMatchObject({ w: 842 + 595, h: 842 });
    // Обложка справа, последний лист без пары слева: на пустой половине тоже есть место
    const cover = rowsOf(pages, 'cover', 0);
    expect(cover.map((r) => r.pages)).toEqual([[0], [1, 2], [3]]);
    expect(cover[0]).toMatchObject({ before: 595, w: 1190 });
    expect(cover[2]).toMatchObject({ after: 595, w: 1190 });
    expect(rowsOf([A4], 'cover', 0)).toEqual([{ pages: [0], w: 1190, h: 842, before: 595 }]);
  });

  it.each<Turn>([0, 90, 180, 270])('поворот показа на %i: место на листе не теряется', (turn) => {
    const size = turned(A4, turn);
    expect(size).toEqual(turn % 180 ? { w: 842, h: 595 } : { w: 595, h: 842 });
    for (const p of [[0, 0], [595, 842], [100, 30]] as [number, number][]) {
      const [x, y] = toShown(p, A4, turn);
      expect(x >= 0 && x <= size.w && y >= 0 && y <= size.h).toBe(true);
      expect(toSheet([x, y], A4, turn)).toEqual(p);
    }
    const b = shownBox({ x: 100, y: 30, w: 200, h: 12 }, A4, turn);
    expect([b.w, b.h]).toEqual(turn % 180 ? [12, 200] : [200, 12]);
  });

  it('повёрнутый вправо лист: верхний левый угол уходит направо вверх', () => {
    expect(toShown([0, 0], A4, 90)).toEqual([842, 0]);
    expect(toShown([0, 0], A4, 270)).toEqual([0, 595]);
  });
});

describe('выделение через листы', () => {
  const book = [sheet(1), sheet(2), sheet(3)];

  it('идёт от места на одном листе до места на другом, в любую сторону', () => {
    const a = { page: 0, spot: { line: 1, word: 0, at: 4 } };
    const b = { page: 2, spot: { line: 0, word: 0, at: 5 } };
    const parts = pick.between((p) => book[p], a, b);
    expect(parts.map((p) => [p.page, p.text])).toEqual([[0, 'дина\nконец'], [1, 'Лист2 начало\nсередина\nконец'], [2, 'Лист3']]);
    expect(pick.between((p) => book[p], b, a)).toEqual(parts);
    // Рамка последнего слова не длиннее самого слова
    expect(parts[1].boxes[2]).toEqual({ x: 50, y: 132, w: 30, h: 12 });
  });

  it('края листа и листы, которых ещё не читали', () => {
    const all = pick.between((p) => book[p], { page: 0, spot: 'start' }, { page: 2, spot: 'end' });
    expect(all.map((p) => p.boxes.length)).toEqual([3, 3, 3]);
    const some = pick.between((p) => (p === 1 ? undefined : book[p]), { page: 0, spot: 'end' }, { page: 2, spot: 'start' });
    expect(some).toEqual([]);
    expect(pick.between(() => [], { page: 0, spot: 'start' }, { page: 2, spot: 'end' })).toEqual([]);
  });

  it('слово, строка и текст под маркером', () => {
    const lines = book[0];
    const take = (what: 'word' | 'line') => pick.between((p) => book[p], ...pick.around(lines, 0, { line: 0, word: 1, at: 3 }, what)).map((p) => p.text);
    expect(take('word')).toEqual(['начало']);
    expect(take('line')).toEqual(['Лист1 начало']);
    expect(pick.textUnder(lines, [{ x: 90, y: 100, w: 40, h: 12 }, { x: 50, y: 116, w: 100, h: 12 }])).toBe('начало середина');
  });
});

describe('пометки', () => {
  const note = (o: Partial<FileNote>): FileNote => ({ page: 0, at: 0, kind: 'highlight', box: { x: 50, y: 100, w: 200, h: 60 }, boxes: [{ x: 50, y: 100, w: 200, h: 60 }], text: '', replies: [], ...o });
  const snap = (objects: Obj[] = [], erase = {}) => ({ source: {} as never, objects, erase, values: {} });

  it('свои и из файла идут по порядку чтения, убранное не показываем', () => {
    const own = { id: 'a', page: 0, kind: 'mark', style: 'strike', color: '#000000', boxes: [{ x: 50, y: 20, w: 40, h: 12 }], x: 50, y: 20, w: 40, h: 12 } as Obj;
    const stamp = { id: 'b', page: 0, kind: 'pdf', asset: 'x', x: 0, y: 0, w: 10, h: 10 } as unknown as Obj;
    const list = marks.marksOf(snap([own, stamp], { 1: { notes: [4] } }), [note({ at: 2 }), note({ page: 1, at: 4 }), note({ page: 1, at: 5 })]);
    expect(list.map((m) => [m.key, m.kind, m.page])).toEqual([['a', 'strike', 0], ['f0:2', 'highlight', 0], ['f1:5', 'highlight', 1]]);
  });

  it('под курсором ловится та, что меньше, а рисунок ловится по линии', () => {
    const list = marks.marksOf(snap(), [
      note({ at: 0 }), note({ at: 1, kind: 'note', box: { x: 60, y: 110, w: 20, h: 20 }, boxes: [{ x: 60, y: 110, w: 20, h: 20 }] }),
      note({ at: 2, kind: 'ink', box: { x: 300, y: 300, w: 100, h: 100 }, boxes: [{ x: 300, y: 300, w: 100, h: 100 }], strokes: [[300, 300, 400, 400]], width: 2 }),
    ]);
    expect(marks.markAt(list, [70, 120])?.key).toBe('f0:1');
    expect(marks.markAt(list, [200, 120])?.key).toBe('f0:0');
    expect(marks.markAt(list, [350, 352])?.key).toBe('f0:2');
    expect(marks.markAt(list, [390, 310])).toBeUndefined();
    expect(marks.markAt(list, [255, 120])).toBeUndefined();
    expect(marks.markAt(list, [255, 120], 6)?.key).toBe('f0:0');
  });

  it('убрать можно и свою, и чужую', () => {
    const own = { id: 'a', page: 0, kind: 'note', text: '', color: '#ffe066', x: 0, y: 0, w: 20, h: 20 } as Obj;
    const d = snap([own], { 0: { text: [{ x: 1, y: 1, w: 1, h: 1 }], notes: [7] } });
    const next = marks.without(d, marks.marksOf(d, [note({ at: 2 })]));
    expect(next.objects).toEqual([]);
    expect(next.erase[0]).toEqual({ text: [{ x: 1, y: 1, w: 1, h: 1 }], notes: [7, 2] });
  });
});
