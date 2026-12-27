import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { summary, makeStep, presets, scenarioFromFile } from '@/app/scenarios';
import { redactLabels } from '@/app/labels';
import { silentCtx as ctx } from '@/core/env';
import * as deco from '@/core/ops/decorate';
import { pageNumbers } from '@/core/ops/decorate';
import { mailMerge } from '@/core/ops/forms';
import { paper } from '@/core/ops/convert-in';
import { smartName } from '@/core/ops/text';
import { parsePages, humanSize, pagesWord } from '@/core/pages';
import { tongue } from '@/core/tongue';
import { dayStamp, guessLang, inline, lang, langTitle, num, plural, quoted, setLang, t, tapped, texts } from '@/i18n';
import { toolById, TOOLS } from '@/tools/registry';
import { dictionary, verify } from '../../scripts/i18n.mjs';
import { installNodeEnv } from './node-env';
import { inspect, makePdf } from './fixtures';

beforeAll(installNodeEnv);
afterEach(() => setLang('ru'));

const CYRILLIC = /[а-яё]/i;

describe('два языка', () => {
  it('там, где нажимают пальцем, по-английски пишем tap', () => {
    expect(tapped({ a: 'Click the page. Double-click to finish or click it again. Clickable links.' })).toEqual({ a: 'Tap the page. Double-tap to finish or tap it again. Clickable links.' });
  });

  it('у каждой строки программы есть перевод, лишних и сломанных нет', () => {
    const r = verify(dictionary());
    expect({ todo: r.todo, loose: r.loose, extra: r.extra, wrong: r.wrong }).toEqual({ todo: [], loose: [], extra: [], wrong: [] });
    expect(r.keys.size).toBeGreaterThan(2000);
  });

  it('переводит строки, подстановки и уточнения', async () => {
    expect(t`Выбрано ${2} из ${5}`).toBe('Выбрано 2 из 5');
    expect(t('Вид||линии')).toBe('Вид');
    await setLang('en');
    expect(t('Вид||линии')).toBe('Type');
    expect(t('Вид')).toBe('Appearance');
  });

  it('таблицы меняются на месте и возвращаются обратно', async () => {
    const table = texts([['a', 'Скачать'], ['b', 'Word']] as const);
    await setLang('en');
    expect(table[0][1]).toBe('Download');
    expect(table[1][1]).toBe('Word');
    expect(toolById('merge')!.title).toBe('Merge');
    await setLang('ru');
    expect(table[0][1]).toBe('Скачать');
    expect(toolById('merge')!.title).toBe('Объединить');
  });

  it('в английском реестре не остаётся русских букв, включая значения по умолчанию', async () => {
    await setLang('en');
    // Слова для поиска общие: инструмент находится по запросу на любом языке
    const list = TOOLS.map(({ words: _, ...x }) => x);
    const found: string[] = [];
    const seen = new Set<unknown>();
    const walk = (x: unknown, path: string): void => {
      if (typeof x === 'string') { if (CYRILLIC.test(x) || x.includes('||')) found.push(`${path}: ${x}`); return; }
      if (!x || typeof x !== 'object' || seen.has(x)) return;
      seen.add(x);
      for (const [k, v] of Object.entries(x)) walk(v, `${path}.${k}`);
    };
    list.forEach((x) => walk(x, x.id));
    expect(found).toEqual([]);
    expect(presets().filter((p) => CYRILLIC.test(p.name + JSON.stringify(p.steps)))).toEqual([]);
  });

  it('числа, даты, кавычки и формы слов следуют языку', async () => {
    const day = new Date(2026, 11, 5);
    expect([num(1.5), quoted('a'), dayStamp(day), plural(2, 'файл', 'файла', 'файлов'), pagesWord(5), humanSize(1_500_000)]).toEqual(['1,5', '«a»', '05.12.2026', 'файла', '5 страниц', '1,4 МБ']);
    await setLang('en');
    expect([num(1.5), quoted('a'), dayStamp(day), plural(2, 'файл', 'файла', 'файлов'), plural(1, 'файл', 'файла', 'файлов'), pagesWord(1), pagesWord(21), humanSize(1_500_000)]).toEqual(['1.5', '“a”', '2026-12-05', 'files', 'file', '1 page', '21 pages', '1.4 MB']);
    expect(langTitle('de')).toBe('German');
  });

  it('имя со своими кавычками вторых не получает, а кавычки внутри имени становятся другими', async () => {
    const say = (...names: string[]) => names.map((name) => [t`«${name}» в библиотеке`, quoted(name)]);
    expect(say('«Ромашка»', '"Ромашка"', 'ООО «Ромашка»', 'ООО „Ромашка“', '«Мастерская „Лист“»', 'ООО «Мастерская „Лист“»', '«Лист» и «Клён»', 'Acme “Paper” Ltd', 'Акт.pdf')).toEqual([
      ['«Ромашка» в библиотеке', '«Ромашка»'],
      ['«Ромашка» в библиотеке', '«Ромашка»'],
      ['«ООО „Ромашка“» в библиотеке', '«ООО „Ромашка“»'],
      ['«ООО „Ромашка“» в библиотеке', '«ООО „Ромашка“»'],
      ['«Мастерская „Лист“» в библиотеке', '«Мастерская „Лист“»'],
      ['«ООО „Мастерская «Лист»“» в библиотеке', '«ООО „Мастерская «Лист»“»'],
      ['«„Лист“ и „Клён“» в библиотеке', '«„Лист“ и „Клён“»'],
      ['«Acme “Paper” Ltd» в библиотеке', '«Acme “Paper” Ltd»'],
      ['«Акт.pdf» в библиотеке', '«Акт.pdf»'],
    ]);
    await setLang('en');
    expect(say('“Acme”', 'Acme “Paper” Ltd', 'ООО «Ромашка»')).toEqual([
      ['“Acme” in the library', '“Acme”'],
      ['“Acme ‘Paper’ Ltd” in the library', '“Acme ‘Paper’ Ltd”'],
      ['“ООО «Ромашка»” in the library', '“ООО «Ромашка»”'],
    ]);
  });

  it('название настройки в середине фразы пишется с маленькой буквы, сокращения не трогает', () => {
    expect(['Текст', 'PDF целиком', 'Image quality', 'ID number'].map(inline)).toEqual(['текст', 'PDF целиком', 'image quality', 'ID number']);
  });

  it('язык подсказывает браузер', () => {
    expect(guessLang(['en-US', 'ru'])).toBe('ru');
    expect(guessLang(['de-DE', 'en'])).toBe('en');
    expect(guessLang([])).toBe('en');
    expect(lang()).toBe('ru');
  });

  it('пересказ шага на английском', async () => {
    await setLang('en');
    expect(summary(makeStep('ocr'))).toMatch(/^English/);
    expect(summary(makeStep('watermark', { text: 'DRAFT' }))).toBe('Text, “DRAFT”');
  });

  it('сценарий, сохранённый прежней версией, открывается', () => {
    const old = new TextEncoder().encode(JSON.stringify({ ottisk: 'сценарий', name: 'Старый', steps: [{ tool: 'compress', opts: {} }] }));
    expect(scenarioFromFile(old)?.name).toBe('Старый');
  });
});

describe('английские документы', () => {
  it('страницы понимает словами на обоих языках', () => {
    expect(parsePages('odd', 5)).toEqual(parsePages('нечётные', 5));
    expect(parsePages('even', 5)).toEqual([1, 3]);
    expect(parsePages('last', 5)).toEqual([4]);
  });

  it('имя файла и номера собирает по английским словам', async () => {
    await setLang('en');
    const f = await makePdf({ pages: 2, name: 'Report.pdf', text: () => ['Invoice No. 48', 'from Linden Paper Workshop'] });
    expect(await smartName(f, { template: '{file} {number:3}, {pages} p., {text:Invoice No\\. (\\d+)}', index: 6 })).toBe('Report 007, 2 p., 48');
    const [r] = await pageNumbers(f, { ...toolById('page-numbers')!.defaults, template: 'Page {n} of {total}' } as unknown as Parameters<typeof pageNumbers>[1]);
    const seen = await inspect(r.bytes);
    expect(seen.text[1]).toContain('Page 2 of 2');
  });

  it('письма по списку принимают {file} и {number}, но столбец с таким именем важнее', async () => {
    const f = await makePdf({ pages: 1, name: 'Card.pdf', text: () => ['Dear {{Name}}'] });
    const table = (s: string) => ({ name: 'list.csv', bytes: new TextEncoder().encode(s) });
    const names = async (csv: string) => (await mailMerge(f, { table: table(csv), output: 'files', fileName: '{file} {number} {Name}', flatten: true } as Parameters<typeof mailMerge>[1], ctx)).map((x) => x.name);
    expect(await names('Name;City\nAnna;Leeds\nPeter;York\n')).toEqual(['Card 1 Anna.pdf', 'Card 2 Peter.pdf']);
    expect(await names('Name;number\nAnna;17\n')).toEqual(['Card 17 Anna.pdf']);
  });

  it.each([
    ['phone', 'Call (415) 555-2671 or 415-555-2672, +44 20 7946 0958', ['(415) 555-2671', '415-555-2672', '+44 20 7946 0958']],
    ['ssn', 'SSN 536-22-1234, order 000-12-3456', ['536-22-1234']],
    ['iban', 'IBAN GB29 NWBK 6016 1331 9268 19 or DE89370400440532013000', ['GB29 NWBK 6016 1331 9268 19', 'DE89370400440532013000']],
    ['date', 'Signed 2026-12-24, December 5, 2026 and 5th Jan 2027', ['2026-12-24', 'December 5, 2026', '5th Jan 2027']],
    ['sum', 'Total $1,234.56 or €99, 12 USD', ['$1,234.56', '€99', '12 USD']],
  ])('находит личные данные: %s', (key, text, want) => {
    expect(text.match(deco.REDACT_PATTERNS[key])).toEqual(want);
  });

  it('у каждого шаблона личных данных есть подпись', async () => {
    expect(redactLabels().map(([k]) => k).sort()).toEqual(Object.keys(deco.REDACT_PATTERNS).sort());
    await setLang('en');
    expect(redactLabels()[0][0]).not.toBe('snils');
  });

  it('календарь может начинаться с воскресенья', async () => {
    await setLang('en');
    const o = { ...toolById('paper')!.defaults, kind: 'calendar', month: '2026-11' };
    const text = async (week: string) => (await inspect((await paper({ ...o, week } as unknown as Parameters<typeof paper>[0]))[0].bytes)).text[0].replace(/\s+/g, ' ');
    const [sun, mon] = [await text('sun'), await text('mon')];
    expect(sun).toContain('November');
    expect(sun.search(/Sun/)).toBeLessThan(sun.search(/Mon/));
    expect(mon.search(/Mon/)).toBeLessThan(mon.search(/Sun/));
  });
});

describe('язык документа', () => {
  it.each([
    ['ru', 'Поставщик обязуется передать товар в течение десяти дней.'],
    ['uk', 'Постачальник зобовʼязується передати товар її власнику протягом десяти днів.'],
    ['en', 'The Supplier will deliver the goods within ten working days of the deposit.'],
    ['de', 'Der Lieferant ist verpflichtet, die Ware innerhalb von zehn Tagen zu liefern.'],
    ['fr', 'Le fournisseur doit livrer les marchandises dans les dix jours qui suivent.'],
    ['es', 'El proveedor entregará los productos en un plazo de diez días para el comprador.'],
    ['ja', '供給者は、商品を十日以内に引き渡すものとします。'],
    ['zh', '供应商应在十个工作日内交付货物。'],
    ['ar', 'يلتزم المورد بتسليم البضائع خلال عشرة أيام'],
    ['', '12 345,67'],
  ])('%s', (code, text) => {
    expect(tongue(text)).toBe(code);
  });
});
