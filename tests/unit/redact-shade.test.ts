import { PDFName, PDFRawStream, PDFStream, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { silentCtx as ctx, type PdfFile, type Raster } from '@/core/env';
import { decode } from '@/core/content';
import { loadPdf, newPdf, savePdf } from '@/core/doc';
import { redact } from '@/core/ops/decorate';
import type { Box } from '@/core/pdfium';
import { installNodeEnv } from './node-env';
import { flate, pictures, type Dict } from './shots';
import { apart, shoot, text } from './snapped';

beforeAll(installNodeEnv);

/** Тени, переходы цвета и маски: так страницу пишет браузер, когда её сохраняют в PDF */

const N = PDFName.of;
const [W, H] = [400, 300];

/** Зерно вместо букв: таких точек в файле больше нигде нет, и по ним видно, осталось ли закрашенное */
const grain = (n: number, seed = 1) => Uint8Array.from({ length: n }, () => (seed = (seed * 48271) % 2147483647) & 255);
const gray = (doc: PDFDocument, width: number, height: number, data: Uint8Array, more: Dict = {}) => flate(doc, { width, height } as Raster, data, { ColorSpace: 'DeviceGray', ...more });
const stream = (doc: PDFDocument, code: string, dict: Dict = {}) => doc.context.register(doc.context.stream(code, dict as never));
const form = (doc: PDFDocument, code: string, res: Dict, more: Dict = {}) => stream(doc, code, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, W, H], Group: { S: 'Transparency', CS: 'DeviceGray' }, Resources: res, ...more });
const mask = (doc: PDFDocument, code: string, res: Dict, more?: Dict) => ({ SMask: { S: 'Luminosity', G: form(doc, code, res, more) } });
const cell = (doc: PDFDocument, code: string, res: Dict) => stream(doc, code, { Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, W, H], XStep: W, YStep: H, Resources: res });
const FONT = { Font: { F1: { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' } } };
const say = (s: string, x: number, y: number, size = 14) => `BT /F1 ${size} Tf ${x} ${y} Td (${s}) Tj ET\n`;

/** Листы с одним и тем же списком всего, что в них есть */
const sheets = async (codes: string[], res: (doc: PDFDocument) => Dict): Promise<PdfFile> => {
  const doc = await newPdf();
  const list = doc.context.register(doc.context.obj({ ...FONT, ...res(doc) } as never));
  for (const code of codes) {
    const { node } = doc.addPage([W, H]);
    node.set(N('Resources'), list);
    node.set(N('Contents'), stream(doc, code));
  }
  return { name: 'x.pdf', bytes: await savePdf(doc) };
};
/** Рамка в мерах листа: слева, снизу, ширина и высота */
type Area = [x: number, y: number, w: number, h: number];
const cover = async (file: PdfFile, ...areas: Area[]) => (await redact(file, { areas: areas.map(([x, y, w, h]) => ({ page: 0, x: x / W, y: (H - y - h) / H, w: w / W, h: h / H })), black: true }, ctx))[0];

const streams = async (bytes: Uint8Array) => (await loadPdf({ name: 'x', bytes })).context.enumerateIndirectObjects().flatMap(([, x]: [unknown, PDFObject]) => (x instanceof PDFStream && String(x.dict.lookup(N('Filter'))) !== '/DCTDecode' ? [decode(x)] : []));
const latin = (b: Uint8Array) => Buffer.from(b).toString('latin1');
/** Сколько кусков этих точек нашлось в файле */
const left = async (bytes: Uint8Array, dots: Uint8Array) => {
  const all = (await streams(bytes)).map(latin);
  return Array.from({ length: Math.floor(dots.length / 16) }, (_, i) => latin(dots.slice(i * 16, i * 16 + 16))).filter((s) => all.some((x) => x.includes(s))).length;
};
const spoken = async (bytes: Uint8Array, word: string) => (await streams(bytes)).some((x) => latin(x).includes(word));
const PICTURE = 'картинкой';

describe('закраска там, где слово видно сквозь маску или узор', () => {
  const SHADE = grain(87 * 20);
  const AT: Area = [100, 150, 87, 20];
  const shown = (doc: PDFDocument, dots = SHADE) => [`q ${AT[2]} 0 0 ${AT[3]} ${AT[0]} ${AT[1]} cm /Im Do Q`, { XObject: { Im: gray(doc, 87, 20, dots) } }] as const;
  const box = AT.join(' ');
  const WAYS: Record<string, [code: string, res: (doc: PDFDocument) => Dict]> = {
    'тень слова': [`q /G1 gs 0 g ${box} re f Q\n`, (doc) => ({ ExtGState: { G1: mask(doc, ...shown(doc)) } })],
    'узор со словом': [`q /Pattern cs /P1 scn ${box} re f Q\n`, (doc) => ({ Pattern: { P1: cell(doc, ...shown(doc)) } })],
    'подпись с прозрачным фоном, маска которой стоит и в общем списке': [`q ${AT[2]} 0 0 ${AT[3]} ${AT[0]} ${AT[1]} cm /I2 Do Q\n`, (doc) => {
      const soft = gray(doc, 87, 20, SHADE);
      return { XObject: { I1: soft, I2: gray(doc, 87, 20, new Uint8Array(87 * 20), { SMask: soft }) } };
    }],
  };
  it.each(Object.keys(WAYS))('%s ровно под меткой: из файла уходит, даже если список у листов общий', async (kind) => {
    const [code, res] = WAYS[kind];
    const file = await sheets([`${code}${say('SECRET', 104, 155)}${say('public', 50, 60)}`, say('second', 50, 60)], res);
    expect(await left(file.bytes, SHADE)).toBeGreaterThan(50);
    const out = await cover(file, AT);
    expect(await left(out.bytes, SHADE)).toBe(0);
    expect((await text(out.bytes)).map((w) => w.text)).toEqual(['public']);
    expect(out.note).not.toContain(PICTURE);
  });

  // Мелкая картинка в узоре обычно зернистый фон, и лист из-за неё картинкой не делаем
  it.each(Object.keys(WAYS).filter((kind) => !kind.startsWith('узор')))('%s под меткой лишь частью: закрытого в файле нет', async (kind) => {
    const [code, res] = WAYS[kind];
    const file = await sheets([`${code}${say('public', 50, 60)}`, say('second', 50, 60)], res);
    const out = await cover(file, [AT[0] - 5, AT[1] - 5, 50, AT[3] + 10]);
    const hidden = Uint8Array.from({ length: 20 * 32 }, (_, i) => SHADE[Math.floor(i / 32) * 87 + (i % 32)]);
    expect(await left(file.bytes, hidden)).toBeGreaterThan(30);
    expect(await left(out.bytes, hidden)).toBe(0);
  });

  it.each(['узор', 'маска'])('метка на весь лист, а скан виден сквозь (%s): от него ничего не остаётся', async (kind) => {
    const scan = grain(W * H);
    const inner = (doc: PDFDocument) => [`q ${W} 0 0 ${H} 0 0 cm /Im Do Q`, { XObject: { Im: gray(doc, W, H, scan) } }] as const;
    const file = await sheets([kind === 'узор' ? `/Pattern cs /P1 scn 0 0 ${W} ${H} re f` : `/G1 gs 0 g 0 0 ${W} ${H} re f`], (doc) => (kind === 'узор' ? { Pattern: { P1: cell(doc, ...inner(doc)) } } : { ExtGState: { G1: mask(doc, ...inner(doc)) } }));
    const out = await cover(file, [0, 0, W, H]);
    expect(await left(out.bytes, scan)).toBe(0);
  });

  const HEADINGS: Record<string, [code: string, res: (doc: PDFDocument) => Dict]> = {
    'сквозь маску': ['q /G1 gs 0.2 0.4 0.9 rg 40 180 320 60 re f Q\n', (doc) => ({ ExtGState: { G1: mask(doc, `1 g ${say('SECRET heading', 50, 200, 24)}`, FONT) } })],
    'узором': ['q /Pattern cs /P1 scn 40 180 320 60 re f Q\n', (doc) => ({ Pattern: { P1: cell(doc, say('SECRET heading', 50, 200, 24), FONT) } })],
  };
  it.each(Object.keys(HEADINGS))('заголовок, нарисованный %s: ни целиком закрытый, ни закрытый наполовину в файле не остаётся', async (kind) => {
    const [code, res] = HEADINGS[kind];
    const file = await sheets([code + say('public', 50, 60), say('second', 50, 60)], res);
    expect(await spoken(file.bytes, 'SECRET')).toBe(true);
    const whole = await cover(file, [35, 175, 330, 70]);
    expect(await spoken(whole.bytes, 'SECRET')).toBe(false);
    expect(whole.note).not.toContain(PICTURE);
    const half = await cover(file, [45, 175, 110, 70]);
    expect(await spoken(half.bytes, 'SECRET')).toBe(false);
    expect(half.note).toContain(PICTURE);
  });

  it('слово с мягкой тенью написано дважды, и чёрная метка закрывает обе строки', async () => {
    // Строку на месте тени браузер пишет невидимо и раньше самого слова, а в тексте листа остаётся только первая
    const file = await sheets([`q /A0 gs ${say('SECRET heading', 50, 188, 24)}Q\n${say('SECRET heading', 50, 200, 24)}${say('public', 50, 60)}`], () => ({ ExtGState: { A0: { ca: 0 } } }));
    const [out] = await redact(file, { words: 'SECRET', black: true }, ctx);
    const { width, data } = await shoot(out.bytes);
    const k = width / W;
    // Слово стоит на высоте 200, и его буквы доходят до 217
    for (const y of [190, 200, 208, 216]) for (const x of [55, 90, 130]) expect([x, y, data[(Math.round((H - y) * k) * width + Math.round(x * k)) * 4]]).toEqual([x, y, 0]);
    expect((await text(out.bytes)).map((w) => w.text)).not.toContain('SECRET');
    expect(out.note).toContain('удалено фрагментов: 1');
  });

  it('картинка, которая на соседнем листе служит маской, там остаётся прежней', async () => {
    const draw = (name: string) => `q ${AT[2]} 0 0 ${AT[3]} ${AT[0]} ${AT[1]} cm /${name} Do Q\n`;
    const file = await sheets([draw('Gray'), draw('Tint')], (doc) => {
      const Gray = gray(doc, 87, 20, SHADE);
      return { XObject: { Gray, Tint: gray(doc, 87, 20, new Uint8Array(87 * 20), { SMask: Gray }) } };
    });
    const was = await shoot(file.bytes, 2, 1);
    const out = await cover(file, [AT[0] - 5, AT[1] - 5, 50, AT[3] + 10]);
    expect(apart(was, await shoot(out.bytes, 2, 1), { x: 0, y: 0, w: W, h: H }, 2)).toBe(0);
  });

  it('слово, нарисованное одной фигурой по размеру метки, исчезает', async () => {
    const steps = Array.from({ length: 12 }, (_, i) => `${100 + (i % 2) * 86.25} ${150 + (i + 1) * 1.55} l`).join(' ');
    const file = await sheets([`0 g 100 150 m ${steps} 186.25 170 l h f\n${say('public', 50, 60)}`], () => ({}));
    expect(await spoken(file.bytes, '186.25')).toBe(true);
    const out = await cover(file, [100, 150, 86.25, 20]);
    expect(await spoken(out.bytes, '186.25 15')).toBe(false);
    expect((await text(out.bytes)).map((w) => w.text)).toEqual(['public']);
  });
});

describe('лист с мягкими тенями после закраски', () => {
  /** Тень карточки: мягкий прямоугольник, а сама карточка из неё вырезана. Оси листа перевёрнуты и сжаты, как их ставит Chrome. */
  const [w, h] = [150, 90];
  const soft = Uint8Array.from({ length: w * h }, (_, i) => {
    const [x, y] = [i % w, Math.floor(i / w)];
    return Math.min(255, Math.min(x, w - 1 - x, y, h - 1 - y) * 17);
  });
  const shadow = `q 0 0 1600 1200 re 240 240 1120 560 re W* n /G1 gs 0 g 120 160 1360 760 re f Q\n`;
  const page = (code: string) => `.25 0 0 -.25 0 ${H} cm\n${shadow}1 g 240 240 1120 560 re f\n4 0 0 -4 0 1200 cm\n${code}`;
  const res = (doc: PDFDocument): Dict => ({
    ExtGState: { G1: { ca: 0.5, ...mask(doc, 'q 1360 0 0 -760 120 920 cm /Im Do Q', { XObject: { Im: gray(doc, w, h, soft) } }, { BBox: [0, 0, 1600, 1200] }) }, A1: { ca: 0.7, CA: 0.7 } },
    XObject: { Faint: form(doc, `0 g ${say('To: SECRET person', 80, 40)}`, FONT) },
  });
  /** Всё, кроме самой метки */
  const AROUND: Box[] = [{ x: 0, y: 0, w: W, h: 60 }, { x: 0, y: 60, w: 58, h: 140 }, { x: 342, y: 60, w: 58, h: 140 }, { x: 0, y: 202, w: W, h: 40 }];

  const PAIR = 'q 0 0 1600 1200 re 240 240 1120 560 re W* n /A5 gs 0 g /M1 gs 120 160 1360 760 re f /Off gs /M2 gs 120 160 1360 760 re f /Off gs Q\n';
  const pair = (doc: PDFDocument): Dict => {
    const { ExtGState: { G1: { SMask } } } = res(doc) as unknown as Record<string, Record<string, Dict>>;
    return { ExtGState: { A5: { ca: 0.3 }, M1: { SMask }, M2: { SMask }, Off: { SMask: 'None' } } };
  };
  const ORDER = page(`0 g ${say('Order of SECRET person', 80, 150)}`);
  it.each<[string, string, (doc: PDFDocument) => Dict, string[]]>([
    ['слово на карточке', ORDER, res, ['Order', 'of', 'person']],
    ['полупрозрачная строка в стороне от тени', page(`0 g ${say('Order', 80, 150)}q /A1 gs /Faint Do Q\n`), res, ['Order', 'To:', 'person']],
    // Силу тени браузер называет один раз, а тени потом включает и выключает
    ['две тени одной силы', page(`0 g ${say('Order of SECRET person', 80, 150)}`).replace(shadow, PAIR), pair, ['Order', 'of', 'person']],
    ['команды записаны без пробелов', ORDER.replace(' /G1', '/G1'), res, ['Order', 'of', 'person']],
    // Матрица рисунка и оси листа вместе ничего не меняют, но движок должен учесть обе
    ['карточка внутри рисунка со своими осями', 'q .5 0 0 .5 10 20 cm /All Do Q', (doc) => ({ XObject: { All: form(doc, ORDER, { ...FONT, ...res(doc) }, { Matrix: [2, 0, 0, 2, -20, -40] }) } }), ['Order', 'of', 'person']],
  ])('%s: лист остаётся листом, а тень на своём месте', async (_, code, res, words) => {
    const file = await sheets([code], res);
    const was = await shoot(file.bytes);
    // Тень видна: рядом с карточкой темнее, чем у края листа
    expect(apart(was, { ...was, data: new Uint8ClampedArray(was.data.length).fill(255) }, { x: 50, y: 90, w: 8, h: 80 })).toBeGreaterThan(40);
    const [out] = await redact(file, { words: 'SECRET', black: true }, ctx);
    expect((await text(out.bytes)).map((x) => x.text)).toEqual(words);
    expect(out.note).not.toContain(PICTURE);
    expect(pictures(await loadPdf({ name: 'x', bytes: out.bytes })).every((x) => x instanceof PDFRawStream && x.dict.lookup(N('Filter')) !== N('DCTDecode'))).toBe(true);
    const now = await shoot(out.bytes);
    for (const part of AROUND) expect(apart(was, now, part)).toBeLessThan(0.5);
  });

  it('слой с мягким краем нарисован дважды, и одной копии не видно: лист остаётся листом', async () => {
    const file = await sheets([`/Hide gs /Row Do /Off gs /Fade gs /Row Do /Off gs 0 g ${say('Order of SECRET person', 80, 150)}`], (doc) => ({
      ExtGState: { Hide: mask(doc, `0 g 0 0 ${W} ${H} re f`, {}), Fade: mask(doc, `1 g 0 0 ${W} ${H} re f`, {}), Off: { SMask: 'None' } },
      XObject: { Row: form(doc, '0.8 0.9 1 rg 60 140 280 30 re f', {}) },
    }));
    const was = await shoot(file.bytes);
    const [out] = await redact(file, { words: 'SECRET', black: true }, ctx);
    expect(out.note).not.toContain(PICTURE);
    expect((await text(out.bytes)).map((x) => x.text)).toEqual(['Order', 'of', 'person']);
    for (const part of AROUND) expect(apart(was, await shoot(out.bytes), part)).toBeLessThan(0.5);
  });
});
