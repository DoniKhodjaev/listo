import { beforeAll, describe, expect, it } from 'vitest';
import type { Heard } from '@/core/ocr/sheet';
import { readSheet } from '@/core/ocr/sheet';
import { inky, sightOf, stripsOf, type Strip } from '@/core/ocr/strips';
import { bared, leastOf } from '@/core/ocr/underline';
import { installNodeEnv } from './node-env';
import { drawn, read, sheet, STEP, typed, type Row, type Typed } from './ocr-page';

const strip = (text: string, lines: Row['lines'] = []) => sheet([{ text, x: 100, y: 200, lines }]).strips[0];
const wide = (text: string) => text.length * STEP - 6;
/** Те же просветы. Мягкий край буквы сдвигает их на точку */
const same = (a: Strip, b: Strip) => {
  expect(a.look.gaps).toHaveLength(b.look.gaps.length);
  a.look.gaps.forEach((g, i) => g.forEach((v, j) => expect(Math.abs(v - b.look.gaps[i][j])).toBeLessThan(2)));
};
/** Та же полоса, но снимок мутный: каждая точка расплылась на соседние */
const blurred = (text: string, lines: Row['lines'], r = 2) => {
  const { page, lines: found } = drawn([{ text, x: 100, y: 200, lines }]);
  const { data, width, height } = page;
  const out = Uint8Array.from(data);
  for (let y = 100; y < 300 && y < height; y++) for (let x = 50; x < width - 50; x++) {
    let sum = 0;
    for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) sum += data[(y + v) * width + x + u];
    out[y * width + x] = sum / (r * 2 + 1) ** 2;
  }
  return stripsOf({ ...page, data: out }, found)[0];
};
/** В скольких точках полосы различаются сильнее, чем на полутон */
const differ = (a: Strip, b: Strip) => a.lum.reduce((n, v, i) => n + +(Math.abs(v - b.lum[i]) > 100), 0);
/** Сколько столбцов от и до, в пикселях листа от начала строки, несут краску ниже середины полосы */
const low = (s: Strip, from: number, to: number) => {
  const [a, b] = [from, to].map((v) => Math.round(s.cells[0].x + (100 + v - s.cells[0].from) / s.cells[0].k));
  let n = 0;
  for (let x = a; x < b; x++) for (let y = s.h >> 1; y < s.h; y++) if (s.lum[y * s.w + x] < 128) { n++; break; }
  return n / (b - a);
};

describe('Черта под буквами', () => {
  const text = 'Срок до мая';
  it.each([['на расстоянии', 5, 4], ['тонкая', 4, 2], ['толстая', 5, 8], ['вплотную', 0.5, 4], ['далеко, как на бланке', 13, 3]])('%s: без неё слова снова разделены просветами', (_, off, thick) => {
    const [clean, lined] = [strip(text), strip(text, [[0, wide(text), off, thick]])];
    expect(lined.look.gaps.length).toBeLessThan(off > 12 ? 99 : 2);
    const bare = bared(lined);
    same(bare, clean);
    // Вплотную под буквами от черты остаётся не больше одного ряда точек: он почти не виден
    expect(differ(bare, clean)).toBeLessThan(clean.w * (off < 1 ? 1 : 0.6));
  });

  it('под частью строки стирается только она, и соседние слова не меняются', () => {
    const [from, to] = [5 * STEP, 7 * STEP - 6];
    const [clean, lined] = [strip('Срок до мая этого года'), strip('Срок до мая этого года', [[from, to + 4 * STEP, 5, 4]])];
    same(bared(lined), clean);
  });

  it('хвост, который идёт сквозь черту, остаётся целым', () => {
    const [clean, lined] = [strip('арара грамм'), strip('арара грамм', [[0, wide('арара грамм'), 3, 3]])];
    const bare = bared(lined);
    // Столбцы самих букв, без мягких краёв
    const own = Array.from({ length: clean.w }, (_, x) => x).filter((x) => clean.lum[50 * clean.w + x] < 40);
    expect(own.length).toBeGreaterThan(100);
    expect(own.map((x) => bare.look.bottom[x])).toEqual(own.map((x) => clean.look.bottom[x]));
    expect(Math.max(...own.map((x) => bare.look.bottom[x]))).toBeGreaterThan(62);
  });

  it('у запятой остаётся хвостик, даже если он кончается на самой черте', () => {
    // Запятая: точка на строке и хвостик, который доходит до нижнего края черты
    const comma: Row['lines'] = [[4 * STEP + 2, 4 * STEP + 8, -5, 11], [4 * STEP + 2, 4 * STEP + 5, 6, 3]];
    const [clean, lined] = [strip('ооао  оо', comma), strip('ооао  оо', [...comma, [0, wide('ооао  оо'), 5, 4]])];
    const at = Math.round((4 * STEP + 3 + 18) / clean.cells[0].k);
    expect(clean.look.bottom[at]).toBeGreaterThan(61);
    expect(bared(lined).look.bottom[at]).toBeGreaterThanOrEqual(clean.look.bottom[at] - 1);
  });

  it('на мутном снимке точка остаётся точкой, а запятая запятой', () => {
    const at = 4 * STEP + 2;
    const dot: NonNullable<Row['lines']> = [[at, at + 7, -7, 7]];
    // Хвостик тонкий, поэтому он бледнее и точки, и черты, а кончается вместе с ней
    const comma: NonNullable<Row['lines']> = [...dot, [at + 2, at + 5, -2, 11]];
    const line: NonNullable<Row['lines']> = [[0, wide('ооао  оо'), 4, 4]];
    const foot = (lines: Row['lines']) => {
      const s = bared(blurred('ооао  оо', lines));
      const x = Math.round((at + 4 + 18) / s.cells[0].k);
      return Math.max(...s.look.bottom.slice(x - 5, x + 6));
    };
    const [point, tail] = [foot(dot), foot(comma)];
    expect(tail - point).toBeGreaterThan(6);
    expect(Math.abs(foot([...dot, ...line]) - point)).toBeLessThan(3);
    expect(Math.abs(foot([...comma, ...line]) - tail)).toBeLessThan(4);
  });

  it('концы черты на мутном снимке исчезают целиком', () => {
    const [clean, lined] = [blurred('Срок    ', []), blurred('Срок    ', [[-8, wide('Срок') + 8, 5, 4]])];
    const bare = bared(lined);
    const last = Math.round((wide('Срок') + 18) / clean.cells[0].k);
    let rest = 255;
    for (let y = 50; y < 75; y++) for (let x = last + 4; x < bare.w; x++) rest = Math.min(rest, bare.lum[y * bare.w + x]);
    expect(rest).toBeGreaterThan(200);
  });

  it('от черты, которая местами толще, не остаётся ни крошки', () => {
    const [clean, lined] = [strip(text), strip(text, [[0, wide(text), 6, 2], [30, 60, 5, 4], [90, 130, 5, 3]])];
    // Меняется только мягкий край хвоста у «р»
    expect(differ(bared(lined), clean)).toBeLessThan(20);
  });

  it('черта, от которой дальше остались одни обрывки, стирается там, где она цела', () => {
    const rest = Array.from({ length: 9 }, (_, i): [number, number, number, number] => [9 * STEP + i * 24, 9 * STEP + i * 24 + 6, 5, 4]);
    same(bared(strip('Срок до мая этого года', [[0, 8 * STEP - 6, 5, 4], ...rest])), strip('Срок до мая этого года'));
  });

  it('короткий конец черты за последней буквой уходит вместе с ней: иначе его прочтут как тире', () => {
    for (const over of [8, 20, 40]) expect(low(bared(strip('Срок    ', [[-10, wide('Срок') + over, 5, 4]])), wide('Срок') + 3, wide('Срок') + over)).toBe(0);
  });

  it('без черты полоса остаётся прежней', () => {
    for (const t of [text, 'Щит', 'а — б — в', 'ооо']) {
      const s = strip(t);
      expect(bared(s)).toBe(s);
    }
  });

  it('пустая черта бланка остаётся: её читают как прочерк', () => {
    const end = wide('Имя Петров');
    const bare = bared(strip('Имя Петров' + ' '.repeat(20), [[0, end + 300, 6, 3]]));
    expect(low(bare, end + 3, end + 9)).toBe(0);
    expect(low(bare, end + 40, end + 290)).toBe(1);
    const alone = strip('Имя' + ' '.repeat(22), [[STEP * 5, STEP * 20, 0, 3]]);
    expect(bared(alone)).toBe(alone);
  });

  it('перекладины букв, которые стоят в ряд, за черту не принимает', () => {
    // «ее нее»: у каждой буквы перекладина посередине, под ней ещё низ буквы
    const e = (x: number): NonNullable<Row['lines']> => [[x, x + 14, -24, 4], [x, x + 14, -13, 4], [x, x + 14, -4, 4], [x, x + 4, -24, 24], [x + 10, x + 14, -24, 12]];
    const s = strip(' '.repeat(16), [0, 1, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15].flatMap((i) => e(i * 17)));
    expect(s.look.gaps.length).toBeGreaterThan(8);
    expect(bared(s)).toBe(s);
  });

  it('нижние палочки самих букв не трогает, даже если на мутном снимке они слились', () => {
    // «ЕЩЁ»: у каждой буквы внизу своя палочка, а просветы между ними заплыли
    const s = strip('           ');
    const lum = new Uint8Array(s.lum.length).fill(255);
    const paint = (x0: number, x1: number, y0: number, y1: number) => { for (let y = y0; y < y1; y++) lum.fill(20, y * s.w + x0, y * s.w + x1); };
    for (const x of [20, 98]) {
      paint(x, x + 7, 12, 57);
      for (const y of [12, 32, 52]) paint(x, x + 30, y, y + 5);
    }
    for (const x of [52, 70, 88]) paint(x, x + 7, 12, 57);
    paint(20, 128, 52, 57);
    const blurred = { ...s, lum, look: sightOf({ ...s, lum }) };
    expect(bared(blurred)).toBe(blurred);
  });
});

describe('Черта под настоящими буквами', () => {
  beforeAll(installNodeEnv);
  const FONTS = ['Serif-Regular', 'Serif-Bold', 'Sans-Regular', 'Sans-Bold', 'Serif-Italic'];
  /** Чёткий снимок, мутный и ксерокопия */
  const SHARP: [string, Typed][] = [['200 точек', { dpi: 200 }], ['300 точек', { dpi: 300 }], ['жирная ксерокопия', { blur: 1, copy: 190 }], ['обычная ксерокопия', { blur: 1, copy: 128 }]];
  const DULL: [string, Typed][] = [['мутный снимок', { dpi: 200, blur: 1 }], ['мелкий мутный', { dpi: 150, blur: 1 }], ['мелкая ксерокопия', { dpi: 150, blur: 1, copy: 170 }]];
  const LINES = [[0.09, 0.05], [0.13, 0.07]];
  /** Последняя тёмная точка каждого столбца */
  const feet = (s: Strip) => Array.from({ length: s.w }, (_, x) => {
    for (let y = s.h - 1; y >= 0; y--) if (s.lum[y * s.w + x] < 128) return y;
    return -1;
  });
  /** В какой доле столбцов низ букв стоит не там, где у того же текста без черты */
  const moved = (a: Strip, b: Strip) => {
    const [p, q] = [feet(a), feet(b)];
    const seen = p.flatMap((v, x) => (v < 0 && (q[x] ?? -1) < 0 ? [] : [+(Math.abs(v - (q[x] ?? -1)) > 3)]));
    return seen.reduce((n, v) => n + v, 0) / seen.length;
  };

  it.each(SHARP)('%s: буквы, хвостики, скобки и ножки «д» остаются на месте', async (_, shot) => {
    for (const font of FONTS) for (const [off, thick] of LINES) for (const text of ['года, 1. Накладная 751 000,00', 'Предмет соглашения: счёт; (цель) щит']) {
      const [clean, lined] = await Promise.all([typed(text, { ...shot, font }), typed(text, { ...shot, font, off, thick, under: [[0, text.length]] })]);
      const about = `${font} ${off} ${text}`;
      expect(moved(lined, clean), about).toBeGreaterThan(0.9);
      expect(moved(bared(lined), clean), about).toBeLessThan(0.08);
      if (shot.dpi === 200) expect(bared(lined).look.gaps.length, about).toBe(clean.look.gaps.length);
    }
  });

  // На мелкой ксерокопии черта закрывает хвостик целиком: там запятой не видно и глазом
  it.each([...SHARP, ...DULL.slice(0, 2)])('%s: запятая не превращается в точку', async (_, shot) => {
    for (const font of FONTS) for (const [off, thick] of LINES) {
      const deep = async (o: Typed) => {
        // Запятая и точка одной ширины, поэтому сравниваем одни и те же столбцы
        const [comma, dot] = await Promise.all(['751 000,00', '751 000.00'].map(async (t) => feet(bared(await typed(t, { ...shot, font, ...o })))));
        return Math.max(...comma.map((v, x) => (dot[x] > 0 ? v - dot[x] : 0)));
      };
      expect(await deep({ off, thick, under: [[0, 10]] }), `${font} ${off}`).toBeGreaterThan((await deep({})) * 0.5);
    }
  });

  it('там, где черты нет, ни одна буква не меняется: ноги жирных букв и ножки «д» тоже стоят в ряд', async () => {
    for (const [, shot] of [...SHARP, ...DULL]) for (const font of FONTS) for (const text of ['года, 1. Накладная 751 000,00', 'хода дела доверенности и п', 'ШИЩЦ шищц НАЛИЧИЕ', 'lllll iii mmmm nnn']) {
      const s = await typed(text, { ...shot, font });
      expect(bared(s), `${font} ${JSON.stringify(shot)} ${text}`).toBe(s);
    }
  });

  it('после черты буквы снова такие же чёрные, как на листе без неё', async () => {
    // Черта темнее букв, и рядом с ней свет полосы был выверен по ней
    const [clean, lined] = await Promise.all([typed('751 000 рублей', { blur: 2, dpi: 150 }), typed('751 000 рублей', { blur: 2, dpi: 150, under: [[0, 14]], thick: 0.07 })]);
    const black = (s: Strip) => s.lum.reduce((n, v) => n + (255 - v), 0);
    expect(black(bared(lined)) / black(clean)).toBeGreaterThan(0.93);
    expect(black(bared(lined)) / black(clean)).toBeLessThan(1.07);
  });
});

it('в арабской вязи черту не ищем, у иероглифов и слогов ищем только длинную', () => {
  expect([['rus', 'eng'], ['kor'], ['rus', 'chi_sim'], ['jpn_vert']].map(leastOf)).toEqual([0.8, 3, 3, 3]);
  expect([['ara'], ['fas', 'eng'], ['chi_sim', 'ara']].map(leastOf)).toEqual([Infinity, Infinity, Infinity]);
});

describe('Подчёркнутый текст на листе', () => {
  const text = 'Срок до мая';
  const rows: Row[] = [{ text, x: 100, y: 200, lines: [[0, wide(text), 5, 4]] }];
  const heard = async (langs: string[], list = rows, turn = 0) => {
    const { page, strips } = sheet(list);
    const out: Strip[] = [];
    await readSheet(page, langs, 300 / 72, {
      find: async () => ({ strips, side: false }),
      hear: async (all) => { out.push(...all); return all.map((s): Heard[] => read(s, list, turn ? 0.3 : 0.95)); },
      see: async (parts) => parts.map(() => []),
    }, { turn: true });
    return out.filter(inky);
  };
  const clean = strip(text).look.gaps.length;

  it('чтецы получают его без черты', async () => {
    expect((await heard(['rus', 'eng']))[0].look.gaps).toHaveLength(clean);
  });

  it('у арабской вязи черта вдоль строки — часть букв, и её не трогаем', async () => {
    expect((await heard(['ara']))[0].look.gaps).toHaveLength(0);
  });

  it('у иероглифов за черту считаем только длинную: нижние палочки соседних знаков стоят в ряд', async () => {
    expect((await heard(['kor']))[0].look.gaps).toHaveLength(clean);
    const short: Row[] = [{ text: 'до', x: 100, y: 200, lines: [[0, wide('до') + 26, 5, 4]] }];
    expect((await heard(['kor'], short))[0].look.gaps).toHaveLength(0);
    expect((await heard(['rus'], short))[0].look.gaps).toHaveLength(1);
  });

  it('перевёрнутый лист тоже читают без черты', async () => {
    const over: Row[] = [{ text, x: 800, y: 500, turn: 180, lines: [[0, wide(text), 5, 4]] }];
    const list = await heard(['rus'], over, 180);
    expect(list.length).toBeGreaterThan(1);
    expect(list.at(-1)!.look.gaps).toHaveLength(clean);
  });
});
