import { beforeAll, describe, expect, it } from 'vitest';
import { degrees, rgb, type PDFPage } from '@cantoo/pdf-lib';
import { silentCtx as ctx } from '@/core/env';
import { dateStyle } from '@/core/lexicon';
import { rasterize } from '@/core/ops/decorate';
import { fillForm, findFields, listFields, makeFillable } from '@/core/ops/forms';
import { findSpots } from '@/core/ops/request';
import { installNodeEnv } from './node-env';
import { inspect, makePdf } from './fixtures';

beforeAll(installNodeEnv);

const all = { lines: true, cells: true, checks: true };

/** Лист с координатами сверху вниз: так бланк читается в тесте так же, как на бумаге */
const sheet = (draw: (p: { say: (x: number, y: number, s: string, size?: number, bold?: boolean) => void; line: (x: number, y: number, w: number, color?: number) => void; box: (x: number, y: number, w: number, h: number) => void; fill: (x: number, y: number, w: number, h: number) => void; ring: (x: number, y: number, r: number) => void; page: PDFPage }) => void) =>
  makePdf({ pages: 1, blank: [0], draw: async (doc, book) => {
    const page = doc.getPage(0);
    const H = page.getHeight();
    const [font, thick] = [await book.file('LiberationSerif-Regular.ttf'), await book.file('LiberationSerif-Bold.ttf')];
    const ink = rgb(0.1, 0.1, 0.1);
    draw({
      page,
      say: (x, y, s, size = 12, bold = false) => page.drawText(s, { x, y: H - y, size, font: bold ? thick : font }),
      line: (x, y, w, c = 0) => page.drawLine({ start: { x, y: H - y }, end: { x: x + w, y: H - y }, thickness: 0.7, color: rgb(c, c, c) }),
      box: (x, y, w, h) => page.drawRectangle({ x, y: H - y - h, width: w, height: h, borderWidth: 0.8, borderColor: ink }),
      fill: (x, y, w, h) => page.drawRectangle({ x, y: H - y - h, width: w, height: h, color: rgb(0.91, 0.94, 0.98) }),
      ring: (x, y, r) => page.drawEllipse({ x, y: H - y, xScale: r, yScale: r, borderWidth: 0.8, borderColor: ink }),
    });
  } });
const found = async (file: Awaited<ReturnType<typeof sheet>>, o: Partial<typeof all> & { pages?: string } = {}) =>
  (await findFields(file, { ...all, ...o }, ctx)).fields;
const brief = (list: Awaited<ReturnType<typeof found>>) => list.map((f) => `${f.type}: ${f.name}${f.options ? ` = ${f.options[0]}` : ''}`);

describe('пустые места в бланке', () => {
  it('линии и подчёркивания получают имена от подписи слева, снизу или с прошлой строки', async () => {
    const f = await sheet(({ say, line }) => {
      say(60, 100, 'Телефон: ____________________, адрес:');
      say(60, 124, '______________________________');
      say(60, 160, 'Заявитель');
      line(120, 162, 200);
      say(190, 171, '(фамилия, имя)', 8);
      say(60, 200, 'на ________ календарных дней.');
      say(60, 240, 'Причина:');
      [262, 284, 306].forEach((y) => line(60, y, 460));
      line(60, 360, 160);
      say(118, 369, '(подпись)', 8);
      say(260, 358, 'Дата');
      line(290, 360, 90);
    });
    const list = await found(f);
    expect(brief(list)).toEqual(['text: Телефон', 'text: Адрес', 'text: Фамилия, имя', 'text: Календарных дней', 'text: Причина', 'text: Причина 2', 'text: Причина 3', 'signature: Подпись', 'date: Дата']);
    // Поле стоит на линии и не залезает на текст
    const name = list[2];
    expect([name.x, name.x + name.w, name.y + name.h].map(Math.round)).toEqual([120, 320, 162]);
    expect(name.h).toBeGreaterThan(12);
    expect(list.at(-1)!.format).toBe('dd.mm.yyyy');
  });

  it('черту для подписи узнаёт по имени за ней или по пустым скобкам', async () => {
    const f = await sheet(({ say }) => {
      say(60, 100, '______________ / А. С. Петрова');
      say(320, 100, '______________ /Орлов М.Ю./');
      say(60, 150, 'Директор ______________ (________________)');
      say(60, 200, '______________ / ________________ /');
      say(60, 250, 'Давление ______________ / ______________ мм рт. ст.');
      say(60, 300, 'Работы принял ______________ Смирнов П. А.');
      say(60, 350, 'By: ______________________');
    });
    expect(brief(await found(f))).toEqual([
      'signature: Подпись, А С Петрова', 'signature: Подпись, Орлов М Ю', 'signature: Директор', 'text: Расшифровка', 'signature: Подпись', 'text: Расшифровка 2',
      'text: Давление', 'text: Мм рт', 'signature: Подпись, Смирнов П А', 'signature: By',
    ]);
  });

  it('места для запроса подписей: чьи они, понятно по именам и расположению', async () => {
    const who = (r: Awaited<ReturnType<typeof findSpots>>) => r.spots.map((s) => `${r.people.findIndex((p) => p.id === s.who) + 1} ${s.kind}${s.label ? ` ${s.label}` : ''}${s.must ? '' : ' ?'}`);
    const nobody = [{ id: 'one', name: '' }];
    const contract = await sheet(({ say }) => {
      say(60, 100, '______________ / А. С. Петрова');
      say(320, 100, '______________ / М. Ю. Орлов');
      say(60, 130, 'М.П.');
      say(320, 130, 'М. П.');
      say(60, 200, 'Печать ставят поверх подписи.');
    });
    const own = await findSpots(contract, nobody, ctx);
    expect(own.people.map((p) => p.name)).toEqual(['А. С. Петрова', 'М. Ю. Орлов']);
    expect(own.people[0].id).toBe('one');
    expect(who(own)).toEqual(['1 sign', '2 sign', '1 stamp ?', '2 stamp ?']);
    // Имена уже вписали в другом порядке: место остаётся за своим человеком
    const named = await findSpots(contract, [{ id: 'a', name: 'Михаил Орлов' }, { id: 'b', name: 'Анна Петрова' }], ctx);
    expect(named.people.map((p) => p.name)).toEqual(['Михаил Орлов', 'Анна Петрова']);
    expect(who(named).slice(0, 2)).toEqual(['2 sign', '1 sign']);

    const english = await sheet(({ say }) => {
      for (const x of [60, 320]) ['By:', 'Name:', 'Title:', 'Date:'].forEach((s, i) => say(x, 100 + i * 22, `${s} ______________________`));
      ['By:', 'Name:', 'Title:', 'Date:'].forEach((s, i) => say(60, 220 + i * 22, `${s} ______________________`));
    });
    const three = await findSpots(english, nobody, ctx);
    expect(three.people.length).toBe(2);
    expect(who(three)).toEqual(['1 sign', '2 sign', '1 name', '2 name', '1 text Title', '2 text Title', '1 date', '2 date', '1 sign', '1 name', '1 text Title', '1 date']);
    expect((await findSpots(await sheet(({ say }) => say(60, 100, 'Просто текст.')), nobody, ctx)).spots).toEqual([]);
  });

  it('короткая подпись с двоеточием важнее слов справа', async () => {
    const f = await sheet(({ say }) => {
      say(60, 100, 'Дата: ______________ Подпись: ____________________');
      say(60, 140, 'Вес ________ Рост ________ кг');
    });
    expect(brief(await found(f))).toEqual(['date: Дата', 'signature: Подпись', 'text: Вес', 'text: Рост']);
  });

  it('число, месяц и год в дате — три разных поля', async () => {
    const f = await sheet(({ say }) => say(60, 100, 'Договор заключён «____» ______________ 20____ г. в городе Твери'));
    expect(brief(await found(f))).toEqual(['text: Число', 'text: Месяц', 'text: Год']);
  });

  it('клетки таблицы называются по строке и столбцу, заполненную таблицу не трогает', async () => {
    const f = await sheet(({ say, box }) => {
      ['Фамилия', 'Адрес'].forEach((s, i) => {
        box(60, 80 + i * 24, 120, 24);
        box(180, 80 + i * 24, 300, 24);
        say(66, 97 + i * 24, s);
      });
      const rows = [['Товар', 'Цена'], ['Бумага', '120'], ['Клей', '45'], ['Итого', '']];
      rows.forEach((r, i) => r.forEach((s, k) => {
        box(60 + k * 160, 200 + i * 24, 160, 24);
        if (s) say(66 + k * 160, 217 + i * 24, s);
      }));
    });
    expect(brief(await found(f))).toEqual(['text: Фамилия', 'text: Адрес']);
  });

  it('ряд маленьких клеток — одно поле, буквы лягут по клеткам', async () => {
    const f = await sheet(({ say, box }) => {
      say(60, 100, 'ИНН');
      for (let i = 0; i < 12; i++) box(90 + i * 16, 86, 16, 20);
    });
    const [inn, ...rest] = await found(f);
    expect(rest).toHaveLength(0);
    expect([inn.name, inn.comb]).toEqual(['ИНН', 12]);
    const [out] = await makeFillable(f, all, ctx);
    const [info] = await listFields({ name: 'x', bytes: out.bytes });
    expect([info.maxLength, info.comb]).toEqual([12, true]);
    const [done] = await fillForm({ name: 'x', bytes: out.bytes }, { values: { ИНН: '7707083893' }, flatten: true });
    expect((await inspect(done.bytes)).text[0].replace(/\s+/g, '')).toContain('7707083893');
  });

  it('квадратики становятся галочками, кружки одного вопроса — одной группой', async () => {
    const f = await sheet(({ say, box, ring }) => {
      box(60, 90, 10, 10);
      say(76, 99, 'нужен пропуск');
      say(60, 130, '☐ приеду на машине'.replace('☐', '[  ]'));
      say(60, 160, 'Обед:');
      [['с мясом', 100], ['без мяса', 180]].forEach(([s, x]) => {
        ring(x as number, 156, 5);
        say((x as number) + 9, 160, s as string);
      });
    });
    const list = await found(f);
    expect(brief(list)).toEqual(['check: Нужен пропуск', 'check: Приеду на машине', 'radio: Обед = С мясом', 'radio: Обед = Без мяса']);
    const [out] = await makeFillable(f, all, ctx);
    const info = await listFields({ name: 'x', bytes: out.bytes });
    expect(info.find((x) => x.name === 'Обед')?.options).toEqual(['С мясом', 'Без мяса']);
    expect(out.note).toContain('4');
  });

  it('поле без рамки видно по подложке', async () => {
    const f = await sheet(({ say, fill }) => {
      say(60, 100, 'Город');
      fill(60, 106, 220, 22);
      say(60, 160, 'О себе');
      fill(60, 166, 460, 80);
    });
    expect(brief(await found(f))).toEqual(['text: Город', 'multiline: О себе']);
  });

  it('подчёркнутый и зачёркнутый текст, заголовок с чертой, сноска, график и оглавление — не поля', async () => {
    const f = await sheet(({ say, line, page }) => {
      say(60, 80, 'Продажи за год', 15, true);
      line(60, 84, 470);
      say(60, 120, 'Важные слова в этом абзаце подчёркнуты');
      line(60, 122, 205);
      say(60, 150, 'а этот кусок зачеркнули целиком');
      line(60, 146, 165);
      for (let i = 0; i < 5; i++) {
        say(60, 203 + i * 30, String(100 - i * 25), 9);
        line(84, 200 + i * 30, 380, 0.6);
      }
      [120, 200, 280, 360].forEach((x, i) => page.drawRectangle({ x, y: page.getHeight() - 320, width: 40, height: 60 + i * 15, color: rgb(0.2, 0.6, 0.4) }));
      say(60, 380, `Введение ${'.'.repeat(60)} 3`);
      line(60, 740, 140);
      say(60, 751, 'Сноска объясняет слово и занимает больше места, чем черта над ней, поэтому это не подпись.', 8);
    });
    expect(brief(await found(f))).toEqual([]);
    await expect(makeFillable(f, all, ctx)).rejects.toThrow(/не нашлось/);
  });

  it('старые поля остаются, второй раз на том же месте поля не появляются', async () => {
    const f = await sheet(({ say }) => {
      say(60, 100, 'Имя: ____________________');
      say(60, 140, 'Город: ____________________');
    });
    const [once] = await makeFillable(f, { ...all, pages: '1' }, ctx);
    const file = { name: 'x', bytes: once.bytes };
    expect((await listFields(file)).map((x) => x.name)).toEqual(['Имя', 'Город']);
    expect((await findFields(file, all, ctx)).fields).toEqual([]);
  });

  it('ищет только то, что просили', async () => {
    const f = await sheet(({ say, box }) => {
      say(60, 100, 'Имя: ____________________');
      box(60, 130, 10, 10);
      say(76, 139, 'согласен');
    });
    expect(brief(await found(f, { lines: false }))).toEqual(['check: Согласен']);
    expect(brief(await found(f, { checks: false }))).toEqual(['text: Имя']);
  });

  it('на альбомном листе с поворотом поле стоит там же, где видно строку', async () => {
    // Лист помечен как повёрнутый, а содержимое нарисовано набок: на экране оно стоит прямо
    const f = await makePdf({ pages: 1, blank: [0], rotate: 90, draw: async (doc, book) => {
      const page = doc.getPage(0);
      page.drawText('Город', { x: 100, y: 60, size: 12, rotate: degrees(90), font: await book.file('LiberationSerif-Regular.ttf') });
      page.drawLine({ start: { x: 102, y: 100 }, end: { x: 102, y: 340 }, thickness: 0.7 });
    } });
    expect(brief(await found(f))).toEqual(['text: Город']);
    const [out] = await makeFillable(f, all, ctx);
    const [{ places: [{ box }] }] = await listFields({ name: 'x', bytes: out.bytes });
    expect([box.x, box.x + box.w, box.y + box.h].map(Math.round)).toEqual([100, 340, 102]);
  });

  it('скан с распознанным текстом читается и при лёгком перекосе, без текста его пропускают', async () => {
    const f = await sheet(({ say, line, box }) => {
      say(60, 100, 'Фамилия');
      line(115, 102, 300);
      say(60, 140, 'Город');
      line(115, 142, 300);
      [0, 1].forEach((i) => {
        box(60, 180 + i * 26, 140, 26);
        box(200, 180 + i * 26, 280, 26);
        say(66, 198 + i * 26, ['Телефон', 'Почта'][i]);
      });
    });
    const scan = { dpi: 200, look: 'scan' as const, quality: 0.8, noise: 0.3, grayScan: true };
    for (const tilt of [0, 0.3]) {
      const [s] = await rasterize(f, { ...scan, keepText: true, tilt }, ctx);
      expect(brief(await found(s))).toEqual(['text: Фамилия', 'text: Город', 'text: Телефон', 'text: Почта']);
    }
    const [mute] = await rasterize(f, { ...scan, keepText: false, tilt: 0 }, ctx);
    expect((await findFields(mute, all, ctx)).scans).toEqual([0]);
    await expect(makeFillable(mute, all, ctx)).rejects.toMatchObject({ code: 'no-text' });
  });

  it('вид даты берёт из подсказки в бланке, а если её нет — по языку', () => {
    expect(dateStyle('Date (MM/DD/YYYY)', 'en')).toBe('mm/dd/yyyy');
    expect(dateStyle('Date of birth DD/MM/YYYY', 'en')).toBe('dd/mm/yyyy');
    expect(dateStyle('дата рождения (дд.мм.гггг)', 'ru')).toBe('dd.mm.yyyy');
    expect(dateStyle('Datum', 'de')).toBe('dd.mm.yyyy');
    expect(dateStyle('Date', 'en')).toBe('mm/dd/yyyy');
    expect(dateStyle('日付', 'ja')).toBe('yyyy-mm-dd');
  });
});
