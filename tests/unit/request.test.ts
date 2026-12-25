import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { silentCtx as ctx, type PdfFile } from '@/core/env';
import { contains, fingerprint, hasRequest } from '@/core/marks';
import { listFields } from '@/core/ops/forms';
import { compress } from '@/core/ops/optimize';
import { rotatePages } from '@/core/ops/organize';
import { answerRequest, gatherSignatures, makeRequest, readRequest } from '@/core/ops/request';
import { fitText, moment, nextUp, waiting, type RequestInput } from '@/core/signing';
import { typedSignature } from '@/core/ops/stamp-maker';
import { withPdfium } from '@/core/pdfium';
import { darkness, inspect, makePdf, samplePng } from './fixtures';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);

const people = [{ id: 'a', name: 'Иван Петров', email: 'ivan@example.com' }, { id: 'b', name: 'Анна Белова' }];
const spot = (id: string, who: string, kind: 'sign' | 'name' | 'date' | 'text' | 'check', page: number, x: number, y: number, w = 150, h = 40, must = true) => ({ id, who, kind, page, x, y, w, h, must });
const spots = [
  spot('d1', 'a', 'date', 1, 60, 500, 90, 20), spot('s1', 'a', 'sign', 1, 60, 440), spot('n1', 'a', 'name', 0, 60, 600, 170, 20),
  spot('s2', 'b', 'sign', 1, 340, 440), spot('c2', 'b', 'check', 1, 340, 500, 14, 14, false),
];
const input = (o: Partial<RequestInput> = {}): RequestInput => ({ from: { name: 'Мария Соколова', email: 'maria@example.com' }, note: 'Жду до пятницы', due: '2027-01-15', queue: false, dates: 'dd.mm.yyyy', people, spots, ...o });
const paper = () => makePdf({ name: 'Договор.pdf', pages: 2 });
const at = '2026-12-25T10:15:00.000Z';
const hand = () => typedSignature({ text: 'Петров', font: 'caveat', color: '#1f2a7a', flourish: false });
const sign = async (f: PdfFile, who: 'a' | 'b', o: Partial<Record<string, object>> = {}) => {
  const picture = who === 'a' ? await hand() : samplePng(300, 100);
  const values = who === 'a' ? { s1: { picture }, n1: { text: 'Иван Петров' }, d1: { text: '25.12.2026' }, ...o } : { s2: { picture }, c2: { on: true }, ...o };
  return (await answerRequest(f, { who, at, zone: 180, values }))[0];
};
/** Доля тёмных точек в рамке: пусто там или что-то нарисовано */
const box = async (b: Uint8Array, page: number, r: { x: number; y: number; w: number; h: number }) => {
  const { width: W, height: H } = await withPdfium({ name: 'x', bytes: b }, (d) => d.page(page));
  return darkness(b, page, r.x / W, r.y / H, r.w / W, r.h / H, 170);
};

describe('запрос на подпись', () => {
  it('ставит места настоящими полями и помнит, кто что подписывает', async () => {
    const src = await paper();
    const [out] = await makeRequest(src, input(), ctx);
    expect(out.name).toBe('Договор — на подпись.pdf');
    expect(out.warn).toBeUndefined();
    expect(hasRequest(out.bytes)).toBe(true);
    expect(hasRequest(src.bytes)).toBe(false);
    const fields = await listFields(out);
    expect(fields.map((f) => [f.name, f.kind]).sort()).toEqual([
      ['Дата, Иван Петров', 'text'], ['Подпись, Анна Белова', 'signature'], ['Подпись, Иван Петров', 'signature'], ['Имя, Иван Петров', 'text'], ['Галочка, Анна Белова', 'check'],
    ].sort());
    const req = (await readRequest(out))!;
    expect(req).toMatchObject({ title: 'Договор', from: { name: 'Мария Соколова' }, note: 'Жду до пятницы', due: '2027-01-15', queue: false, hash: await fingerprint(src.bytes) });
    // По порядку чтения, а не в порядке добавления
    expect(req.spots.map((s) => s.id)).toEqual(['n1', 's1', 's2', 'd1', 'c2']);
    expect(waiting(req).map((p) => p.id)).toEqual(['a', 'b']);
    expect((await inspect(out.bytes)).text[1]).not.toContain('Подпись');
    // Пустое место видно на странице
    expect(await box(out.bytes, 1, { x: 60, y: 440, w: 150, h: 40 })).toBeGreaterThan(0);
  });

  it('копии подписывают порознь и собирают в один файл с листом подписания', async () => {
    const src = await paper();
    const [ask] = await makeRequest(src, input(), ctx);
    const one = await sign(ask, 'a');
    expect(one.name).toBe('Договор — Иван Петров.pdf');
    expect(one.note).toBe('ещё не подписали: Анна Белова');
    // Вписанное остаётся текстом страницы, поля этого человека исчезли
    expect((await inspect(one.bytes)).text.join(' ')).toMatch(/Иван Петров[\s\S]*25\.12\.2026/);
    expect((await listFields(one)).map((f) => f.name).sort()).toEqual(['Галочка, Анна Белова', 'Подпись, Анна Белова']);
    const two = await sign(ask, 'b');
    const [all] = await gatherSignatures([{ name: 'исходный.pdf', bytes: ask.bytes }, one, two], ctx);
    expect(all.name).toBe('Договор — подписан.pdf');
    expect(all.warn).toBeUndefined();
    const { pages, text } = await inspect(all.bytes);
    expect(pages).toBe(3);
    expect(text[2]).toContain('Лист подписания');
    expect(text[2]).toContain('ivan@example.com');
    expect(text[2]).toMatch(/Подписано 25 декабря 2026 г\. в 13:15 \(UTC\+3\)/);
    expect(text[2]).toContain('Подпись: стр. 2; Галочка: стр. 2');
    expect(text[2].replace(/\s/g, '')).toContain(await fingerprint(src.bytes));
    expect(await listFields(all)).toEqual([]);
    for (const b of [{ x: 60, y: 440, w: 150, h: 40 }, { x: 340, y: 440, w: 150, h: 40 }, { x: 340, y: 500, w: 14, h: 14 }]) expect(await box(all.bytes, 1, b)).toBeGreaterThan(0.01);
    const done = (await readRequest(all))!;
    expect(done.sheets).toBe(1);
    expect(waiting(done)).toEqual([]);
    // Готовый файл сверяем с копиями ещё раз: лист подписания отличием не считается
    const [again] = await gatherSignatures([all, two], ctx);
    expect((await inspect(again.bytes)).pages).toBe(3);
  });

  it('по очереди: второй не может подписать раньше первого', async () => {
    const [ask] = await makeRequest(await paper(), input({ queue: true }), ctx);
    expect(nextUp((await readRequest(ask))!).map((p) => p.id)).toEqual(['a']);
    await expect(sign(ask, 'b')).rejects.toThrow('Сейчас очередь за другим подписантом: Иван Петров');
    const one = await sign(ask, 'a');
    await expect(sign(one, 'a')).rejects.toThrow('Иван Петров: подпись в этом файле уже есть');
    const two = await sign(one, 'b');
    expect(two.name).toBe('Договор — подписан.pdf');
    expect((await inspect(two.bytes)).pages).toBe(3);
  });

  it('не даёт пропустить обязательное место, а необязательное можно', async () => {
    const [ask] = await makeRequest(await paper(), input(), ctx);
    await expect(sign(ask, 'a', { d1: { text: ' ' } })).rejects.toThrow('Заполнены не все места, осталось: 1');
    const two = await sign(ask, 'b', { c2: {} });
    expect((await listFields(two)).map((f) => f.name)).not.toContain('Галочка, Анна Белова');
  });

  it('замечает, что в одной копии страницу изменили', async () => {
    const [ask] = await makeRequest(await paper(), input(), ctx);
    const [fake] = await makeRequest(await makePdf({ name: 'Договор.pdf', pages: 2, text: (i) => [`Страница ${i + 1}`, i ? 'Сумма договора 900 000 рублей' : 'Настоящий договор'] }), input(), ctx);
    // Тот же номер запроса, но другой текст: так выглядит подмена
    const { PDFDocument, PDFName } = await import('@cantoo/pdf-lib');
    const [good, bad] = await Promise.all([PDFDocument.load(ask.bytes), PDFDocument.load(fake.bytes)]);
    const piece = good.context.lookup(good.catalog.get(PDFName.of('PieceInfo')));
    const { PDFObjectCopier } = await import('@cantoo/pdf-lib');
    bad.catalog.set(PDFName.of('PieceInfo'), PDFObjectCopier.for(good.context, bad.context).copy(piece!));
    const swapped = { name: 'подмена.pdf', bytes: await bad.save() };
    const [one, two] = [await sign(ask, 'a'), await sign(swapped, 'b')];
    await expect(gatherSignatures([one, two], ctx)).rejects.toThrow('посмотрите страницу 1');
  });

  it('разные документы и посторонние файлы не смешивает', async () => {
    const [a] = await makeRequest(await paper(), input(), ctx);
    const [b] = await makeRequest(await makePdf({ name: 'Акт.pdf' }), input(), ctx);
    await expect(gatherSignatures([await sign(a, 'a'), await sign(b, 'b')], ctx)).rejects.toThrow('это разные документы');
    await expect(gatherSignatures([await paper()], ctx)).rejects.toThrow('нет ни одного запроса на подпись');
    await expect(gatherSignatures([a], ctx)).rejects.toThrow('Ни одна копия ещё не подписана');
    const [part] = await gatherSignatures([await sign(a, 'a'), await makePdf({ name: 'Счёт.pdf' })], ctx);
    expect(part.note).toBe('подписали: Иван Петров');
    expect(part.warn).toBe('ещё не подписали: Анна Белова; без запроса на подпись, в работу не попали: Счёт.pdf');
  });

  it('место без подписанта и подписант без места: сразу говорит, что исправить', async () => {
    const f = await paper();
    await expect(makeRequest(f, input({ spots: [] }), ctx)).rejects.toThrow('Отметьте на листе хотя бы одно место');
    await expect(makeRequest(f, input({ spots: spots.slice(0, 3) }), ctx)).rejects.toThrow('Для подписанта «Анна Белова»');
  });

  it('переживает сжатие и поворот страниц', async () => {
    const [ask] = await makeRequest(await paper(), input(), ctx);
    const [small] = await compress(ask, { level: 'medium' } as never, ctx);
    expect(contains(small.bytes, '/ListoRequest')).toBe(true);
    const [turned] = await rotatePages(ask, { angle: 90 });
    const req = (await readRequest(turned))!;
    const s = req.spots.find((x) => x.id === 's1')!;
    // Место переехало вместе со страницей
    expect([s.w, s.h].map(Math.round)).toEqual([40, 150]);
    const out = await sign(turned, 'a');
    expect(await box(out.bytes, 1, s)).toBeGreaterThan(0.01);
  });

  it('файл версии 1.0, где программа ещё называлась Ottisk, подписывают и собирают дальше', async () => {
    const old = { name: 'Договор — подписал(а) Иван Петров.pdf', bytes: new Uint8Array(readFileSync('tests/fixtures/request-ottisk-1.0.pdf')) };
    expect(hasRequest(old.bytes)).toBe(true);
    expect(waiting((await readRequest(old))!).map((p) => p.id)).toEqual(['b']);
    const [small] = await compress(old, { level: 'medium' } as never, ctx);
    expect((await readRequest(small))!.answers).toHaveLength(1);
    const both = await sign(old, 'b', { c2: undefined });
    expect(contains(both.bytes, '/ListoRequest')).toBe(true);
    expect(waiting((await readRequest(both))!)).toEqual([]);
    const [done] = await gatherSignatures([both], ctx);
    expect(done.note).toContain('подписали все: Иван Петров, Анна Белова');
  });

  it('на повёрнутой странице подсказка и подпись стоят ровно', async () => {
    const src = await makePdf({ name: 'Скан.pdf', pages: 1, rotate: 90 });
    const own = [spot('s1', 'a', 'sign', 0, 100, 300, 160, 40)];
    const [ask] = await makeRequest(src, input({ people: [people[0]], spots: own }), ctx);
    const place = { x: 100, y: 300, w: 160, h: 40 };
    expect(await box(ask.bytes, 0, place)).toBeGreaterThan(0.005);
    expect(await box(ask.bytes, 0, { x: 100, y: 345, w: 160, h: 60 })).toBe(0);
    const out = await sign(ask, 'a', { n1: undefined, d1: undefined });
    expect(await box(out.bytes, 0, place)).toBeGreaterThan(0.01);
    expect((await inspect(out.bytes)).pages).toBe(2);
  });

  it('подгоняет надпись под место', () => {
    const m = (s: string, size: number) => s.length * size * 0.5;
    expect(fitText('Коротко', { w: 170, h: 20 }, m)).toEqual({ lines: ['Коротко'], size: 12 });
    expect(fitText('Очень длинное имя, которое не влезает в узкое место', { w: 100, h: 20 }, m).size).toBeLessThan(5);
    expect(fitText('несколько слов подряд, чтобы строк вышло больше одной', { w: 90, h: 60 }, m).lines.length).toBeGreaterThan(2);
  });

  it('показывает время по часам подписавшего', () => {
    expect(moment(at, 180)).toBe('25 декабря 2026 г. в 13:15 (UTC+3)');
    expect(moment(at, -210)).toBe('25 декабря 2026 г. в 06:45 (UTC−3:30)');
  });
});
