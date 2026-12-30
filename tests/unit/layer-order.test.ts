import { PDFName, type PDFArray, type PDFFont } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { fixPage } from '@/core/content';
import { FontBook, loadPdf, savePdf } from '@/core/doc';
import { silentCtx, type PdfFile } from '@/core/env';
import { lengthOf, type Word } from '@/core/layout';
import { bake } from '@/core/ops/bake';
import { findReplace } from '@/core/ops/decorate';
import { mailMerge } from '@/core/ops/forms';
import { addWordsLayer } from '@/core/ops/text';
import { withPdfium, type Patch } from '@/core/pdfium';
import { toCsv } from '@/core/table';
import { installNodeEnv } from './node-env';
import { apart, H, shoot, snap, swap, words, type Line } from './snapped';

beforeAll(installNodeEnv);

/** Абзац, растянутый по ширине: от длинного имени в нём сдвигаются все строки до последней */
const LINES: Line[] = [
  ['Договор поставки', 150, 60, 15, 'Serif-Bold'],
  ['Общество в лице директора Ли Анны Сергеевны,', 50, 100, 11, 'Serif-Regular', { full: 345 }],
  ['действующей на основании Устава, и Кравцов Михаил', 50, 114, 11, 'Serif-Regular', { full: 345 }],
  ['заключили настоящий договор о поставке товаров для', 50, 128, 11, 'Serif-Regular', { full: 345 }],
  ['нужд предприятия в срок до первого декабря этого', 50, 142, 11, 'Serif-Regular', { full: 345 }],
  ['года включительно.', 50, 156],
  ['Стороны обязуются соблюдать условия настоящего', 50, 190],
  ['договора и не разглашать их третьим лицам.', 50, 204],
];
const TEXT = LINES.map((l) => l[0]).join(' ');

/** Слова листа в том порядке, в котором их читают поиск и копирование */
const read = (bytes: Uint8Array) => withPdfium({ name: 'x', bytes }, (d) => d.text(0).split(/\s+/).filter(Boolean).join(' '));

/** Команды первого листа, как они записаны в файле */
const commands = async (bytes: Uint8Array): Promise<string> => {
  let all = '';
  fixPage((await loadPdf({ name: 'x', bytes })).getPage(0), (s) => {
    all = Buffer.from(s).toString('latin1');
    return null;
  });
  return all;
};

/** Поменять слово только в слое, будто снимок и так показывает новое */
const renamed = async (bytes: Uint8Array, was: string, text: string): Promise<Uint8Array> => {
  const w = (await words(bytes)).find((v) => v.text === was)!;
  const { x, y, h, by, bx, size, angle } = w;
  const patch: Patch = { x, y, w: 0, h: 0, word: { x: x + 0.4, y: y + h / 4, w: w.w - 0.8, h: h / 2 }, layer: { text, x, y, w: w.w, h, by, bx, size, angle } };
  return bake({ name: 'x', bytes }, { objects: [], erase: { 0: { scan: [patch] } }, assets: {} }, silentCtx);
};

/** Слова, которых правка не касалась, стоят там же и того же размера */
const steady = (was: Word[], now: Word[], but: string[]) => {
  const [a, b] = [was, now].map((list) => list.filter((w) => !but.includes(w.text)));
  expect(b.map((w) => w.text)).toEqual(a.map((w) => w.text));
  const place = ({ x, bx = x, by, size, angle, ...w }: Word) => [bx, by, lengthOf({ ...w, size, angle }), size, angle];
  a.forEach((w, i) => place(w).forEach((v, k) => expect(Math.abs(v - place(b[i])[k]), `${w.text}: ${k}`).toBeLessThan(0.1)));
};

describe('слова скана после правки читаются в прежнем порядке', () => {
  it.each([
    ['Ли', 'Константинопольской'],
    ['Кравцов', 'Орловский'],
    ['Ли', 'Вероники Ли'],
    ['Ли', 'Ли Вероники'],
    ['включительно.', 'включительно. Подписано'],
    ['Кравцов', ''],
  ])('«%s» → «%s»', async (was, now) => {
    const out = await swap(await snap(LINES), was, now);
    expect(await read(out)).toBe(TEXT.replace(was, now).replace(/ +/g, ' '));
  });

  it('фразы находятся и там, где слова переехали, и на стыке строк', async () => {
    const out = await swap(await snap(LINES), 'Ли', 'Константинопольской');
    await withPdfium({ name: 'x', bytes: out }, (d) => {
      for (const s of ['Общество в лице директора Константинопольской', 'и Кравцов Михаил', 'Михаил заключили', 'товаров для нужд', 'этого года']) expect(d.find(0, s), s).toHaveLength(1);
    });
  });

  it('на косом листе новое слово тоже встаёт перед прежним, а не после него', async () => {
    const texts = ['Генеральному директору', 'общества «Северный Ветер»', 'от механика Ли'];
    const file = await snap(texts.map((text, i): Line => [text, 360, 100 + i * 14, 11, 'Serif-Regular', { right: true }]), { tilt: 5, slant: true });
    expect(await read(await swap(file, 'Ли', 'Вероники Ли'))).toBe(texts.join(' ').replace('Ли', 'Вероники Ли'));
  });

  it('десять правок подряд не сдвигают ни одного слова и не меняют порядок', async () => {
    const file = await snap(LINES);
    let bytes = file.bytes;
    for (let i = 0; i < 5; i++) for (const [was, now] of [['Кравцов', 'Орловский'], ['Орловский', 'Кравцов']]) bytes = await renamed(bytes, was, now);
    expect(await read(bytes)).toBe(TEXT);
    steady(await words(file.bytes), await words(bytes), []);
  });

  it('лист распознали дважды: прежнее слово уходит из обоих слоёв, а новое появляется один раз', async () => {
    const file = await snap(LINES);
    const doc = await loadPdf(file);
    await addWordsLayer(doc, doc.getPage(0), (await words(file.bytes)).map((w) => ({ ...w, x: w.x + 0.4 })));
    expect(await read(await renamed(await savePdf(doc), 'Кравцов', 'Орловский'))).toBe(`${TEXT.replace('Кравцов', 'Орловский')} ${TEXT.replace('Кравцов ', '')}`);
  });

  it('невидимые слова стёрли вместе с надписью поверх них, а новое слово в слой всё равно попало', async () => {
    const file = await snap([['Снимок', 50, 60]]);
    const [{ x, y, w, h, by, size }] = await words(file.bytes);
    const word = { x, y, w, h };
    const out = await bake(file, { objects: [], erase: { 0: { text: [word], scan: [{ x, y, w: 0, h: 0, word, layer: { text: 'Отпечаток', ...word, by, size } }] } }, assets: {} }, silentCtx);
    expect(await read(out)).toBe('Отпечаток');
  });

  it('в письмах по таблице имя тоже стоит на своём месте, а лист без меток прежний до последней команды', async () => {
    const doc = await loadPdf(await snap([['Приказ о назначении', 100, 60]]));
    const blank = await loadPdf(await snap(LINES.map(([text, ...rest]): Line => [text.replace('Кравцов', '{{ФИО}}'), ...rest])));
    doc.addPage((await doc.copyPages(blank, [0]))[0]);
    const file = { name: 'бланк.pdf', bytes: await savePdf(doc) };
    const table = { name: 'люди.csv', bytes: new TextEncoder().encode(toCsv([['ФИО'], ['Константинопольский']])) };
    const [{ bytes }] = await mailMerge(file, { table, fileName: '', output: 'files', flatten: false }, silentCtx);
    expect(await withPdfium({ name: 'x', bytes }, (d) => d.text(1).split(/\s+/).filter(Boolean).join(' '))).toBe(TEXT.replace('Кравцов', 'Константинопольский'));
    expect(await commands(bytes)).toBe(await commands(file.bytes));
  });
});

/** Как другие программы записывают строку невидимого слоя */
const WAYS: Record<string, (text: string, font: PDFFont) => string> = {
  'строка — одна надпись': (text, font) => `${font.encodeText(text)} Tj`,
  'слова раздвинуты числами': (text, font) => `[${text.split(' ').map((w) => font.encodeText(w)).join(' -250 ')}] TJ`,
  'пробел — отдельная надпись': (text, font) => text.split(/( )/).map((w) => `${font.encodeText(w)} Tj`).join('\n'),
  'слово разрезано между двумя надписями': (text, font) => text.split(/(?<=Серге|Крав)/).map((w) => `${font.encodeText(w)} Tj`).join('\n'),
  'строка записана дважды': (text, font) => `${font.encodeText(text)} Tj 0 0 Td ${font.encodeText(text)} Tj`,
  'у строки свой текст для чтения вслух': (text, font) => `/Span <</ActualText <feff${Buffer.from(text, 'utf16le').swap16().toString('hex')}>>> BDC ${font.encodeText(text)} Tj EMC`,
};

/** Тот же снимок, но слой на нём от другой программы: своим шрифтом, буква в букву с напечатанным. part — помеченная часть, в которой он лежит весь. */
async function foreign(lines: Line[], way: string, part = ''): Promise<PdfFile> {
  const doc = await loadPdf(await snap(lines, { rename: new Proxy({}, { get: () => '' }) }));
  const { Font, Contents } = doc.getPage(0).node.normalizedEntries();
  const font = await new FontBook(doc).file(`Liberation${lines[0][4] ?? 'Serif-Regular'}.ttf`);
  Font.set(PDFName.of('Own'), font.ref);
  (Contents as PDFArray).push(doc.context.register(doc.context.flateStream([part && `${part} BDC`, 'q BT 3 Tr', ...lines.map(([text, x, y, size = 11, , { angle = 0 } = {}]) => {
    const [cos, sin] = [Math.cos, Math.sin].map((f) => f((angle * Math.PI) / 180).toFixed(6));
    return `/Own ${size} Tf ${cos} ${sin} -${sin} ${cos} ${x} ${H - y} Tm ${WAYS[way](text, font)}`;
  }), 'ET Q', part && 'EMC'].join('\n'))));
  return { name: 'x', bytes: await savePdf(doc) };
}

describe('слой другой программы', () => {
  const lines: Line[] = [
    ['Общество в лице директора Петровой Анны Сергеевны,', 50, 100],
    ['действующей на основании Устава, и Кравцов Михаил', 50, 114],
    ['заключили настоящий договор о следующем.', 50, 128],
    ['Приложение к договору', 400, 260, 11, 'Serif-Regular', { angle: 90 }],
  ];
  const all = lines.map((l) => l[0]).join(' ');

  it.each(Object.keys(WAYS))('%s: меняется только новое слово, остальные на местах', async (way) => {
    const file = await foreign(lines, way);
    expect(await read(file.bytes)).toBe(all);
    const out = await swap(file, 'Кравцов', 'Орловский');
    expect(await read(out)).toBe(all.replace('Кравцов', 'Орловский'));
    steady(await words(file.bytes), await words(out), ['Кравцов', 'Орловский', 'Михаил']);
  });

  it('слово переезжает на другую строку вместе со своим пробелом, и скопированный текст не рвётся', async () => {
    const out = await swap(await foreign(lines, 'пробел — отдельная надпись'), 'Анны', 'Константинопольской-Задунайской');
    const copied = await withPdfium({ name: 'x', bytes: out }, (d) => d.text(0).trim().split('\n'));
    expect(copied.filter((row) => !row.trim())).toEqual([]);
  });

  it('строки лежат в одной помеченной части: новые слова остаются в ней, на своём месте', async () => {
    const out = await swap(await foreign(lines, 'строка — одна надпись', '/P <</MCID 0>>'), 'Кравцов', 'Орловский');
    expect(await read(out)).toBe(all.replace('Кравцов', 'Орловский'));
    expect((await commands(out)).replace(/\/P <<\/MCID 0>> BDC.*EMC/s, '')).not.toMatch(/Tj|BDC/);
  });

  it('строки, стоящие боком: меняется слово только в одной из них, остальные на местах', async () => {
    const texts = ['подписанному сторонами', 'Приложение к договору', 'действительно бессрочно'];
    const file = await foreign(texts.map((text, i): Line => [text, 386 + i * 14, 260, 11, 'Serif-Regular', { angle: 90 }]), 'строка — одна надпись');
    const out = await renamed(file.bytes, 'к', 'по');
    expect(await read(out)).toBe(texts.join(' ').replace(' к ', ' по '));
    steady(await words(file.bytes), await words(out), ['к', 'по']);
  });

  it('вписанное поверх листа меняется, а слова снимка в той же строке остаются в слое на своих местах', async () => {
    const doc = await loadPdf(await snap([['Договор поставки', 150, 60, 15], ['в лице', 50, 114], ['действующего на основании Устава', 199, 114]]));
    doc.getPage(0).drawText('Верещагина Петра', { x: 88, y: H - 114, size: 12, font: await new FontBook(doc).file('LiberationSans-Regular.ttf') });
    const file = { name: 'x', bytes: await savePdf(doc) };
    const before = await words(file.bytes);
    for (const [find, replace] of [['Петра', 'Ивана'], ['Верещагина', 'Кима']]) {
      const [{ bytes }] = await findReplace(file, { find, replace, matchCase: true, wholeWord: true });
      const now = await words(bytes);
      const scan = (list: Word[]) => list.filter((w) => w.hidden);
      expect(scan(now).map((w) => w.text)).toEqual(scan(before).map((w) => w.text));
      steady(scan(before), scan(now), []);
      const own = now.filter((w) => !w.hidden);
      expect(own.map((w) => w.text)).toEqual(['Верещагина', 'Петра'].map((w) => (w === find ? replace : w)));
    }
  });

  describe('бланк на скане, в который имя вписывает рассылка', () => {
    const NEXT = ['приглашаем', 'вас', 'на', 'собрание'];
    /** gap — на сколько слова снимка после имени стоят правее, blank — прочерк, который распознавание приняло за слово */
    const letter = async (text: string, { gap = 0, blank = '' } = {}): Promise<PdfFile> => {
      const row: Line[] = blank ? [[`Уважаемый ${blank} приглашаем вас на собрание`, 50, 100]] : [['Уважаемый', 50, 100], ['приглашаем вас на собрание', 160 + gap, 100]];
      const doc = await loadPdf(await snap([...row, ['которое состоится в пятницу в большом зале.', 50, 114]]));
      const at = (await words(await savePdf(doc))).find((w) => w.text === 'Уважаемый')!;
      doc.getPage(0).drawText(text, { x: at.x + at.w + 5, y: H - 100, size: 11, font: await new FontBook(doc).file('LiberationSerif-Regular.ttf') });
      return { name: 'Письмо.pdf', bytes: await savePdf(doc) };
    };
    const merged = async (file: PdfFile, name: string) => {
      const [{ bytes }] = await mailMerge(file, { table: { name: 'Имена.csv', bytes: new TextEncoder().encode(`Имя\n${name}\n`) }, fileName: '', output: 'files', flatten: false }, silentCtx);
      const now = await words(bytes);
      return { bytes, typed: now.filter((w) => !w.hidden), scan: now.filter((w) => w.hidden) };
    };

    it.each([['место пустое', ''], ['на месте прочерк, и он есть в слое', '________']])('короткое имя встаёт вместо метки, слова снимка не трогает: %s', async (_, blank) => {
      const file = await letter('{{Имя}}', { blank });
      const { typed, scan } = await merged(file, 'Иван');
      expect(typed.map((w) => w.text)).toEqual(['Иван']);
      // Прочерк, на котором стояла метка, уходит вместе с ней
      steady((await words(file.bytes)).filter((w) => w.hidden && w.text !== blank), scan, []);
    });

    it('слова соседней колонки стоят на месте, а длинное имя ужимается до них', async () => {
      const file = await letter('{{Имя}}', { gap: 30 });
      const { typed, scan } = await merged(file, 'Александр Сергеевич');
      steady((await words(file.bytes)).filter((w) => w.hidden), scan, []);
      expect(typed[1].x + typed[1].w).toBeLessThan(scan.find((w) => w.text === NEXT[0])!.x);
    });

    it('длинное имя отодвигает слова снимка вместе с их рисунком', async () => {
      const file = await letter('{{Имя}}');
      const { bytes, typed, scan } = await merged(file, 'Александр Сергеевич');
      const before = (await words(file.bytes)).filter((w) => w.hidden);
      expect(typed.map((w) => w.text)).toEqual(['Александр', 'Сергеевич']);
      expect(scan.map((w) => w.text)).toEqual(before.map((w) => w.text));
      steady(before, scan, NEXT);
      const gaps = NEXT.map((t) => scan.find((w) => w.text === t)!.x - before.find((w) => w.text === t)!.x);
      for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0], 1);
      expect(gaps[0]).toBeGreaterThan(20);
      const first = scan.find((w) => w.text === NEXT[0])!;
      expect(first.x - typed[1].x - typed[1].w).toBeGreaterThan(first.size * 0.15);
      // Лист, на котором эти слова сразу стояли там, куда отъехали
      const truth = await letter('Александр Сергеевич', { gap: gaps[0] });
      const line = { x: 100, y: 88, w: 300, h: 16 };
      const [was, now, right] = await Promise.all([file.bytes, bytes, truth.bytes].map((b) => shoot(b)));
      expect(apart(now, right, line) / apart(was, right, line)).toBeLessThan(0.35);
    });
  });

  it('слово, разрезанное между двумя надписями, остаётся целым, когда меняют его соседа', async () => {
    const file = await foreign(lines, 'слово разрезано между двумя надписями');
    const out = await renamed(file.bytes, 'Анны', 'Инны');
    expect(await read(out)).toBe(all.replace('Анны', 'Инны'));
    steady(await words(file.bytes), await words(out), ['Анны', 'Инны']);
  });

  it('строка справа налево читается так же, хотя в ней поменяли число', async () => {
    const line = 'הסכם מספר 2025 בין הצדדים';
    // В файле такая строка лежит как на листе: первое слово в ней крайнее справа
    const file = await foreign([[line.split(' ').reverse().join(' '), 100, 100, 14, 'Sans-Regular']], 'слова раздвинуты числами');
    expect(await read(file.bytes)).toBe(line);
    expect(await read(await renamed(file.bytes, '2025', '2031'))).toBe(line.replace('2025', '2031'));
  });

  it('и в слое, который записали мы сами: скобки, дробь и новое слово стоят как в обычном тексте', async () => {
    const line = 'הסכם (מספר) 12.5 בין הצדדים';
    const doc = await loadPdf(await snap([['Приложение', 40, 60]], { rename: { Приложение: '' } }));
    let at = 360;
    const own = line.split(' ').map((text) => ({ text, x: (at -= text.length * 6 + 4), y: 92, w: text.length * 6, h: 11, by: 100, size: 11 }));
    await addWordsLayer(doc, doc.getPage(0), own);
    const bytes = await savePdf(doc);
    expect(await read(bytes)).toBe(line);
    for (const [was, text] of [['12.5', '30.75'], ['(מספר)', '(תאריך)'], ['בין', 'עבור']]) {
      const w = own.find((o) => o.text === was)!;
      const patch: Patch = { ...w, w: 0, h: 0, word: { x: w.x + 1, y: w.y + 3, w: w.w - 2, h: 5 }, layer: { ...w, text } };
      expect(await read(await bake({ name: 'x', bytes }, { objects: [], erase: { 0: { scan: [patch] } }, assets: {} }, silentCtx))).toBe(line.replace(was, text));
    }
  });
});
