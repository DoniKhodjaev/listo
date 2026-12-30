import { beforeAll, describe, expect, it } from 'vitest';
import { env, silentCtx as ctx } from '@/core/env';
import { embedImage, loadPdf } from '@/core/doc';
import { wrapText } from '@/core/fonts';
import { withPdfium } from '@/core/pdfium';
import * as bk from '@/core/ops/bake';
import { listFields } from '@/core/ops/forms';
import * as st from '@/core/ops/stamp-maker';
import { installNodeEnv } from './node-env';
import { darkness, inspect, makePdf, pixel, samplePng } from './fixtures';

beforeAll(installNodeEnv);

const run = async (f: Awaited<ReturnType<typeof makePdf>>, objects: Partial<bk.Obj>[], more: Partial<bk.BakeInput> = {}) =>
  bk.bake(f, { objects: objects.map((o, i) => ({ id: String(i), page: 0, x: 0, y: 0, w: 100, h: 50, ...o }) as bk.Obj), erase: {}, assets: {}, ...more }, ctx);
const shape = { kind: 'shape' as const, shape: 'rect' as const, width: 0 };

describe('объекты редактора', () => {
  it.each([0, 90, 180, 270])('фигура встаёт туда, где стояла на экране, поворот страницы %i', async (rotate) => {
    const f = await makePdf({ pages: 1, rotate, text: () => [''] });
    const b = await run(f, [{ ...shape, x: 40, y: 60, w: 100, h: 30, fill: '#d6402b' }]);
    expect(await pixel(b, 0, 50, 70)).toEqual([214, 64, 43]);
    expect(await pixel(b, 0, 135, 85)).toEqual([214, 64, 43]);
    expect(await pixel(b, 0, 50, 100)).toEqual([255, 255, 255]);
    expect(await pixel(b, 0, 150, 70)).toEqual([255, 255, 255]);
    expect((await inspect(b)).ok).toBe(true);
  });

  it('режимы наложения и прозрачность считаются как на экране', async () => {
    const f = await makePdf({ pages: 1, text: () => [''] });
    const base = { ...shape, x: 0, y: 0, w: 200, h: 100, fill: '#80c0ff' };
    const top = { ...shape, x: 50, y: 20, w: 100, h: 60, fill: '#ff8040' };
    const at = async (o: Partial<bk.Obj>) => pixel(await run(f, [base, { ...top, ...o } as never]), 0, 100, 50);
    const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThanOrEqual(2));
    near(await at({ blend: 'multiply' }), [128, 96, 64]);
    near(await at({ blend: 'screen' }), [255, 224, 255]);
    near(await at({ blend: 'darken' }), [128, 128, 64]);
    near(await at({ blend: 'difference' }), [127, 64, 191]);
    near(await at({ opacity: 0.5 }), [191, 160, 159]);
  });

  it('текст: переносы, выравнивание и поиск по нему', async () => {
    const f = await makePdf({ pages: 1, text: () => [''] });
    const t = { kind: 'text' as const, text: 'Согласовано без замечаний\nИ. о. директора', font: 'ptsans', size: 14, color: '#2b3fa8', align: 'right' as const, leading: 1.3, x: 300, y: 100, w: 120, h: 80 };
    const b = await run(f, [t]);
    const text = (await inspect(b)).text[0].replace(/\s+/g, ' ');
    expect(text).toContain('Согласовано');
    expect(text).toContain('И. о. директора');
    const hit = await withPdfium({ name: 'x', bytes: b }, (d) => d.find(0, 'директора')[0].boxes[0]);
    expect(Math.abs(hit.x + hit.w - 420)).toBeLessThan(2);
    expect(wrapText('один два три', 45, (s) => s.length * 6)).toEqual(['один', 'два три']);
    expect(wrapText('сверхдлинноеслово', 30, (s) => s.length * 6)).toEqual(['сверх', 'длинн', 'оесло', 'во']);
    expect(wrapText('а\n\nб', 100, (s) => s.length * 6)).toEqual(['а', '', 'б']);
  });

  it('говорит, каких букв не будет в файле', async () => {
    const text = { text: 'Срок до 二〇五 года, ≤ 5 Ω', font: 'times', bold: true };
    expect(await bk.lostLetters(text)).toBe('二〇五');
    expect(await bk.lostLetters({ ...text, text: 'Срок до 2035 года' })).toBe('');
    // В шрифте из библиотеки нужные буквы есть, а запасным остаются наши
    const own = await env().asset('fonts/pdf/Pacifico-Regular.ttf');
    expect(await bk.lostLetters({ ...text, font: 'custom:1' }, own)).toBe('二〇五');
  });

  it('текст по ширине: строки доходят до края, а пробелы между словами настоящие', async () => {
    const f = await makePdf({ pages: 1, text: () => [''] });
    const text = 'Товар  передаётся на складе №\u00a05 в течение десяти рабочих дней после оплаты счёта.';
    const b = await run(f, [{ kind: 'text', text, font: 'times', size: 12, color: '#000000', align: 'justify', leading: 1.3, x: 50, y: 50, w: 170, h: 100 } as never]);
    const letters = (await withPdfium({ name: 'x', bytes: b }, (d) => d.glyphs(0))).filter((g) => !g.gen);
    const rows = [...new Set(letters.map((g) => Math.round(g.by)))].map((y) => letters.filter((g) => Math.round(g.by) === y));
    // Два пробела подряд движок отдаёт одним
    expect(rows.map((r) => r.map((g) => g.c).join('').trim()).join(' ')).toBe(text.replace(/ +/g, ' '));
    const ends = rows.map((r) => r.at(-1)!.bx + r.at(-1)!.adv!);
    expect(rows.length).toBeGreaterThan(2);
    for (const x of ends.slice(0, -1)) expect(x).toBeCloseTo(220, 0);
    // Последняя строка остаётся как есть
    expect(ends.at(-1)).toBeLessThan(200);
  });

  it('картинка: обрезка, отражение, поворот', async () => {
    const f = await makePdf({ pages: 1, text: () => [''] });
    // Слева красное, справа синее
    const data = new Uint8ClampedArray(40 * 20 * 4);
    for (let i = 0; i < 800; i++) data.set(i % 40 < 20 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
    const png = await env().encodeImage({ width: 40, height: 20, data }, 'image/png');
    const img = { kind: 'image' as const, asset: 'a', x: 100, y: 100, w: 80, h: 40 };
    const assets = { a: png };
    expect(await pixel(await run(f, [img], { assets }), 0, 110, 120)).toEqual([255, 0, 0]);
    expect(await pixel(await run(f, [{ ...img, flipX: true }], { assets }), 0, 110, 120)).toEqual([0, 0, 255]);
    expect(await pixel(await run(f, [{ ...img, crop: { x: 0.5, y: 0, w: 0.5, h: 1 } }], { assets }), 0, 105, 120)).toEqual([0, 0, 255]);
    // После поворота на 90° по часовой левый край уходит наверх
    const r = await run(f, [{ ...img, angle: 90 }], { assets });
    expect(await pixel(r, 0, 140, 90)).toEqual([255, 0, 0]);
    expect(await pixel(r, 0, 140, 150)).toEqual([0, 0, 255]);
  });

  it('рисунок пером, стрелка, пометки, заметка и ссылка', async () => {
    const f = await makePdf({ pages: 2 });
    const b = await run(f, [
      { kind: 'ink', color: '#2b3fa8', width: 4, strokes: [Array.from({ length: 20 }, (_, i) => [i / 19, 0.5, 0.5]).flat()], x: 300, y: 300, w: 200, h: 40 },
      { kind: 'shape', shape: 'arrow', stroke: '#d6402b', width: 3, points: [[0, 0], [1, 1]], x: 300, y: 400, w: 100, h: 100 },
      { kind: 'mark', style: 'highlight', color: '#ffe066', boxes: [{ x: 50, y: 50, w: 120, h: 16 }] },
      { kind: 'mark', style: 'squiggly', color: '#d6402b', boxes: [{ x: 50, y: 80, w: 120, h: 16 }] },
      { kind: 'note', text: 'Проверить сумму', color: '#ffd84d', x: 400, y: 50, w: 20, h: 20 },
      { kind: 'link', target: 1, x: 50, y: 700, w: 100, h: 20 },
    ], { author: 'Анна' });
    expect((await inspect(b)).ok).toBe(true);
    const [r, g, bl] = await pixel(b, 0, 400, 320);
    expect(bl).toBeGreaterThan(r + 60);
    expect(g).toBeLessThan(140);
    expect(await withPdfium({ name: 'x', bytes: b }, (d) => d.annotCount(0))).toBe(4);
    // Жёлтый маркер не закрывает чёрные буквы: умножение, а не заливка
    const word = await withPdfium(f, (d) => d.find(0, 'Настоящий')[0].boxes[0]);
    const over = await run(f, [{ kind: 'mark', style: 'highlight', color: '#ffe066', boxes: [word] }]);
    const [pw, ph] = [595.28, 841.89];
    expect(await darkness(over, 0, word.x / pw, word.y / ph, word.w / pw, word.h / ph, 90)).toBeGreaterThan(0.05);
    const flat = await run(f, [{ kind: 'mark', style: 'highlight', color: '#ffe066', boxes: [{ x: 50, y: 50, w: 120, h: 16 }] }], { flatten: true });
    expect(await withPdfium({ name: 'x', bytes: flat }, (d) => d.annotCount(0))).toBe(0);
  });

  it('правка на месте: старый текст исчезает, картинка под ним цела', async () => {
    const f = await makePdf({ pages: 1, draw: async (d) => d.getPage(0).drawImage(await embedImage(d, samplePng(60, 60)), { x: 300, y: 300, width: 120, height: 120 }) });
    const [box, img] = await withPdfium(f, (d) => [d.find(0, 'Настоящий договор')[0].boxes[0], d.images(0)[0]] as const);
    expect(img.place).toMatchObject({ w: 120, h: 120, angle: 0, flipY: false });
    const before = (await inspect(f.bytes)).text[0];
    // Превью стирает только на картинке, файл остаётся прежним
    await withPdfium(f, (d) => {
      const clean = d.render(0, 1, { erase: { text: [box], images: [0] } });
      const at = (r: typeof clean, x: number, y: number) => [...r.data.subarray((Math.round(y) * r.width + Math.round(x)) * 4, (Math.round(y) * r.width + Math.round(x)) * 4 + 3)];
      expect(at(clean, img.box.x + 60, img.box.y + 60)).toEqual([255, 255, 255]);
      expect(at(d.render(0, 1), img.box.x + 60, img.box.y + 60)).not.toEqual([255, 255, 255]);
      expect(d.text(0)).toContain('Настоящий договор');
    });
    const b = await run(f, [{ kind: 'text', text: 'Новое соглашение', font: 'arial', size: 12, color: '#000000', align: 'left', leading: 1.2, x: box.x, y: box.y, w: 200, h: 20 }], { erase: { 0: { text: [box], images: [0] } } });
    const text = (await inspect(b)).text[0];
    expect(before).toContain('Настоящий договор');
    expect(text).not.toContain('Настоящий');
    expect(text).toContain('Новое соглашение');
    expect(await withPdfium({ name: 'x', bytes: b }, (d) => d.images(0).length)).toBe(0);
  });

  it('скрывает насовсем', async () => {
    const f = await makePdf({ pages: 1 });
    const box = await withPdfium(f, (d) => d.find(0, 'Настоящий договор')[0].boxes[0]);
    const b = await run(f, [{ kind: 'redact', black: true, x: box.x - 1, y: box.y - 1, w: box.w + 2, h: box.h + 2 }]);
    expect((await inspect(b)).text[0]).not.toContain('Настоящий');
    expect(await pixel(b, 0, box.x + 10, box.y + box.h / 2)).toEqual([0, 0, 0]);
  });
});

describe('поля формы', () => {
  it.each([0, 90])('создаёт поля всех видов, поворот %i', async (rotate) => {
    const f = await makePdf({ pages: 1, rotate, text: () => [''] });
    const fld = (type: bk.FieldObj['type'], y: number, more: Partial<bk.FieldObj> = {}) => ({ kind: 'field' as const, type, name: type, x: 60, y, w: 160, h: 22, ...more });
    const b = await run(f, [
      fld('text', 40, { value: 'Привет', required: true }), fld('multiline', 80, { h: 60 }), fld('check', 150, { w: 16, h: 16, value: 'да' }),
      fld('radio', 180, { w: 16, h: 16, name: 'пол', options: ['м'] }), fld('radio', 180, { x: 100, w: 16, h: 16, name: 'пол', options: ['ж'], value: '1' }),
      fld('select', 210, { options: ['Казань', 'Москва'], value: 'Москва' }), fld('list', 240, { h: 50, options: ['а', 'б'] }),
      fld('date', 300), fld('button', 330, { label: 'Печать', action: 'print' }), fld('signature', 360, { h: 40 }), fld('text', 420, { name: 'text' }),
    ]);
    expect((await inspect(b)).ok).toBe(true);
    const list = await listFields({ name: 'x', bytes: b });
    const by = Object.fromEntries(list.map((x) => [x.name, x]));
    expect(by.text).toMatchObject({ kind: 'text', value: 'Привет', required: true });
    expect(by.text.places).toHaveLength(2);
    expect(by.text.places[0].box).toMatchObject({ x: 60, y: 40, w: 160, h: 22 });
    expect(by.check.value).toBe(true);
    expect(by['пол']).toMatchObject({ kind: 'radio', value: 'ж', options: ['м', 'ж'] });
    expect(by.select).toMatchObject({ value: 'Москва', options: ['Казань', 'Москва'] });
    expect(by.signature.kind).toBe('signature');
    // Значение видно на листе и не лежит на боку
    const box = await withPdfium({ name: 'x', bytes: (await run({ name: 'x', bytes: b }, [], { flatten: true })) }, (d) => d.find(0, 'Привет')[0]?.boxes[0]);
    expect(box.w).toBeGreaterThan(box.h);
    expect(box.y).toBeGreaterThan(38);
    expect(box.y + box.h).toBeLessThan(64);
  });
});

describe('ножницы', () => {
  it('вектором: кусок страницы вставляется в другой файл резким', async () => {
    const f = await makePdf({ pages: 1, rotate: 90 });
    const box = await withPdfium(f, (d) => d.find(0, 'Страница 1')[0].boxes[0]);
    const area = { x: box.x - 4, y: box.y - 4, w: box.w + 8, h: box.h + 8 };
    const cut = await bk.cutVector(f, { page: 0, box: area });
    const i = await inspect(cut);
    expect(i).toMatchObject({ ok: true, pages: 1, sizes: [[Math.round(area.w), Math.round(area.h)]] });
    expect(i.text[0]).toContain('Страница 1');
    const target = await makePdf({ pages: 1, text: () => [''] });
    const b = await run(target, [{ kind: 'pdf', asset: 'c', source: 0, x: 200, y: 300, w: area.w * 2, h: area.h * 2, blend: 'multiply' }], { assets: { c: cut } });
    const hit = await withPdfium({ name: 'x', bytes: b }, (d) => d.find(0, 'Страница 1')[0].boxes[0]);
    expect(Math.abs(hit.x - 208)).toBeLessThan(2);
    expect(hit.y).toBeGreaterThan(300);
  });
  it('лассо и картинка без бумаги', async () => {
    const f = await makePdf({ pages: 1, text: () => ['ПОДПИСЬ'] });
    const box = await withPdfium(f, (d) => d.find(0, 'ПОДПИСЬ')[0].boxes[0]);
    const c = await bk.cutImage(f, { page: 0, box: { x: box.x - 20, y: box.y - 20, w: box.w + 40, h: box.h + 40 }, dpi: 200, clear: true, trim: true, ink: '#2b3fa8' });
    const r = await env().decodeImage(c.png);
    expect(r.width / r.height).toBeGreaterThan(3);
    expect(r.data[3]).toBe(0);
    let blue = 0;
    for (let i = 0; i < r.data.length; i += 4) if (r.data[i + 3] > 200 && r.data[i + 2] > r.data[i] + 80) blue++;
    expect(blue).toBeGreaterThan(200);
    const area = { x: box.x, y: box.y, w: box.w, h: box.h };
    const tri: [number, number][] = [[area.x, area.y], [area.x + area.w / 2, area.y], [area.x, area.y + area.h]];
    const l = await env().decodeImage((await bk.cutImage(f, { page: 0, box: area, path: tri, dpi: 144, clear: false })).png);
    expect(l.data[3]).toBe(255);
    expect(l.data[l.data.length - 1]).toBe(0);
    expect((await inspect(await bk.cutVector(f, { page: 0, box: area, path: tri }))).ok).toBe(true);
  });
});

describe('печати и подписи', () => {
  const spec: st.StampSpec = { shape: 'round', color: '#2b3fa8', size: 40, ring: 'Общество с ограниченной ответственностью «Ромашка»', ring2: 'ОГРН 1234567890123 · г. Казань', center: 'Для\nдокументов', border: 2, star: true, bold: true, font: 'arial' };
  it.each([
    ['round', spec],
    ['oval', { ...spec, shape: 'oval', size: 50, height: 32 }],
    ['rect', { ...spec, shape: 'rect', size: 60, height: 24, ring: '', ring2: '', center: 'КОПИЯ ВЕРНА\n«__» ________ 20__ г.', big: true, radius: 2 }],
    ['triangle', { ...spec, shape: 'triangle', ring: '', ring2: '', center: 'Срочно' }],
  ] as [string, st.StampSpec][])('%s', async (_n, s) => {
    const b = await st.makeStamp(s);
    const i = await inspect(b);
    expect(i).toMatchObject({ ok: true, pages: 1 });
    const letters = i.text[0].replace(/\s/g, '');
    for (const w of s.center.match(/[А-яё]{3,}/g)!) expect(letters).toContain(w);
    expect(await darkness(b, 0, 0, 0, 1, 1, 200)).toBeGreaterThan(0.05);
  });
  it('живой оттиск прозрачен вокруг и неровен внутри', async () => {
    const b = await st.makeStamp(spec);
    const w = await st.wornStamp(b, { strength: 0.6, seed: 3 });
    const r = await env().decodeImage(w.png);
    expect(r.data[3]).toBe(0);
    const levels = new Set<number>();
    for (let i = 3; i < r.data.length; i += 4) if (r.data[i]) levels.add(r.data[i] >> 4);
    expect(levels.size).toBeGreaterThan(8);
  });
  it('подпись шрифтом и пером', async () => {
    const t = await inspect(await st.typedSignature({ text: 'Петрова', font: 'marck', color: '#2b3fa8', flourish: true }));
    expect(t.text[0]).toContain('Петрова');
    const d = await st.drawnSignature({ strokes: [[10, 50, 0.5, 60, 10, 0.5, 120, 60, 0.5, 200, 30, 0.5]], width: 5, color: '#1d2321' });
    expect(await darkness(d, 0, 0, 0, 1, 1, 200)).toBeGreaterThan(0.01);
    await expect(st.drawnSignature({ strokes: [], width: 5, color: '#000' })).rejects.toThrow(/пустое/);
    void loadPdf;
  });
});
