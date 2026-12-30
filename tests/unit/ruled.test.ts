import type { PDFPage } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { newPdf, savePdf } from '@/core/doc';
import { env, silentCtx as ctx, type PdfFile, type Raster } from '@/core/env';
import { bake, type TextObj } from '@/core/ops/bake';
import { addWordsLayer, wordsFromGlyphs, type LayerWord } from '@/core/ops/text';
import { withPdfium } from '@/core/pdfium';
import { rewrite } from '@/core/scan/retype';
import { scanned, seenGlyphs } from '@/core/scanned';
import { inked, keyOf } from '@/editor/written';
import { installNodeEnv } from './node-env';
import { apart, DPI, H, shoot, snap, swap, text, W, words, type Line, type Shot } from './snapped';

/** Слова на чертах: заполненный бланк, подчёркивание. Черта — часть листа, и правка слов её не трогает. */

beforeAll(installNodeEnv);
const k = DPI / 72;
const blank = (phone = '916 123-45-67', city = 'Москва, Тверская, 5'): Line[] => [
  ['Заказчик в лице директора Иванова, действующего на', 50, 80],
  ['основании Устава, и Подрядчик в лице Сидорова, далее', 50, 94],
  ['именуемые Стороны, заключили настоящий договор.', 50, 108],
  ['Телефон', 50, 150], [phone, 110, 150], ['адрес', 200, 150], [city, 240, 150],
];
/** Черты под телефоном и адресом: верх их ниже строки на off, step — это пунктир */
const ruled = (off: number, thickness: number, step?: number) => ({
  seed: `${off} ${thickness} ${step}`,
  draw: (p: PDFPage) => { for (const [x, end] of [[105, 190], [235, 370]]) p.drawLine({ start: { x, y: H - 150 - off - thickness / 2 }, end: { x: end, y: H - 150 - off - thickness / 2 }, thickness, dashArray: step ? [thickness, step - thickness] : undefined }); },
});
const row = { x: 45, y: 138, w: 335, h: 18 };

describe('бланк с чертами', () => {
  describe.each([
    ['сразу под буквами', ruled(0.4, 1)], ['тонкая', ruled(1.2, 0.5)], ['толстая', ruled(1.6, 1.5)], ['на расстоянии', ruled(3.2, 1)], ['пунктир', ruled(1.6, 0.9, 2.4)],
  ])('черта %s', (_, o) => {
    it.each([
      ['слово той же длины', '916', '495', blank('495 123-45-67')],
      ['слово покороче', 'Москва', 'Уфа', blank(undefined, 'Уфа, Тверская, 5')],
      ['слово подлиннее', '916', '+7 916', blank('+7 916 123-45-67')],
    ])('%s: лист такой же, как если бы новое слово стояло на нём сразу', async (_, from, to, lines) => {
      const [now, want] = [await swap(await snap(blank(), o), from, to), await snap(lines, o)];
      expect(apart(await shoot(now), await shoot(want.bytes), row)).toBeLessThan(2.5);
      // Соседи остались в своей строке, и новое слово стоит с ними вровень
      const line = (await text(now)).filter((w) => w.by > 130);
      expect(line.map((w) => w.text).join(' ')).toBe(lines.slice(3).map(([t]) => t).join(' '));
      for (const w of line) expect(Math.abs(w.by - 150), w.text).toBeLessThan(0.6);
    });
  });
});

describe('подчёркнутые слова', () => {
  const lines = (phone = '123-45-67', mail = 'info@firma.ru', name = 'поставки'): Line[] => [
    [`Договор ${name} товара`, 50, 46, 14, 'Serif-Bold'],
    ['Общество в лице директора Петровой Анны Сергеевны,', 50, 80], ['действующей на основании Устава, и Кравцов Михаил', 50, 94],
    [`Телефон: ${phone}, почта ${mail}, счёт до пятницы`.trim(), 50, 130],
    ['Оплата производится не позднее пяти дней с даты акта.', 50, 160],
  ];
  /** Лист, на котором эти слова подчёркнуты: по одной черте от первого слова до последнего */
  const under = async (list: Line[], spans: [string, string][], o: Shot = {}) => {
    const all = await words((await snap(list, { plain: true })).bytes);
    const at = (t: string) => all.find((w) => w.text === t)!;
    return snap(list, {
      ...o, seed: JSON.stringify([spans, o.seed]),
      draw: (p) => { for (const [a, b] of spans) {
        const y = H - at(a).by - at(a).size * 0.13;
        p.drawLine({ start: { x: at(a).x, y }, end: { x: at(b).x + at(b).w, y }, thickness: at(a).size * 0.06 });
      } },
    });
  };
  const head: [string, string] = ['Договор', 'товара'];
  const spans = (mail = 'info@firma.ru'): [string, string][] => [head, [`${mail},`, `${mail},`], ['не', 'позднее']];

  it.each<[string, string, string, Line[], [string, string][], number, Shot]>([
    ['слово дальше по строке едет вместе со своей чертой', '123-45-67', '8 916 123-45-67', lines('8 916 123-45-67'), spans(), 130, {}],
    ['то же, когда места стало больше', '123-45-67', '112', lines('112'), spans(), 130, {}],
    ['под новым словом черта по его длине', 'info@firma.ru', 'director@firma.uz', lines(undefined, 'director@firma.uz'), spans('director@firma.uz'), 130, {}],
    ['новое слово короче', 'info@firma.ru', 'a@b.uz', lines(undefined, 'a@b.uz'), spans('a@b.uz'), 130, {}],
    ['слово внутри подчёркнутого заголовка', 'поставки', 'аренды', lines(undefined, undefined, 'аренды'), spans(), 46, {}],
    ['вместо одного слова заголовка два', 'поставки', 'купли-продажи данного', lines(undefined, undefined, 'купли-продажи данного'), spans(), 46, {}],
    ['лист лежит криво', 'поставки', 'краткосрочной аренды', lines(undefined, undefined, 'краткосрочной аренды'), spans(), 46, { tilt: 1.2 }],
    ['последнего слова заголовка не стало, и черты под ним тоже', 'товара', '', [['Договор поставки', 50, 46, 14, 'Serif-Bold'], ...lines().slice(1)], [['Договор', 'поставки'], ...spans().slice(1)], 46, {}],
    ['первого слова не стало, и черта начинается с остальных', 'не', '', lines().with(4, ['Оплата производится позднее пяти дней с даты акта.', 50, 160]), [...spans().slice(0, 2), ['позднее', 'позднее']], 160, {}],
  ])('%s', async (_, from, to, list, want, by, o) => {
    /** Насколько правка отличается от листа, на котором новое слово стояло с самого начала */
    const off = async (was: [string, string][], now: [string, string][]) =>
      apart(await shoot(await swap(await under(lines(), was, o), from, to)), await shoot((await under(list, now, o)).bytes), { x: 40, y: by - 14, w: 340, h: 20 });
    expect(await off(spans(), want)).toBeLessThan((await off([], [])) + 0.5);
  });

  /** Нерезкий снимок: мягкий низ букв достаёт до черты */
  const blurry: Shot['put'] = async (doc, page, { width, height, data }) => {
    const soft = (from: Uint8ClampedArray, step: number) => from.map((v, i) => (i % 4 > 2 ? v : [1, 2, 3, 2, 1].reduce((n, part, j) => n + part * (from[i + (j - 2) * step] ?? v), 0) / 9));
    page.drawImage(await doc.embedJpg(await env().encodeImage({ width, height, data: soft(soft(data, 4), width * 4) }, 'image/jpeg', 0.95)), { x: 0, y: 0, width: W, height: H });
  };
  it.each([['обычный', 11, 0, undefined], ['нерезкий', 6.5, 0, blurry], ['нерезкий и лежит криво', 6.5, 1.3, blurry]])('просветы между словами стали шире, а черта идёт ровно, без ступенек: снимок %s', async (_, size, tilt, put) => {
    const full = { full: 50 + size * 29 };
    const list = (verb: string): Line[] => [
      ['Общество в лице директора Петровой Анны Сергеевны и', 50, 100, size, undefined, full], [`Поставщик ${verb} до 15 ноября 2026 года вернуть`, 50, 100 + size * 1.25, size, undefined, full],
      ['Покупателю весь полученный аванс, а Покупатель тоже', 50, 100 + size * 2.5, size, undefined, full], ['передаёт товар по акту.', 50, 100 + size * 3.75, size],
    ];
    /** На сколько точек снимка прыгает черта в просветах между подчёркнутыми словами */
    const jump = async (bytes: Uint8Array) => {
      const [{ data, width }, all] = [await shoot(bytes), await words(bytes)];
      const from = all.findIndex((w) => w.text === '15');
      return Math.max(...[0, 1, 2].map((i) => {
        const [w, next] = [all[from + i], all[from + i + 1]];
        const [a, b, mid, end] = [(w.x + w.w) * k + 3, next.x * k - 3, (w.x + w.w / 2) * k, (next.x + next.w / 2) * k].map(Math.round);
        const rows = Array.from({ length: b - a }, (_, n) => {
          const base = (w.by + ((next.by - w.by) * (a + n - mid)) / (end - mid)) * k;
          const light = (y: number) => data[(Math.round(base + y) * width + a + n) * 4];
          let [sum, moment] = [0, 0];
          for (let y = 0; y < size * 0.8; y++) {
            const part = Math.max(0, light(size) - 25 - light(y));
            [sum, moment] = [sum + part, moment + part * (Math.round(base + y) - base)];
          }
          return moment / sum;
        });
        return Math.max(...rows) - Math.min(...rows);
      }));
    };
    const [was, want] = [await under(list('обязуется'), [['15', 'года']], { tilt, put }), await under(list('должен'), [['15', 'года']], { tilt, put })];
    expect(await jump(await swap(was, 'обязуется', 'должен'))).toBeLessThan((await jump(want.bytes)) + 0.3);
  });

  /** Слова подчёркнутой строки, какими их увидели на снимке */
  const seen = async (file: PdfFile, pick: (text: string) => boolean = () => true) => withPdfium(file, async (d) => {
    const all = (await scanned(d, 0)).rows[0].was;
    return { all, patches: (await scanned(d, 0)).see(all.filter((w) => pick(w.text))).patches };
  });

  it.each([[6, 0], [8, 0], [9, 1.3], [11, -2], [14, 2]])('каждое слово видит одну и ту же черту: кегль %s, наклон %s°', async (size, tilt) => {
    const list: Line[] = [
      ['Акт о приёмке и сдаче у № 7 — в р щ работ', 40, 60, size],
      ['Общество в лице директора Петровой Анны Сергеевны,', 40, 100, size], ['действующей на основании Устава, и Кравцов Михаил', 40, 100 + size * 1.25, size],
    ];
    const { all, patches } = await seen(await under(list, [['Акт', 'работ']], { tilt }));
    const [from, to] = [all[0].x, all.at(-1)!.x + all.at(-1)!.w];
    for (const { under: line } of patches) {
      expect(Math.abs(line!.from - from)).toBeLessThan(1.5);
      expect(Math.abs(line!.to - to)).toBeLessThan(1.5);
    }
  });

  it('черта кончается вместе со своим словом, даже если у следующего на этой высоте хвост', async () => {
    const list = lines().with(3, ['Почта info@firma.ru, для щедрых', 50, 46]).slice(3);
    const { all, patches } = await seen(await under(list, [['info@firma.ru,', 'info@firma.ru,']]));
    expect(patches.map((p) => !!p.under)).toEqual([false, true, false, false]);
    expect(Math.abs(patches[1].under!.to - all[1].x - all[1].w)).toBeLessThan(1);
  });

  it('слово, взятое из середины заголовка, забирает и свой кусок черты', async () => {
    const file = await under(lines(), [head], { plain: true });
    const { all, patches } = await seen(file, (t) => t === 'поставки');
    expect(patches[0].under).toBeTruthy();
    const { data, width }: Raster = await shoot(await bake(file, { objects: [], erase: { 0: { scan: patches } }, assets: {} }, ctx));
    const dark = (x: number, w: number) => {
      let n = 0;
      for (let u = Math.round(x * k); u < (x + w) * k; u++) for (let y = Math.round(47 * k); y < 49.5 * k; y++) if (data[(y * width + u) * 4] < 200) { n++; break; }
      return n / (w * k);
    };
    expect(dark(all[1].x, all[1].w)).toBe(0);
    expect(dark(all[0].x, all[0].w)).toBeGreaterThan(0.95);
    expect(dark(all[2].x + 1, all[2].w - 1)).toBeGreaterThan(0.95);
  });

  it.each([['купли-продажи данного товара'], ['поставки'], ['']])('в редакторе видны все куски черты: «Договор %s»', async (tail) => {
    const file = await under(lines(), [head]);
    await withPdfium(file, async (d) => {
      const own = (await scanned(d, 0)).rows[0].was;
      const was = { font: 'times', bold: true, italic: false, underline: true, size: 14, color: '#111111', align: 'left' as const, leading: 1.2, auto: true, x: own[0].x, y: own[0].y, w: 200, h: 17, text: own.map((w) => w.text).join(' ') };
      const now = `Договор ${tail}`.trim();
      const { patches } = await rewrite(d, 0, [{ words: own, was: was.text, now, box: own[0] }]);
      const taken = (await scanned(d, 0)).see(own).patches;
      const o: TextObj = { id: 'o', page: 0, kind: 'text', ...was, scan: { page: 0, words: own, was }, text: now };
      const drawn = inked([o], { scan: taken }, { patches, texts: { [keyOf(own)]: now } }, null).erase!.scan!;
      expect(drawn).toEqual(patches);
      expect(patches.some((p) => !p.as && !p.to && p.w > 0) || patches.some((p) => p.as?.rule)).toBe(true);
    });
  });

  /** Стереть слова заголовка и посчитать, сколько тёмных точек осталось там, где была черта */
  const left = async (file: PdfFile, whole: boolean) => {
    const { patches } = await withPdfium(file, (d) => seenGlyphs(d, 0, whole));
    const { data, width }: Raster = await shoot(await bake(file, { objects: [], erase: { 0: { scan: patches } }, assets: {} }, ctx));
    let n = 0;
    for (let y = Math.round(36 * k); y < 54 * k; y++) for (let x = Math.round(26 * k); x < 380 * k; x++) n += +(data[(y * width + x) * 4] < 200);
    return n;
  };
  it('перевод убирает черту вместе со словами, а на фоне страницы для PowerPoint она остаётся', async () => {
    const file = await under(lines(), [head], { plain: true });
    expect(await left(file, true)).toBe(0);
    expect(await left(file, false)).toBeGreaterThan(1000);
  });
  it.each([['длиннее слов', 44, 350], ['от поля до поля под строкой таблицы', 50, 330]])('черта %s остаётся и после перевода', async (name, x, end) => {
    const row: Line[] = [['Болт М12', 50, 46], ['шт', 180, 46], ['1 200', 330, 46, 11, 'Serif-Regular', { right: true }], ...lines().slice(1)];
    const file = await snap(row, { plain: true, seed: name, draw: (p) => p.drawLine({ start: { x, y: H - 47.8 }, end: { x: end, y: H - 47.8 }, thickness: 0.8 }) });
    expect(await left(file, true)).toBeGreaterThan(1000);
  });
});

describe('слой другой программы', () => {
  const lines = (name: string): Line[] => [
    ['Договор поставки', 150, 60, 15, 'Serif-Bold'],
    ['Общество в лице директора Петровой Анны Сергеевны,', 50, 100],
    [`действующей на основании Устава, и ${name} Михаил`, 50, 114],
    ['заключили настоящий договор о следующем.', 50, 128],
  ];
  /** Тот же снимок, но ширину слов в слое программа под него не подогнала */
  const loose = async (part: number): Promise<PdfFile> => {
    let put: () => Promise<void> = async () => {};
    const doc = await newPdf();
    const page = doc.addPage([W, H]);
    const file = await snap(lines('Кравцов'), { put: async (d, p, r) => {
      const { env } = await import('@/core/env');
      const bytes = await env().encodeImage(r, 'image/jpeg', 0.95);
      put = async () => page.drawImage(await doc.embedJpg(bytes), { x: 0, y: 0, width: W, height: H });
      p.drawImage(await d.embedJpg(bytes), { x: 0, y: 0, width: W, height: H });
    } });
    await put();
    await addWordsLayer(doc, page, (await withPdfium(file, (d) => wordsFromGlyphs(d.glyphs(0)))).map((w): LayerWord => ({ ...w, w: w.w * part })));
    return { name: 'слой.pdf', bytes: await savePdf(doc) };
  };
  it.each([0.7, 0.8, 1, 1.15])('рамки слов шириной %s от настоящих: замена такая же, как на верном слое', async (part) => {
    const [now, want] = [await swap(await loose(part), 'Кравцов', 'Орловский'), await snap(lines('Орловский'))];
    expect(apart(await shoot(now), await shoot(want.bytes), { x: 40, y: 88, w: 340, h: 46 })).toBeLessThan(2.5);
    const [got, ideal] = [await text(now), await text(want.bytes)];
    for (const w of got) {
      const o = ideal.find((x) => x.text === w.text && Math.abs(x.by - w.by) < 5)!;
      expect(o, w.text).toBeDefined();
      expect(Math.abs(o.x - w.x), w.text).toBeLessThan(1.5);
    }
  });
});
