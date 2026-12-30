import { describe, expect, it } from 'vitest';
import type { Model } from '@/core/ocr/alphabets';
import type { Letter } from '@/core/ocr/letters';
import { readSheet, type Hands, type Heard } from '@/core/ocr/sheet';
import type { Gray, Strip } from '@/core/ocr/strips';
import { read, sheet, STEP, WIDE, type Row } from './ocr-page';

const SCALE = 300 / 72;
const RUS = ['rus', 'eng'];

/** Чтецы, которые видят нарисованный лист. sure — уверенность Tesseract, wrong — где он ошибается, net — что прочтёт нейросеть */
function hands(rows: Row[], o: { size?: [number, number]; sure?: number; wrong?: (l: Letter) => Letter; net?: (part: Gray, kind: Model) => Letter[]; side?: boolean } = {}) {
  const { page, strips } = sheet(rows, o.size);
  const asked: Gray[] = [];
  const kinds = new Set<string>();
  const heard: Strip[] = [];
  const spoken = new Set<string>();
  const by: Hands = {
    find: async () => ({ strips, side: o.side ?? false }),
    hear: async (list, langs) => {
      heard.push(...list);
      if (list.length) spoken.add(langs.join('+'));
      return list.map((s): Heard[] => {
        // Стёртого он не видит
        const words = read(s, rows, o.sure ?? 0.95).filter((w) => s.look.top[Math.round(w.letters[0].x0 + 3)] !== 255).map(({ text, letters }) => ({ text, letters: letters.map((l) => o.wrong?.(l) ?? l) }));
        // Перевёрнутую полосу Tesseract тоже читает, но это неуверенная каша
        return words.length ? words : [{ text: 'нвхэ', letters: [...'нвхэ'].map((c, i) => ({ c, p: 0.35, x0: 20 + i * 20, x1: 34 + i * 20 })) }];
      });
    },
    see: async (parts, kind) => {
      asked.push(...parts);
      kinds.add(kind);
      return parts.map((p) => o.net?.(p, kind) ?? []);
    },
  };
  return { page, strips, by, asked, kinds, heard, spoken };
}
const texts = (words: { text: string }[]) => words.map((w) => w.text).join(' ');

describe('Чтение листа', () => {
  it('на чистом листе нейросеть не тревожит', async () => {
    const { page, by, asked } = hands([{ text: 'Договор первый', x: 100, y: 200 }, { text: 'Сторона вторая', x: 100, y: 300 }]);
    const r = await readSheet(page, RUS, SCALE, by, { turn: true });
    expect(texts(r.words)).toBe('Договор первый Сторона вторая');
    expect(asked).toEqual([]);
    expect(r.turn).toBe(0);
    expect(r.trust).toBeGreaterThan(90);
  });

  it('сомнительное слово показывает нейросети и берёт её буквы на их местах', async () => {
    const text = 'Договор первый';
    const at = text.indexOf('п');
    const { page, by, asked, kinds } = hands([{ text, x: 100, y: 200 }], {
      wrong: (l) => (l.c === 'п' ? { ...l, c: 'н', p: 0.4 } : l),
      net: (part) => tail(text, part, () => 0.99),
    });
    const r = await readSheet(page, RUS, SCALE, by, { turn: true });
    expect(texts(r.words)).toBe(text);
    expect([...kinds]).toEqual(['cyrillic']);
    expect(asked).toHaveLength(1);
    const second = r.words[1];
    expect(second.x * SCALE).toBeCloseTo(100 + at * STEP, -1);
    expect(second.w * SCALE).toBeCloseTo(5 * STEP + WIDE, -1);
  });

  it('на листе, где больше латиницы, русские буквы показывает той модели, которая их знает', async () => {
    const [foreign, native] = ['Payment within five days', 'Сторона вторая'];
    const { page, by, kinds } = hands([{ text: foreign, x: 100, y: 200 }, { text: 'Buyer accepts offers', x: 100, y: 300 }, { text: native, x: 100, y: 400 }], {
      wrong: (l) => (/[dя]/.test(l.c) ? { ...l, p: 0.4 } : l),
      // Латинская модель на русских буквах молчит
      net: (part, kind) => (kind === 'cyrillic' ? tail(native, part, () => 0.99) : columns(part).length > 7 ? tail(foreign, part, () => 0.99) : []),
    });
    const r = await readSheet(page, RUS, SCALE, by, { turn: true });
    expect(texts(r.words)).toBe(`${foreign} Buyer accepts offers ${native}`);
    expect([...kinds].sort()).toEqual(['cyrillic', 'latin']);
  });

  it('слово, на котором нейросеть промолчала, остаётся за Tesseract, даже если он в нём не уверен', async () => {
    const { page, by, asked } = hands([{ text: 'Договор первый', x: 100, y: 200 }], { wrong: (l) => (l.c === 'п' ? { ...l, p: 0.5 } : l), net: () => [{ c: ' ', p: 0.9, x0: 60, x1: 70 }] });
    expect(texts((await readSheet(page, RUS, SCALE, by, { turn: true })).words)).toBe('Договор первый');
    expect(asked).toHaveLength(1);
  });

  it('лист на боку читает с той стороны, с которой получаются слова, и говорит, куда его повернуть', async () => {
    const size: [number, number] = [900, 1200];
    const down = hands([{ text: 'Договор первый', x: 500, y: 100, turn: 90 }, { text: 'Сторона вторая', x: 400, y: 100, turn: 90 }], { size, side: true });
    const a = await readSheet(down.page, RUS, SCALE, down.by, { turn: true });
    expect(a.turn).toBe(270);
    // Слова уже на повёрнутом листе: он 1200 на 900, первая строка выше второй
    expect(texts(a.words)).toBe('Договор первый Сторона вторая');
    expect(a.words.every((w) => w.angle === undefined)).toBe(true);
    expect(a.words[0].x * SCALE).toBeCloseTo(100, -1);
    expect(a.words[0].by! * SCALE).toBeCloseTo(400, -1);
    expect(a.words[2].by! * SCALE).toBeCloseTo(500, -1);

    const up = hands([{ text: 'Договор первый', x: 400, y: 1100, turn: -90 }, { text: 'Сторона вторая', x: 500, y: 1100, turn: -90 }], { size, side: true });
    // Поиск строк про верх и низ не знает: полосы он всегда режет сверху вниз
    const { strips } = await up.by.find(up.page);
    const { flipped } = await import('@/core/ocr/strips');
    up.by.find = async () => ({ strips: strips.map(flipped), side: true });
    const b = await readSheet(up.page, RUS, SCALE, up.by, { turn: true });
    expect(b.turn).toBe(90);
    expect(texts(b.words)).toBe('Договор первый Сторона вторая');
    expect(b.words[0].x * SCALE).toBeCloseTo(100, -1);
    expect(b.words[0].by! * SCALE).toBeCloseTo(400, -1);
  });

  it('если поворачивать лист не просили, слова ложатся вдоль строк', async () => {
    const { page, by } = hands([{ text: 'Договор первый', x: 500, y: 100, turn: 90 }], { size: [900, 1200], side: true });
    const r = await readSheet(page, RUS, SCALE, by, { turn: false });
    expect(r.turn).toBe(0);
    expect(r.words[0].angle).toBeCloseTo(90, 0);
  });

  it('лист вверх ногами замечает по неуверенному чтению', async () => {
    const rows = [{ text: 'Договор первый', x: 1000, y: 700, turn: 180 }, { text: 'Сторона вторая', x: 1000, y: 600, turn: 180 }];
    const { page, by } = hands(rows);
    const { strips } = await by.find(page);
    const { flipped } = await import('@/core/ocr/strips');
    by.find = async () => ({ strips: strips.map(flipped), side: false });
    const r = await readSheet(page, RUS, SCALE, by, { turn: true });
    expect(r.turn).toBe(180);
    expect(texts(r.words)).toBe('Договор первый Сторона вторая');
    expect(r.words[0].x * SCALE).toBeCloseTo(200, -1);
    expect(r.words[0].by! * SCALE).toBeCloseTo(200, -1);
  });

  it('вертикальную подпись в прямом листе читает с нужного конца, а лист не поворачивает', async () => {
    const rows = [{ text: 'Договор первый Договор первый', x: 200, y: 200 }, { text: 'Единица', x: 100, y: 700, turn: -90 }];
    const { page, by } = hands(rows);
    const { strips } = await by.find(page);
    const { flipped } = await import('@/core/ocr/strips');
    by.find = async () => ({ strips: strips.map((s) => (Math.abs(s.cells[0].line.uy) > 0.5 ? flipped(s) : s)), side: false });
    const r = await readSheet(page, RUS, SCALE, by, { turn: true });
    expect(r.turn).toBe(0);
    const label = r.words.find((w) => w.text === 'Единица')!;
    expect(label.angle).toBeCloseTo(270, 0);
    expect(r.words.filter((w) => w.angle === undefined)).toHaveLength(4);
  });

  it('текст, который просвечивает с оборота, не попадает в слова и не занимает нейросеть', async () => {
    const rows = [...[200, 300, 400, 500].map((y) => ({ text: 'Договор первый Договор первый', x: 100, y })), { text: 'Оборот листа', x: 100, y: 600, pale: true }];
    const { page, by, asked } = hands(rows, { wrong: (l) => l });
    const hear = by.hear;
    by.hear = async (list, langs) => (await hear(list, langs)).map((w, i) => (list[i].cells[0].force < 0.5 ? w.map((x) => ({ ...x, letters: x.letters.map((l) => ({ ...l, p: 0.3 })) })) : w));
    const r = await readSheet(page, RUS, SCALE, by, { turn: true });
    expect(texts(r.words)).not.toContain('Оборот');
    expect(r.words).toHaveLength(16);
    expect(asked).toEqual([]);
  });

  it('язык, букв которого нейросеть не знает, читает один Tesseract, и слова остаются такими, как он их назвал', async () => {
    const { page, by, asked } = hands([{ text: 'Договор первый', x: 100, y: 200 }], { sure: 0.6 });
    const hear = by.hear;
    by.hear = async (list, langs) => (await hear(list, langs)).map((w) => w.map((x) => ({ ...x, text: `‏${x.text}` })));
    const r = await readSheet(page, ['ara', 'eng'], SCALE, by, { turn: true });
    expect(r.words.map((w) => w.text)).toEqual(['‏Договор', '‏первый']);
    expect(asked).toEqual([]);
    // Соринку, которую он принял за знак, на страницу не кладём
    by.hear = async (list, langs) => (await hear(list, langs)).map((w) => [...w, { text: '~', letters: [{ c: '~', p: 0.3, x0: 300, x1: 306 }] }]);
    expect((await readSheet(page, ['ara', 'eng'], SCALE, by, { turn: true })).words.map((w) => w.text)).toEqual(['Договор', 'первый']);
  });

  it('знак, место которого Tesseract растянул на соседние, кончается там, где начинается следующий', async () => {
    const { page, by } = hands([{ text: 'Договор первый второй', x: 100, y: 200 }]);
    const hear = by.hear;
    by.hear = async (list, langs) => (await hear(list, langs)).map((words) => words.map((w, i) => (i ? w : { ...w, letters: w.letters.map((l, k) => (k === w.letters.length - 1 ? { ...l, x1: l.x1 + 400 } : l)) })));
    const [a, b, c] = (await readSheet(page, ['kor'], SCALE, by, { turn: true })).words;
    expect((a.x + a.w) * SCALE).toBeLessThan(100 + 8 * STEP + 2);
    expect(b.x * SCALE).toBeCloseTo(100 + 8 * STEP, -1);
    expect(c.x * SCALE).toBeCloseTo(100 + 15 * STEP, -1);
  });

  it.each([
    ['последнюю букву слова сдвинул на соседнее слово и дотянул до конца строки', 'я', 42, 400],
    ['последнюю букву слова дотянул до конца строки', 'я', 0, 400],
    ['последнюю букву слова сдвинул почти к самому соседнему слову и дотянул до конца строки', 'я', 34, 400],
    ['букву в середине слова растянул от начала строки', 'б', -200, 180],
  ])('Tesseract %s: слова не слипаются, а рамка не залезает на соседей', async (_, c, from, to) => {
    const text = 'Срок октября сто лет';
    const { page, by, asked } = hands([{ text, x: 100, y: 200 }], { wrong: (l) => (l.c === c ? { ...l, x0: Math.max(0, l.x0 + from), x1: l.x1 + to } : l) });
    const r = await readSheet(page, RUS, SCALE, by, { turn: true });
    expect(texts(r.words)).toBe(text);
    expect(asked).toEqual([]);
    r.words.forEach((w, i) => {
      const start = text.indexOf(w.text);
      expect(Math.abs(w.x - (100 + start * STEP) / SCALE), w.text).toBeLessThan(1.5);
      expect(Math.abs(w.x + w.w - (100 + (start + w.text.length - 1) * STEP + WIDE) / SCALE), w.text).toBeLessThan(1.5);
      if (i) expect(w.x).toBeGreaterThan(r.words[i - 1].x + r.words[i - 1].w);
    });
  });

  it.each([
    ['началась почти там же, где соседняя слева', (l: Letter) => ({ ...l, x0: l.x0 - STEP + 1 })],
    ['закончилась почти там же, где соседняя справа', (l: Letter) => ({ ...l, x1: l.x1 + STEP - 1 })],
  ])('у Tesseract рамка каждой второй буквы %s: буквы остаются на своих местах и не двоятся', async (_, spoil) => {
    const text = 'Срок поставки пятнадцать дней';
    const { page, by, asked } = hands([{ text, x: 100, y: 200 }], {
      wrong: (l) => (l.c === 'я' ? { ...l, p: 0.4 } : l),
      net: (part) => tail(text.slice(0, text.indexOf(' дней')), part, () => 0.99),
    });
    // Слово она при этом не покидает
    const hear = by.hear;
    by.hear = async (list, langs) => (await hear(list, langs)).map((words) => words.map((w) => ({ ...w, letters: w.letters.map((l, i) => (i % 2 && i < w.letters.length - 1 ? spoil(l) : l)) })));
    const r = await readSheet(page, RUS, SCALE, by, { turn: true });
    expect(asked).toHaveLength(1);
    expect(texts(r.words)).toBe(text);
    for (const w of r.words) {
      const start = text.indexOf(w.text);
      expect(Math.abs(w.x - (100 + start * STEP) / SCALE), w.text).toBeLessThan(1.5);
      expect(Math.abs(w.x + w.w - (100 + (start + w.text.length - 1) * STEP + WIDE) / SCALE), w.text).toBeLessThan(1.5);
    }
  });

  it('широкую первую букву Tesseract растянул на вторую: слово начинается там же, и чистую строку не перечитывают', async () => {
    // Буква нарисована двумя брусками, как «О» или «Ш», которые вдвое шире соседних
    const { page, by, asked } = hands([{ text: 'Срок ООбщая площадь', x: 100, y: 200 }]);
    const hear = by.hear;
    by.hear = async (list, langs) => (await hear(list, langs)).map((words) => words.map((w) => {
      const [a, , c, ...rest] = w.letters;
      return w.text === 'ООбщая' ? { text: 'Общая', letters: [{ ...a, x1: c.x1 - 3 }, c, ...rest] } : w;
    }));
    const r = await readSheet(page, RUS, SCALE, by, { turn: true });
    expect(texts(r.words)).toBe('Срок Общая площадь');
    expect(r.words[1].x * SCALE).toBeCloseTo(100 + 5 * STEP, -1);
    expect(asked).toEqual([]);
  });

  it('китайский и японский целиком читает нейросеть, а знаки подряд считает одной надписью', async () => {
    // Модель отвечает узкими столбцами посередине знаков, а рамка должна кончаться вместе с краской
    const answer = (text: string) => (part: Gray): Letter[] => {
      const ink = columns(part);
      let k = -1;
      return [...text].map((c) => {
        const [a, b] = ink[Math.min(ink.length - 1, c === ' ' ? k : ++k)];
        const x = c === ' ' ? b + 4 : (a + b) / 2;
        return { c, p: 0.97, x0: x - 4, x1: x + 4 };
      });
    };
    const { page, by, asked, kinds, heard } = hands([{ text: '本契約書 田中一郎', x: 100, y: 200 }], { net: answer('本契約書 田中一郎') });
    const r = await readSheet(page, ['jpn', 'eng'], SCALE, by, { turn: true });
    expect(r.words.map((w) => w.text)).toEqual(['本契約書', '田中一郎']);
    expect([asked.length, [...kinds], heard]).toEqual([1, ['han'], []]);
    expect(r.trust).toBeCloseTo(97, 0);
    const [a, b] = r.words;
    expect(a.x * SCALE).toBeCloseTo(100, -1);
    expect(a.w * SCALE).toBeCloseTo(3 * STEP + WIDE, -1);
    expect(b.x * SCALE).toBeCloseTo(100 + 5 * STEP, -1);
    expect(b.w * SCALE).toBeCloseTo(3 * STEP + WIDE, -1);
  });

  it('японский, который пишут сверху вниз, листом на боку не считает', async () => {
    const rows = [{ text: '本契約書田中一郎', x: 500, y: 100, turn: 90 }, { text: '東京都中央区一', x: 400, y: 100, turn: 90 }];
    const size: [number, number] = [900, 1200];
    // stands — знаки стоят прямо: каждый можно повернуть на месте, и строка останется читаемой
    const turnOf = async (stands: boolean) => {
      const { strips } = sheet(rows, size);
      const plain = (part: Gray) => strips.some((s) => s.w === part.width && s.lum.every((v, i) => v === part.data[i]));
      const signs = (ink: [number, number][]) => ink.map(([x0, x1]): Letter => ({ c: '本', p: 0.97, x0, x1 }));
      const { page, by } = hands(rows, { size, side: true, net: (part) => (plain(part) ? signs(columns(part)) : stands ? signs([[0, 9], [20, 29], [40, 49], [60, 69], [80, 89], [100, 109], [120, 129]]) : []) });
      return readSheet(page, ['jpn'], SCALE, by, { turn: true });
    };
    const column = await turnOf(true);
    expect(column.turn).toBe(0);
    expect(column.words.map((w) => [w.text, Math.round(w.angle!)])).toEqual([['本本本本本本本本', 90], ['本本本本本本本', 90]]);
    expect((await turnOf(false)).turn).toBe(270);
  });

  /** Модель для иероглифов: их читает верно, а в чужом письме видит похожие латинские буквы и не уверена в них */
  const han = (rows: Row[], size?: [number, number]) => {
    const { strips } = sheet(rows, size);
    return (part: Gray, kind: Model): Letter[] => {
      const s = strips.find((x) => x.w === part.width && x.lum.every((v, i) => v === part.data[i]));
      return kind !== 'han' || !s ? [] : read(s, rows).flatMap((w, i) => [...(i ? [{ c: ' ', p: 0.9, x0: w.letters[0].x0 - 14, x1: w.letters[0].x0 - 6 }] : []), ...w.letters.map((l) => (/[一-鿿]/.test(l.c) ? { ...l, p: 0.97 } : { ...l, c: 'B', p: 0.6 }))]);
    };
  };

  it('если рядом ждут и кириллицу, иероглифы берёт у своей модели, а остальное читает как обычно', async () => {
    const rows = [{ text: 'Договор первый', x: 100, y: 200 }, { text: '本契約書 田中一郎', x: 100, y: 300 }, { text: 'Фирма 本契約書 подписала', x: 100, y: 400 }];
    const { page, by, heard, spoken } = hands(rows, { net: han(rows) });
    const r = await readSheet(page, ['chi_sim', 'rus', 'eng'], SCALE, by, { turn: true });
    expect(r.words.map((w) => w.text)).toEqual(['Договор', 'первый', '本契約書', '田中一郎', 'Фирма', '本契約書', 'подписала']);
    // Во второй строке Tesseract читать нечего, а в третьей иероглифов он не видит. Их словарь ему не нужен
    expect(heard).toHaveLength(2);
    expect([...spoken]).toEqual(['rus+eng']);
    const [, , a, , , b] = r.words;
    expect([a.x, a.w, b.x, b.w].map((v) => Math.round((v * SCALE) / 10))).toEqual([100, 3 * STEP + WIDE, 100 + 6 * STEP, 3 * STEP + WIDE].map((v) => Math.round(v / 10)));
  });

  it('на русском листе модель для иероглифов видит пробу и места, где запнулся Tesseract, а не всё подряд', async () => {
    const rows = [...['Договор первый', 'Сторона вторая', 'Третий пунктик', 'Подпись сторон', 'Дата'].map((text, i) => ({ text, x: 100, y: 200 + i * 100 })), { text: 'Фирма 本契約書', x: 100, y: 700 }];
    const [net, all] = [han(rows), [] as Gray[]];
    const { page, by, strips } = hands(rows, {
      wrong: (l) => (/[一-鿿]/.test(l.c) ? { ...l, c: 'ж', p: 0.4 } : l),
      net: (part, kind) => { if (kind === 'han') all.push(part); return net(part, kind).length ? net(part, kind) : columns(part).slice(-4).map(([x0, x1], i) => ({ c: '本契約書'[i], p: 0.98, x0, x1 })); },
    });
    const r = await readSheet(page, ['rus', 'chi_sim'], SCALE, by, { turn: true });
    expect(texts(r.words)).toBe('Договор первый Сторона вторая Третий пунктик Подпись сторон Дата Фирма 本契約書');
    // Четыре длинные строки на пробу, потом место с иероглифами. Короткую «Дату» Tesseract прочёл уверенно
    expect(all.slice(0, 4).map((p) => p.width)).toEqual(strips.slice(0, 4).map((s) => s.w));
    expect(all.slice(4).every((p) => p.width <= strips[5].w && p.width !== strips[4].w)).toBe(true);
    expect(all.length).toBeGreaterThan(4);
  });

  it('крайний знак, который модель пропустила рядом с чужим письмом, читает ещё раз без соседей', async () => {
    const rows = [{ text: 'Фирма 本契約書 подписала', x: 100, y: 200 }];
    const whole = han(rows);
    const { page, by, asked, strips: [s] } = hands(rows, { net: (part, kind) => {
      const all = whole(part, kind);
      if (all.length) return all.filter((l) => l.c !== '本');
      // Второй раз приходит надпись с краешками соседних слов. Её модель видит целиком, а краешки принимает за цифры
      const from = Array.from({ length: s.w - part.width + 1 }, (_, x) => x).find((x) => part.data.subarray(part.width * 40, part.width * 41).every((v, i) => v === s.lum[s.w * 40 + x + i]))!;
      return read(s, rows).flatMap((w) => w.letters).filter((l) => l.x0 > from && l.x1 < from + part.width).map((l) => ({ c: /[一-鿿]/.test(l.c) ? l.c : '3', p: 0.98, x0: l.x0 - from, x1: l.x1 - from }));
    } });
    const r = await readSheet(page, ['chi_sim', 'rus'], SCALE, by, { turn: true });
    expect(r.words.map((w) => w.text)).toEqual(['Фирма', '本契約書', 'подписала']);
    expect(asked).toHaveLength(2);
  });

  it('цифры внутри китайской строки остаются в ней, а буквы вплотную к иероглифам достаются Tesseract', async () => {
    const rows = [{ text: '本契約書2026年', x: 100, y: 200 }, { text: 'Фирма本契約書', x: 100, y: 300 }];
    const net = han(rows);
    const { page, by } = hands(rows, { net: (part, kind) => net(part, kind).map((l, i) => (l.c === 'B' && i > 3 ? { ...l, c: '2026'[i - 4], p: 0.98 } : l)) });
    const r = await readSheet(page, ['chi_sim', 'rus'], SCALE, by, { turn: true });
    expect(r.words[0].text).toBe('本契約書2026年');
    expect(r.words.slice(1).map((w) => w.text)).toContain('本契約書');
    expect(r.words.slice(1).map((w) => w.text).join('')).not.toContain('B');
  });

  it('русский лист на боку за японские столбцы не принимает', async () => {
    const size: [number, number] = [900, 1200];
    const rows = [{ text: 'Договор первый', x: 500, y: 100, turn: 90 }, { text: 'Сторона вторая', x: 400, y: 100, turn: 90 }];
    const { page, by } = hands(rows, { size, side: true, net: (part) => columns(part).map(([x0, x1]) => ({ c: 'B', p: 0.8, x0, x1 })) });
    const r = await readSheet(page, ['rus', 'jpn'], SCALE, by, { turn: true });
    expect(r.turn).toBe(270);
    expect(texts(r.words)).toBe('Договор первый Сторона вторая');
  });

  it('о сомнительном чтении говорит честно: одна уверенная на вид буква из двадцати снижает оценку заметно', async () => {
    const text = 'Договор первый';
    const trust = async (p: number) => {
      const { page, by } = hands([{ text, x: 100, y: 200 }], { wrong: (l) => (l.c === 'п' ? { ...l, p } : l), net: (part) => tail(text, part, (c) => (c === 'п' ? p : 0.99)) });
      return (await readSheet(page, RUS, SCALE, by, { turn: true })).trust;
    };
    const [good, bad] = [await trust(0.95), await trust(0.4)];
    expect(good).toBeGreaterThan(97);
    expect(bad).toBeLessThan(good - 1.5);
  });

  it('на пустом листе никого не спрашивает', async () => {
    const { page, by, heard } = hands([]);
    expect(await readSheet(page, RUS, SCALE, by, { turn: true })).toEqual({ words: [], trust: 0, turn: 0 });
    expect(heard).toEqual([]);
  });
});

/** Чтение куска, в котором строка text стоит от какого-то места до конца. Буквы считаются от края куска */
function tail(text: string, part: Gray, sure: (c: string) => number): Letter[] {
  const ink = columns(part);
  return [...text].filter((c) => c !== ' ').slice(-ink.length).map((c, k) => ({ c, p: sure(c), x0: ink[k][0], x1: ink[k][1] }));
}

/** Где на куске полосы стоят буквы */
function columns({ data, width, height }: Gray): [number, number][] {
  const out: [number, number][] = [];
  for (let x = 0, from = -1; x <= width; x++) {
    let ink = false;
    for (let y = 0; x < width && y < height && !ink; y++) ink = data[y * width + x] < 128;
    if (ink && from < 0) from = x;
    if (!ink && from >= 0) { out.push([from, x]); from = -1; }
  }
  return out;
}
