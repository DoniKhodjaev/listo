import { describe, expect, it } from 'vitest';
import type { Word } from '@/core/layout';
import type { Obj, TextObj } from '@/core/ops/bake';
import type { Patch } from '@/core/pdfium';
import { sizeFrom } from '@/editor/geometry';
import { askOf, inked, kept, onPaper, shownOf, type Written } from '@/editor/written';

/** Строка скана: каждое слово 40 пунктов шириной, через 5 пунктов друг от друга */
const word = (text: string, i: number, y = 100): Word => ({ text, x: 50 + i * 45, y, w: 40, h: 12, by: y + 9, size: 11, font: '', bold: false, italic: false, serif: false, mono: false, color: '#000000', angle: 0, hidden: true });
const cover = (w: Word): Patch => ({ x: w.x - 1, y: w.y, w: w.w + 2, h: w.h, word: { x: w.x + 1, y: w.y + 3, w: w.w - 2, h: 6 } });
const taken = (id: string, words: Word[], o: Partial<TextObj> = {}): TextObj => {
  const text = words.map((w) => w.text).join(' ');
  const was = { font: 'arial', bold: false, italic: false, size: 11, color: '#111111', align: 'left' as const, leading: 1.2, auto: true, x: words[0].x, y: words[0].y, w: words.length * 45 - 5, h: 13.2, ...o };
  return { id, page: 0, kind: 'text', text, ...was, scan: { page: 0, words, was: { ...was, text } } };
};
/** Надпись после набора: рамка выросла вместе с текстом, а её край остался на месте */
const typed = (o: TextObj, text: string, w = o.w + 17): TextObj => ({ ...o, text, ...sizeFrom(o, w, o.h, o.align === 'center' ? 0.5 : o.align === 'right' ? 1 : 0, 0) });

const [a, b, c, d] = ['Срок', 'до', 'марта', 'года.'].map((t, i) => word(t, i));

describe('надпись со скана, в которой поменяли только буквы', () => {
  it.each([['left', 0], ['center', 0], ['right', 0], ['center', 30], ['right', 90]] as const)('узнаётся, хотя рамка выросла: %s, поворот %d°', (align, angle) => {
    const o = taken('o', [c], { align, ...(angle && { angle }) });
    expect(kept(typed(o, 'сентября'))).toBe(true);
  });

  it.each<[string, Partial<TextObj>]>([
    ['сдвинули', { x: 141 }], ['перекрасили', { color: '#ff0000' }], ['сделали жирной', { bold: true }], ['увеличили', { size: 12 }], ['сменили шрифт', { font: 'times' }],
    ['подчеркнули', { underline: true }], ['положили на фон', { fill: '#ffff00' }], ['сделали прозрачной', { opacity: 0.5 }], ['повернули', { angle: 5 }], ['спрятали', { hidden: true }], ['унесли на другой лист', { page: 1 }],
  ])('уже не та, если её %s', (_, p) => {
    expect(kept({ ...taken('o', [c]), ...p })).toBe(false);
  });

  it('не та, если в ней начали новую строку или потянули рамку с абзацем', () => {
    expect(kept(typed(taken('o', [c]), 'марта\nапреля'))).toBe(false);
    const block = taken('o', [a, b], { auto: undefined });
    expect(kept({ ...block, text: 'Срок до' })).toBe(true);
    expect(kept({ ...block, w: block.w + 10 })).toBe(false);
  });

  it('обычная надпись к снимку отношения не имеет', () => {
    const { scan, ...o } = taken('o', [c]);
    expect(kept(o)).toBe(false);
  });
});

describe('что попросить вписать в снимок', () => {
  it('ничего, пока ничего не исправили', () => {
    expect(askOf([taken('o', [c])], { scan: [cover(c)] })).toBeNull();
  });

  it('все исправленные надписи листа вместе, а слова, которых на снимке нет, и надписи поверх него — отдельно', () => {
    const [name, date] = [typed(taken('n', [a]), 'Сроки'), typed(taken('d', [c]), 'апреля')];
    const moved = { ...taken('m', [d]), x: 300 };
    const ask = askOf([name, date, moved], { scan: [a, b, c, d].map(cover) })!;
    expect(ask.list.map((e) => [e.was, e.now])).toEqual([['Срок', 'Сроки'], ['марта', 'апреля']]);
    // «до» взяли и удалили, «года.» унесли
    expect(ask.gone).toEqual([cover(b), cover(d)]);
    expect(ask.busy).toHaveLength(1);
    expect(ask.busy[0].x).toBe(300);
  });
});

describe('пока надпись набирают', () => {
  it('её место просят рассмотреть заранее, даже если в ней ещё ничего не поменяли', () => {
    const o = taken('o', [c]);
    const erase = { scan: [cover(c)] };
    expect(askOf([o], erase, 'o')!.list.map((e) => [e.was, e.now])).toEqual([['марта', 'марта']]);
    expect(askOf([o], erase, 'x')).toBeNull();
  });

  it('она в списке последняя: рассматривают именно её', () => {
    const list = [typed(taken('d', [c]), 'апреля'), typed(taken('n', [a]), 'Сроки')];
    const erase = { scan: [cover(a), cover(c)] };
    expect(askOf(list, erase, 'd')!.list.map((e) => e.now)).toEqual(['Сроки', 'апреля']);
  });
});

describe('что стереть с листа и какие надписи уже в снимке', () => {
  const raw = { scan: [cover(c)] };
  const show = (objects: Obj[], scan: Patch[], sheet?: Written, editing: string | null = null) => {
    const r = inked(objects, { scan }, sheet, editing);
    return { scan: r.erase?.scan ?? [], written: [...r.written] };
  };
  /** «марта» стало «апреля», и «года.» подвинулось */
  const now = typed(taken('o', [c]), 'апреля');
  const as = { ...cover(c), as: { text: 'апреля' }, layer: { text: 'апреля', x: 0, y: 0, w: 1, h: 1 } } as Patch;
  const extra = { ...as, w: 0, h: 0, word: { ...cover(c).word, w: 0, h: 0 } };
  const next = { ...cover(d), to: { dx: 8, dy: 0 } };
  const sheet: Written = { texts: { [`${c.x}:${c.by}`]: 'апреля' }, patches: [as, extra, next] };

  it('слово взяли и ничего не поменяли: снимок остаётся как был', () => {
    expect(show([taken('o', [c])], raw.scan)).toEqual({ scan: [], written: ['o'] });
    expect(inked([taken('o', [c])], raw, undefined, null).erase).toBeUndefined();
  });

  it('пока надпись набирают, под ней чистая бумага', () => {
    expect(show([taken('o', [c])], raw.scan, undefined, 'o')).toEqual({ scan: raw.scan, written: [] });
  });

  it('пока правка не готова, надпись лежит поверх бумаги, а потом уходит в снимок', () => {
    expect(show([now], raw.scan)).toEqual({ scan: raw.scan, written: [] });
    expect(show([now], raw.scan, sheet)).toEqual({ scan: [as, extra, next], written: ['o'] });
  });

  it('надпись снова правят: прежние буквы уходят, а сдвинутый сосед стоит, где стоял', () => {
    expect(show([now], raw.scan, sheet, 'o')).toEqual({ scan: [cover(c), next], written: [] });
    expect(show([typed(now, 'мая')], raw.scan, sheet)).toEqual({ scan: [cover(c), next], written: [] });
    // Вернули как было: до нового расчёта на снимке ещё стояло бы «апреля»
    expect(show([taken('o', [c])], raw.scan, sheet)).toEqual({ scan: [cover(c), next], written: [] });
  });

  it('взяли сдвинутого соседа: его место теперь пустое', () => {
    const two = [now, taken('p', [d])];
    const scan = [cover(c), cover(d)];
    expect(show(two, scan, sheet, 'p')).toEqual({ scan: [cover(d), as, extra], written: ['o'] });
    // Закончили набор и ничего не поменяли: сосед снова стоит, куда его сдвинули
    expect(show(two, scan, sheet)).toEqual({ scan: [as, extra, next], written: ['o', 'p'] });
  });

  it('слова удалённой и сдвинутой надписи остаются стёртыми', () => {
    expect(show([], raw.scan)).toEqual({ scan: raw.scan, written: [] });
    expect(show([{ ...now, x: 10 }], raw.scan, sheet)).toEqual({ scan: [cover(c), next], written: [] });
  });

  it('надпись отменили, а новый расчёт ещё не готов: её букв на снимке уже нет', () => {
    expect(show([typed(taken('q', [a]), 'Сроки')], [cover(a)], sheet)).toEqual({ scan: [cover(a), next], written: [] });
  });

  it('остальное на листе не меняется', () => {
    const text = [{ x: 1, y: 2, w: 3, h: 4 }];
    expect(inked([taken('o', [c])], { ...raw, text, notes: [2] }, undefined, null).erase).toEqual({ scan: [], text, notes: [2] });
    const plain = { text };
    expect(inked([], plain, undefined, null).erase).toBe(plain);
  });
});

describe('буквы надписи стоят либо на снимке, либо поверх него', () => {
  const o = taken('o', [c]);
  const now = typed(o, 'апреля');

  it('только что взятое слово снимок ещё показывает, пока не придёт картинка без него', () => {
    expect(onPaper(o, new Map())).toBe(true);
    expect(onPaper(o, shownOf([o], new Set()))).toBe(false);
  });

  it('набирать начали раньше, чем пришла новая картинка: видно то, что набирают', () => {
    expect(onPaper(now, new Map())).toBe(false);
  });

  it('вписанное слово снимок показывает и тогда, когда его взяли снова, а вот другого текста на нём нет', () => {
    const shown = shownOf([now], new Set(['o']));
    expect(onPaper(now, shown)).toBe(true);
    expect(onPaper(typed(o, 'мая'), shown)).toBe(false);
    expect(onPaper(o, shown)).toBe(false);
  });

  it('сдвинутую надпись и обычный текст рисуем всегда', () => {
    expect(onPaper({ ...o, x: 10 }, new Map())).toBe(false);
    const { scan, ...plain } = o;
    expect(onPaper(plain, new Map())).toBe(false);
  });
});
