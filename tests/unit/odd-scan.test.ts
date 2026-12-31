import { beforeAll, describe, expect, it } from 'vitest';
import { loadPdf, savePdf } from '@/core/doc';
import { silentCtx as ctx } from '@/core/env';
import { pageWords } from '@/core/layout';
import { withPdfium } from '@/core/pdfium';
import { rewrite } from '@/core/scan/retype';
import { toHtml, toPptx, toText } from '@/core/ops/convert-out';
import { applyTextEdits, findReplace, replacer } from '@/core/ops/decorate';
import { crop, splitSpreads } from '@/core/ops/organize';
import { addWordsLayer, wordsFromGlyphs } from '@/core/ops/text';
import { installNodeEnv } from './node-env';
import { apart, H, shoot, snap, swap, text, W, type Line } from './snapped';

beforeAll(installNodeEnv);

/** Листы со сканом, над которыми до правки уже поработали другие инструменты или другие программы */

describe('лист обрезали, а слова отрезанной части остались в скрытом слое', () => {
  const book = (name: string): Line[] => [
    ['Глава первая', 40, 50, 13, 'Serif-Bold'], ['Глава вторая', 260, 50, 13, 'Serif-Bold'],
    [`Договор с ${name} подписан`, 30, 80], [`Общество, где ${name}`, 230, 80],
    ['директором завода, 45 шт.', 30, 96], ['заключило договор аренды', 230, 96],
    [`В нём ${name} назван.`, 30, 112], [`С ним ${name} согласен.`, 230, 112],
  ];
  const half = async (name: string) => (await splitSpreads(await snap(book(name)), { direction: 'vertical', rtl: false, skipPortrait: false, overlap: 0 }))[0];
  const cut = async (name: string, area: { x: number; y: number; w: number; h: number }) => (await crop(await snap(book(name)), { mode: 'area', area }))[0];

  it('после деления разворота слово меняется как обычно', async () => {
    const out = await swap(await half('Кравцов'), 'Кравцов', 'Орлов');
    const list = (await text(out)).map((w) => w.text);
    expect(list).toContain('Орлов');
    expect(list).not.toContain('Кравцов');
    const [now, want] = await Promise.all([out, (await half('Орлов')).bytes].map((x) => shoot(x)));
    expect(apart(now, want, { x: 0, y: 40, w: W / 2, h: 100 })).toBeLessThan(0.9);
  });

  it.each([['снизу', { x: 0, y: 0, w: 1, h: 0.3 }], ['сверху', { x: 0, y: 0.29, w: 1, h: 0.7 }], ['слева', { x: 0.52, y: 0, w: 0.48, h: 1 }], ['справа', { x: 0, y: 0, w: 0.5, h: 1 }]])('после обрезки %s слово меняется как обычно', async (_, area) => {
    const out = await swap(await cut('Кравцов', area), 'Кравцов', 'Орлов');
    const [now, want] = await Promise.all([out, (await cut('Орлов', area)).bytes].map((x) => shoot(x)));
    expect(apart(now, want, { x: 0, y: 0, w: W * area.w, h: H * area.h })).toBeLessThan(0.9);
  });

  it('и такой лист выходит страницей HTML и слайдом', async () => {
    const file = await half('Кравцов');
    const [page] = await toHtml(file, { mode: 'exact', pictures: true, dropRunning: false }, ctx);
    expect(new TextDecoder().decode(page.bytes)).toContain('подписан');
    const [slide] = await toPptx(file, { editable: true, dpi: 110 }, ctx);
    expect(slide.bytes.length).toBeGreaterThan(10_000);
  });
});

describe('вместо слова поставили целый абзац', () => {
  const part = 'Общество с ограниченной ответственностью «Северная строительная компания», именуемое в дальнейшем Подрядчик, ';

  it.each([['одинокая строка', 0], ['строка посреди текста', 1]])('%s: новое не встаёт, прежнее слово остаётся целым, и об этом сказано', async (_, n) => {
    const lines = (name: string): Line[] => (n ? [
      ['1.1. Заказчик обязуется принять работы и оплатить их', 40, 80],
      [`1.2. ${name} обязуется выполнить работы в срок`, 40, 93],
      ['1.3. Все споры решаются путём переговоров сторон', 40, 106],
    ] : [['Подрядчик', 40, 80], [name, 40, 106], ['Адрес', 40, 132]]);
    const file = await snap(lines('Кравцов'));
    const long = part.repeat(9).trim();
    const [left] = await findReplace(file, { find: 'Кравцов', replace: long, matchCase: true, wholeWord: true });
    // Пометка в сценарии теряется, а предупреждение доходит до конца
    expect([left.note, left.warn]).toEqual(['замен: 0', 'не удалось вписать: 1']);
    expect((await text(left.bytes)).map((w) => w.text)).toContain('Кравцов');
    // Рассылке деваться некуда: лишнее уходит за край листа, но всё остальное на месте
    const edits = await withPdfium(file, async (d) => (await replacer(d, 0, d.find(0, 'Кравцов'), true))(() => long));
    expect(edits.left).toBe(0);
    const out = await applyTextEdits(file, edits.edits);
    const list = (await text(out)).map((w) => w.text);
    expect(list.filter((w) => w === 'ограниченной')).toHaveLength(9);
    const [was, now, same] = await Promise.all([file.bytes, out, left.bytes].map((x) => shoot(x)));
    expect(apart(was, same, { x: 0, y: 0, w: W, h: H })).toBe(0);
    const [first, last] = n ? [{ x: 0, y: 68, w: W, h: 13 }, { x: 0, y: 97, w: W, h: 13 }] : [{ x: 0, y: 60, w: W, h: 25 }, { x: 0, y: 122, w: W, h: 20 }];
    for (const box of [first, last]) expect(apart(was, now, box)).toBeLessThan(0.5);
  });
});

describe('букв скана нет в наших шрифтах', () => {
  // Своего китайского шрифта в проекте нет. На снимке вместо иероглифов стоят такие же широкие буквы, а в слое — сами иероглифы.
  const signs: Record<string, string> = { ЖЩШЮ2024ЩЖ: '本合同自2024年起', Ж12Щ08Ю: '第12条08款', ЩЖШЮЩЖ: '本合同自年起' };
  const lines = (year: string, no = '12'): Line[] => [
    ['ЩЖШЮЩЖ', 40, 60, 12], [`ЖЩШЮ${year}ЩЖ ЩЖШЮЩЖ`, 40, 80, 12], [`Ж${no}Щ08Ю`, 40, 100, 12],
  ];
  const o = { rename: signs, plain: true };
  const change = async (find: string, replace: string) => (await findReplace(await snap(lines('2024'), o), { find, replace, matchCase: true, wholeWord: false }))[0];
  const whole = { x: 0, y: 0, w: W, h: H };

  it.each([['2024', '2025', lines('2025')], ['2024', '1998', lines('1998')], ['12', '7', lines('2024', '7')], ['12', '1384', lines('2024', '1384')]])('число посреди строки меняется, а иероглифы вокруг целы: %s → %s', async (was, now, want) => {
    const out = await change(was, now);
    const [before, after, truth] = await Promise.all([(await snap(lines('2024'), o)).bytes, out.bytes, (await snap(want, o)).bytes].map((x) => shoot(x)));
    // Набраны заново все цифры числа, а поменялась порой одна
    expect(apart(after, truth, whole) / apart(before, truth, whole)).toBeLessThan(0.25);
    const all = (await text(out.bytes)).map((w) => w.text).join(' ');
    expect(all).toContain(was === '12' ? `第${now}条08款` : `本合同自${now}年起`);
    expect(all.match(/年起/g)).toHaveLength(3);
  });

  it('чего набрать нечем, того не стирает и говорит об этом', async () => {
    expect(await change('2024', '二〇二五').then(() => '', (e: Error) => e.message)).toContain('二〇五');
    const file = await snap(lines('2024'), o);
    await withPdfium(file, async (d) => {
      const word = pageWords(d.glyphs(0)).find((w) => w.text.includes('2024'))!;
      const ask = (now: string) => rewrite(d, 0, [{ words: [word], was: word.text, now, box: word }]);
      expect((await ask('本合同自2024年末起')).loose).toEqual([0]);
      const { patches, loose } = await ask('本合同自2031年起');
      expect(loose).toEqual([]);
      expect(patches.flatMap((p) => p.as?.text ?? [])).toEqual(['2031']);
    });
  });
});

describe('лист распознали дважды разными программами', () => {
  const lines: Line[] = [
    ['Договор подписали директор Иванов', 40, 80],
    ['и Кравцов Михаил Петрович, мастер', 40, 93],
    ['участка, в двух экземплярах.', 40, 106],
  ];
  /** Вторая программа записала те же слова ещё раз, чуть в стороне */
  const twice = async (dx: number, dy: number) => {
    const file = await snap(lines);
    const words = await withPdfium(file, (d) => wordsFromGlyphs(d.glyphs(0)));
    const doc = await loadPdf(file);
    await addWordsLayer(doc, doc.getPage(0), words.map((w) => ({ ...w, x: w.x + dx, y: w.y + dy, by: w.by! + dy })));
    return { name: file.name, bytes: await savePdf(doc) };
  };

  it.each([[0, 0], [0.2, 0.2], [1, 1], [0, 2.5], [3, 0]])('второй слой сдвинут на %s и %s: слово меняется один раз и на снимке, и в тексте', async (dx, dy) => {
    const [out] = await findReplace(await twice(dx, dy), { find: 'Кравцов', replace: 'Орловский', matchCase: true, wholeWord: true });
    expect(out.note).toMatch(/1/);
    const plain = await withPdfium({ name: 'x', bytes: out.bytes }, (d) => d.text(0));
    expect(plain).not.toContain('Кравцов');
    expect(plain.match(/Орловский/g)).toHaveLength(1);
    const [now, want] = await Promise.all([out.bytes, await swap(await snap(lines), 'Кравцов', 'Орловский')].map((x) => shoot(x)));
    expect(apart(now, want, { x: 0, y: 0, w: W, h: H })).toBeLessThan(0.05);
  });

  it('и в сохранённом тексте каждое слово стоит один раз', async () => {
    const [out] = await toText(await twice(0.2, 0.2), { layout: 'lines', dropRunning: false, pageMarks: false }, ctx);
    expect(new TextDecoder().decode(out.bytes).match(/Кравцов|мастер|Договор/g)).toHaveLength(3);
  });
});
