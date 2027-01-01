import { describe, expect, it } from 'vitest';
import { halfOf, leveled, pageBlocks, pageLines, type Paragraph, type TableBlock } from '@/core/layout';
import type { Glyph } from '@/core/pdfium';

/** Строка из букв одинаковой ширины: половина кегля на букву */
const type = (text: string, x: number, by: number, size = 11, bold = false): Glyph[] => [...text].map((c, i) => ({
  c, x: x + i * size * 0.5, y: by - size * 0.75, w: size * 0.5, h: size, bx: x + i * size * 0.5, by, adv: size * 0.5, size, angle: 0, bold, italic: false, serif: false, mono: false, font: 'Arial', color: '#000000',
}) as unknown as Glyph);
const put = (lines: [text: string, x: number, by: number, size?: number, bold?: boolean][]) => lines.flatMap((l) => [...type(...l), ...type(' ', l[1] + l[0].length * (l[3] ?? 11) * 0.5, l[2], l[3])]);
const texts = (g: Glyph[]) => pageBlocks(g, 595).map((b) => (b.kind === 'table' ? (b as TableBlock).rows.map((r) => r.cells.map((c) => c.text)) : (b as Paragraph).lines.map((l) => l.text).join(' / ')));

describe('короткие колонки', () => {
  const columns: Parameters<typeof put>[0] = [
    ['Come and see how a sheet of paper is', 57, 264], ['The tour lasts forty minutes and starts', 311, 264],
    ['made. Our masters will show every step,', 57, 281], ['every hour. Children are welcome with their', 311, 281],
    ['from wet pulp to the finished sheet. You', 57, 298], ['parents. Admission is free, but please book', 311, 298],
    ['can make one yourself and take it home', 57, 315], ['a place in advance.', 311, 315],
    ['today.', 57, 332],
  ];
  it('четыре строки рядом читаются по колонкам, а таблица под ними остаётся таблицей', () => {
    const [left, right, title, table] = texts(put([
      ...columns, ['Program', 57, 380, 16, true],
      ['Time', 66, 416], ['What happens', 137, 416], ['Where', 422, 416],
      ['10:00', 66, 446], ['Opening and a short tour', 137, 446], ['Main hall', 422, 446],
      ['11:30', 66, 476], ['How watermarks are made', 137, 476], ['Second floor', 422, 476],
    ]));
    expect(left).toMatch(/^Come and see .* \/ today\.$/);
    expect(right).toMatch(/^The tour lasts .* \/ a place in advance\.$/);
    expect(title).toBe('Program');
    expect(table).toEqual([['Time', 'What happens', 'Where'], ['10:00', 'Opening and a short tour', 'Main hall'], ['11:30', 'How watermarks are made', 'Second floor']]);
  });
  it('таблица с ячейками в две строки за колонки не сходит', () => {
    const rows = (y: number, a: [string, string], b: [string, string]): Parameters<typeof put>[0] => [[a[0], 57, y], [b[0], 311, y], [a[1], 57, y + 14], [b[1], 311, y + 14]];
    const got = texts(put([
      ...rows(200, ['The supplier delivers the goods to the', 'warehouse of the buyer'], ['The buyer pays for the goods within the', 'five days after delivery']),
      ...rows(250, ['The supplier replaces every sheet that', 'turned out to be damaged'], ['The buyer checks the goods on the day', 'when they have arrived']),
    ]));
    expect(got.filter((x) => typeof x === 'string' && x.includes('/ The supplier'))).toEqual([]);
  });
});

describe('наклон листа', () => {
  /** Отчёт из многих колонок: в клетках по две строки, обе по центру. deg — насколько лист повёрнут */
  const report = (columns: number, words: number, deg = 0): Glyph[] => {
    const [size, wide, slope] = [8, 720 / columns, Math.tan((deg * Math.PI) / 180)];
    const cells = Array.from({ length: 12 * columns }, (_, i) => [Math.floor(i / columns), i % columns]);
    return cells.flatMap(([r, c]) => [['121', 'units', '43', '400'].slice(0, words), ['USD']].flatMap((cell, n) => {
      let x = 40 + (c + 0.5) * wide - (cell.join(' ').length * size) / 4;
      return cell.flatMap((word) => {
        const letters = type(`${word} `, x, 90 + r * 30 + n * 10 + slope * x, size);
        x += (letters.length * size) / 2;
        return letters;
      });
    }));
  };
  /** Те же буквы, но распознанные на снимке */
  const read = (letters: Glyph[]): Glyph[] => letters.map((g) => ({ ...g, hidden: true }));
  it.each([[8, 3], [10, 3], [11, 4], [11, 3]])('ровная таблица из многих колонок не считается наклонной: колонок %s, слов в клетке %s', (columns, words) => {
    const lines = pageLines(read(report(columns, words)));
    expect(leveled(lines)[2]).toBeNull();
    // Строка таблицы — это все её клетки на одной высоте
    expect(new Set(lines.map((l) => Math.round(l.by))).size).toBe(24);
  });
  it.each([[8, 2], [11, -3]])('а у повёрнутой наклон находится: колонок %s, %s°', (columns, deg) => {
    expect(leveled(pageLines(read(report(columns, 3, deg))))[2]!.angle(200)).toBeCloseTo(deg, 0);
  });
  it.each([1, 1.5, 2, 3])('бланк, где ответы напечатаны на %s пт выше строки, прямой, и строки его целы', (up) => {
    // Напечатанные буквы стоят прямо, наклонным бывает только снимок
    const pairs = [['Surname', 'Karimova'], ['Nationality', 'Uzbek'], ['Birthday', '14.03.1991'], ['Birthplace', 'Tashkent'], ['Passport', 'AB1234567'], ['Issued', '02.05.2019'], ['Phone', '71 200 10 20'], ['Address', 'Navoi 12']];
    const rows = Array.from({ length: 12 }, (_, i) => [pairs[(i * 2) % 8], pairs[(i * 2 + 1) % 8]]);
    const form = put(rows.flatMap(([a, b], i): Parameters<typeof put>[0] => {
      const y = 100 + i * 24;
      return [[a[0], 57, y, 10], [a[1], 130, y - up, 10], [b[0], 300, y, 10], [b[1], 373, y - up, 10]];
    }));
    expect(leveled(pageLines(form))[2]).toBeNull();
    const [table] = texts(form);
    expect(table).toEqual(rows.map((row) => row.flat()));
  });
});

describe('колонки и таблицы на целом листе', () => {
  const STORY = 'Весной прошлого года жители нашего города впервые увидели на набережной новый мост, который строители сдали на месяц раньше намеченного срока. По нему уже прошли тысячи пешеходов, а осенью откроют движение машин. Архитектор рассказал, что форму опор подсказала сама река: они похожи на волны, которые набегают на берег. Вечером мост светится, и его огни отражаются в воде. Туристы приходят сюда за красивыми снимками, а местные назначают здесь встречи. На открытии выступил городской оркестр, и люди ещё долго не расходились по домам.';
  /** Набрать текст колонкой: chars букв в строке, буква половина кегля */
  const fill = (text: string, x: number, y: number, chars: number, size = 10): Parameters<typeof put>[0] => {
    const rows = [''];
    for (const word of text.split(' ')) if (`${rows.at(-1)} ${word}`.length > chars + 1) rows.push(word); else rows.push(`${rows.pop()} ${word}`.trim());
    return rows.map((r, i) => [r, x, y + i * size * 1.3, size]);
  };
  const words = STORY.split(' ');
  const part = (i: number, of: number) => words.slice(Math.ceil((words.length * i) / of), Math.ceil((words.length * (i + 1)) / of)).join(' ');
  const flat = (got: ReturnType<typeof texts>) => got.map((x) => (typeof x === 'string' ? x.replaceAll(' / ', ' ') : 'ТАБЛИЦА')).join(' ');

  it('три колонки читаются по очереди', () => {
    expect(flat(texts(put([0, 1, 2].flatMap((i) => fill(part(i, 3), 45 + i * 175, 100, 31)))))).toBe(STORY);
  });
  it('третья колонка кончается раньше двух других, но строки рядом с ней таблицей не становятся', () => {
    const long = Array.from({ length: 6 }, () => words).flat();
    // С какого слова начать, при каком кегле и сколько букв в строке: от этого зависит, где строки соседних колонок сольются
    for (const [size, chars] of [[9, 36], [8.5, 38]]) for (let from = 0; from < words.length; from += 5) {
      const cols = [45, 45, 17].map((rows, i) => fill(long.slice(from + i * 40).join(' '), 40 + i * (chars * size * 0.5 + 14), 95, chars, size).slice(0, rows));
      expect(flat(texts(put(cols.flat()))), `кегль ${size}, с ${from}-го слова`).toBe(cols.flat().map(([t]) => t).join(' '));
    }
  });
  it('узкий просвет между газетными колонками', () => {
    expect(flat(texts(put([0, 1].flatMap((i) => fill(part(i, 2), 100 + i * 216, 100, 40)))))).toBe(STORY);
  });
  it('анкета с длинными подписями остаётся таблицей', () => {
    const rows = [['Полное наименование организации', 'Общество с ограниченной ответственностью'], ['Сокращённое наименование организации', 'ООО «Садовый дом»'], ['Юридический адрес организации', 'город Ташкент, улица Навои, дом 12'], ['Почтовый адрес для писем', 'город Ташкент, улица Навои, дом 14'], ['Руководитель и его должность', 'Каримов Рустам Анварович, директор'], ['Главный бухгалтер организации', 'Юсупова Дилором Шавкатовна'], ['Телефон для связи с бухгалтерией', '+998 90 123-45-67'], ['Банк, в котором открыт счёт', 'АКБ «Банк развития» города Ташкента'], ['Расчётный счёт организации', '20208000900123456001'], ['Основание, на котором действует', 'Устав, утверждённый 12 марта 2019 года'], ['Вид деятельности организации', 'торговля мебелью и товарами для дома'], ['Дата заполнения этой анкеты', '14 сентября 2026 года']];
    expect(texts(put(rows.flatMap(([a, b], i): Parameters<typeof put>[0] => [[a, 50, 100 + i * 18], [b, 300, 100 + i * 18]])))).toEqual([rows]);
  });
  it('анкета остаётся таблицей, хотя её ответы похожи на продолжение друг друга', () => {
    const rows = [['Фамилия, имя, отчество заявителя', 'Каримов Рустам Анварович'], ['Дата и место рождения', '12 апреля 1985 года, город Самарканд'], ['Гражданство', 'Республика Узбекистан'], ['Кем и когда выдан документ', 'ОВД Мирабадского района, 14.05.2015'], ['Адрес регистрации', 'город Ташкент, улица Навои, дом 12, квартира 45'], ['Адрес проживания', 'город Ташкент, улица Навои, дом 14, квартира 5'], ['Телефон и почта', '+998 90 123-45-67, rustam@example.uz'], ['Место работы и занимаемая должность', 'главный бухгалтер в магазине мебели «Восток»'], ['Общий трудовой стаж', 'двенадцать лет и четыре месяца']];
    expect(texts(put(rows.flatMap(([a, b], i): Parameters<typeof put>[0] => [[a, 50, 100 + i * 18], [b, 270, 100 + i * 18]])))).toEqual([rows]);
  });
  /** Строки таблицы: ячейки начинаются в местах xs, шаг строк step */
  const grid = (rows: string[][], xs: number[], step: number, size = 10) => put(rows.flatMap((r, i) => r.map((c, k): Parameters<typeof put>[0][number] => [c, xs[k], 100 + i * step, size])));
  const NAMES = ['Абдуллаев Рустам Анварович', 'Белова Елена Сергеевна', 'Васильев Пётр Иванович', 'Григорьева Анна Олеговна', 'Давыдов Тимур Андреевич', 'Ермакова Нина Васильевна', 'Жуков Олег Павлович', 'Захарова Мария Ильинична', 'Каримов Шавкат Рустамович', 'Лебедева Ольга Николаевна', 'Морозов Даниил Сергеевич', 'Орлова Вера Михайловна'];
  const JOBS = ['директор', 'главный бухгалтер', 'менеджер по продажам', 'юрист', 'начальник склада', 'офис-менеджер', 'инженер', 'дизайнер', 'водитель', 'редактор', 'кладовщик', 'секретарь'];
  const TALKS = ['Opening words from the city council', 'How the bridge was built in one year', 'Paper, light and water in one house', 'Coffee and a walk along the river', 'What visitors ask us most of all', 'A short film about the old harbour', 'Lunch in the garden behind the hall', 'New rooms for the children’s library', 'Questions from the people in the hall', 'Maps of the town from 1850 to 1950', 'Music by the school string quartet', 'Closing words and a group picture'];
  const SPEAKERS = ['Anna Baker', 'Boris Carter', 'Clara Davidson', 'Daniel Edwards', 'Elena Fletcher', 'George Grant', 'Helen Harrison', 'Ivan Jackson', 'Julia Lopez', 'Karim Mitchell', 'Laura Osborne', 'Martin Petrov'];
  it.each([13, 15, 17])('список людей и расписание остаются таблицами целиком, шаг строк %s', (step) => {
    const staff = [['Фамилия, имя, отчество', 'Должность', 'Телефон'], ...NAMES.map((n, i) => [n, JOBS[i], `+998 9${i % 10} 123-45-${10 + i * 7}`])];
    for (const xs of [[50, 230, 420], [50, 220, 380], [60, 250, 400]]) expect(texts(grid(staff, xs, step)), `список, ячейки с ${xs}`).toEqual([staff]);
    const numbered = [['№', 'Фамилия, имя, отчество', 'Должность', 'Телефон'], ...staff.slice(1).map((r, i) => [`${i + 1}`, ...r])];
    expect(texts(grid(numbered, [50, 90, 250, 420], step)), 'список с номерами').toEqual([numbered]);
    const programme = [['Time', 'Event', 'Speaker'], ...TALKS.map((t, i) => [`${9 + Math.floor(i / 2)}:${i % 2 ? '30' : '00'}`, t, SPEAKERS[i]])];
    for (const xs of [[50, 110, 400], [60, 130, 380]]) expect(texts(grid(programme, xs, step)), `расписание, ячейки с ${xs}`).toEqual([programme]);
  });
  const PEOPLE = ['Смирнов Алексей', 'Петрова Ольга Николаевна', 'Рахимов Тимур', 'Соколова Мария Андреевна', 'Белов Игорь Олегович', 'Каримова Дилноза', 'Орлов Денис Игоревич', 'Юсупова Нигора', 'Ким Анна', 'Иванов Пётр Сергеевич', 'Мирзаев Акмал', 'Ли Виктор'];
  const STREETS = ['ул. Навои, 12', 'пр. Амира Темура, 45-а', 'ул. Садовая, 118, кв. 7', 'пер. Тихий, 9', 'ул. Ленина, 3', 'пл. Мира, 1', 'ул. Шота Руставели, 27', 'пр. Мира, 140, кв. 52', 'ул. Садовая, 5', 'ул. Навои, 88, кв. 14', 'пер. Речной, 2', 'ул. Гагарина, 61'];
  const POSTS = ['главный бухгалтер', 'инженер', 'менеджер по продажам', 'начальник отдела кадров', 'специалист по закупкам', 'водитель', 'юрист', 'технолог производства', 'кассир', 'менеджер по закупкам', 'секретарь', 'аналитик'];
  it.each([
    ['ФИО, адрес и телефон', ['ФИО', 'Адрес', 'Телефон'], STREETS, (i: number) => `+998 ${71 + i} 200 ${10 + i} ${20 + i}`],
    ['ФИО, должность и оклад', ['ФИО', 'Должность', 'Оклад'], POSTS, (i: number) => `${8 + i} ${100 + i * 37} 000`],
    ['ФИО, должность и день выхода', ['ФИО', 'Должность', 'С какого дня'], POSTS, (i: number) => `${10 + i}.0${1 + (i % 9)}.2026`],
  ] as [string, string[], string[], (i: number) => string][])('%s: имена не отрываются от списка, хотя средний столбец начинается со строчной буквы', (_, head, middle, last) => {
    const rows = [head, ...PEOPLE.map((n, i) => [n, middle[i], last(i)])];
    for (const size of [9, 10, 11]) for (const xs of [[57, 230, 430], [50, 220, 400]]) for (const step of [15, 18]) expect(texts(grid(rows, xs, step, size)), `кегль ${size}, шаг ${step}, ячейки с ${xs}`).toEqual([rows]);
  });
  it('таблица под колонками не делится пополам', () => {
    const goods = [['Товар', 'Штук', 'Цена', 'Сумма'], ['Стол письменный угловой', '12', '450 000', '5 400 000'], ['Кресло с подголовником', '24', '890 000', '21 360 000'], ['Шкаф для документов', '6', '100 000', '600 000']];
    const got = texts(put([...[0, 1].flatMap((i) => fill(part(i, 2), 50 + i * 260, 100, 45)), ...goods.flatMap((r, i) => r.map((c, k): Parameters<typeof put>[0][number] => [c, k ? [0, 230, 400, 535][k] - c.length * 5.5 : 50, 300 + i * 18]))]));
    expect(flat(got)).toBe(`${STORY} ТАБЛИЦА`);
    expect(got.at(-1)).toEqual(goods);
  });
});

describe('списки и условия в две колонки', () => {
  /** Разбить пункт на строки не длиннее chars букв */
  const wrap = (t: string, chars: number) => t.split(' ').reduce<string[]>((out, w) => (out.length && `${out.at(-1)} ${w}`.length <= chars ? [...out.slice(0, -1), `${out.at(-1)} ${w}`] : [...out, w]), []);
  const flat = (got: ReturnType<typeof texts>) => got.flat(2).join(' ').replaceAll(' / ', ' ');
  const LISTS: Record<string, string[][]> = {
    'судебные дела': [
      ['Anderson v. City Council of Leeds (2011) 2 WLR 410', 'Baker Street Properties Ltd v. Thompson and another (1998) 1 AC 217', 'Carter v. Midland Railway (1903) 1 KB 54', 'Dixon and Sons v. Harbour Board of Hull and Goole (1956) 3 All ER 98', 'Edwards v. Coal Board (1949) 1 KB 704', 'Fletcher Trust v. Commissioners of Inland Revenue (1975) STC 311'],
      ['In re Northern Line (1924) 2 Ch 77', 'Jackson v. Union Marine Insurance Company Limited (1874) LR 10 CP 125', 'King v. Smith (1950) 1 All ER 553', 'Lloyds Bank Ltd v. Bundy (1975) QB 326', 'Morgan v. Station Hotel Company of York and Selby (1888) 14 App Cas 12', 'Nash v. Inman (1908) 2 KB 1', 'Owen v. Tate (1976) QB 402'],
    ],
    'немецкие условия': [
      ['1. Angebote', 'Der Vertrag kommt mit der Lieferung oder der Auftragsbestätigung zustande.', '2. Preise', 'Preise verstehen sich ab Werk zuzüglich der Mehrwertsteuer.', '3. Zahlung', 'Bei Verzug berechnen wir Zinsen in Höhe von 9 Prozentpunkten.', '4. Lieferung', 'Höhere Gewalt verlängert die Frist um die Dauer der Behinderung.'],
      ['Eine Versicherung wird nur auf Wunsch des Kunden abgeschlossen.', '5. Eigentum', 'Die Ware bleibt bis zur Zahlung unser Eigentum.', '6. Mängel', 'Wir leisten nach unserer Wahl Ersatz oder Nachbesserung.', '7. Haftung', 'Die Haftung ist auf den Wert des Auftrags begrenzt.'],
    ],
    'список литературы': [
      ['[1] А. Белов, Г. Орлов. Вокзалы северных дорог. — Москва: Стройиздат, 1998. — 214 с.', '[2] П. Климов. Часовые башни малых городов. — Казань: Дом печати, 2015. — 88 с.', '[3] М. Дёмин. Чугунные колонны. — Самара: Книга, 1987. — 160 с.', '[4] Р. Ершов. Как спасти старый дом. — Пермь: Урал, 2019. — 48 с.'],
      ['[5] Л. Фомина. Рынки под крышей. — Тула: Левша, 2004. — 132 с.', '[6] С. Громов. Помощники и их работа в деревне. — Рязань: Ока, 2020. — 110 с.', '[7] Я. Харин. Шестьдесят лет у дороги. — Омск: Сибирь, 2017. — 95 с.', '[8] К. Ильин. Музеи на вокзалах страны. — Тверь: Волга, 2013. — 27 с.'],
    ],
  };
  it.each(Object.entries(LISTS))('%s: колонка за колонкой, хотя строки продолжаются с заглавной, цифры или скобки', (_, cols) => {
    const lines = cols.flatMap((list, c) => list.flatMap((t) => wrap(t, 42)).map((t, i): Parameters<typeof put>[0][number] => [t, 57 + c * 254, 100 + i * 14]));
    expect(flat(texts(put(lines)))).toBe(cols.flat().join(' '));
  });
  it('условия с номерами по обе стороны — это колонки, даже если пункты стоят вровень', () => {
    const terms = ['1. Цена указана без налога.', '2. Товар отпускают со склада после полной оплаты счёта.', '3. Счёт действует пять дней.', '4. Доставку по городу заказывают отдельно.', '5. Вес и число мест проверяют при получении.', '6. Возврат принимают в течение недели.', '7. Гарантия на мебель два года.', '8. Сборку выполняет мастер магазина в день доставки.', '9. Споры решает суд по месту нахождения продавца.', '10. Подпись покупателя означает согласие с условиями.', '11. Копия счёта остаётся на складе.', '12. Печать на копии не нужна.'];
    const half = (i: number) => terms.slice(i * 6, i * 6 + 6).flatMap((t) => { const w = wrap(t, 42); return w.length > 1 ? w : [...w, '']; });
    const lines = [0, 1].flatMap((c) => half(c).map((t, i): Parameters<typeof put>[0][number] => [t, 57 + c * 254, 100 + i * 14])).filter(([t]) => t);
    expect(flat(texts(put(lines)))).toBe(terms.join(' '));
  });
  it('договор на двух языках с короткими пунктами не распадается на полосы', () => {
    const rows = [
      ['CONTRACT No. 25', 'КОНТРАКТ № 25'],
      ['1.1. The Seller undertakes to deliver and the Buyer undertakes to accept and pay for the goods listed in Annex 1, which forms an integral part of this Contract.', '1.1. Продавец обязуется поставить, а Покупатель — принять и оплатить товар, перечисленный в Приложении 1, которое является неотъемлемой частью настоящего Контракта.'],
      ['1.2. The quality of the goods must comply with the standards in force in the country of the Seller.', '1.2. Качество товара должно соответствовать стандартам, действующим в стране Продавца.'],
      ['2.1. The total value of the Contract is 120,000 (one hundred and twenty thousand) US dollars.', '2.1. Общая стоимость Контракта составляет 120 000 (сто двадцать тысяч) долларов США.'],
      ['2.2. Payment is made by bank transfer within thirty days after the date of the bill of lading.', '2.2. Оплата производится банковским переводом в течение тридцати дней с даты коносамента.'],
      ['3.1. The goods are delivered on CIP Tashkent terms (Incoterms 2020).', '3.1. Товар поставляется на условиях CIP Ташкент (Инкотермс 2020).'],
      ['3.2. The Seller notifies the Buyer of the shipment by e-mail within two days.', '3.2. Продавец извещает Покупателя об отгрузке по электронной почте в течение двух дней.'],
      ['4.1. The Parties are released from liability if the failure to perform was caused by force majeure.', '4.1. Стороны освобождаются от ответственности, если неисполнение вызвано обстоятельствами непреодолимой силы.'],
      ['5.1. This Contract comes into force on the date of signing and is valid until 31 December 2027.', '5.1. Настоящий Контракт вступает в силу с даты подписания и действует до 31 декабря 2027 года.'],
    ];
    for (const chars of [40, 44, 48, 52]) {
      let y = 100;
      const lines = rows.flatMap((row) => {
        const cells = row.map((t) => wrap(t, chars));
        const out = cells.flatMap((c, k) => c.map((t, i): Parameters<typeof put>[0][number] => [t, [50, 310][k], y + i * 11, 9]));
        y += Math.max(...cells.map((c) => c.length)) * 11 + 6;
        return out;
      });
      const got = flat(texts(put(lines)));
      expect([rows.flat().join(' '), [...rows.map((r) => r[0]), ...rows.map((r) => r[1])].join(' ')], `${chars} букв в строке`).toContain(got);
    }
  });
  it('перечень обязанностей остаётся таблицей, хотя описания занимают по две строки', () => {
    const rows = [['Head of the finance department', 'Approves the budget and signs payments over 5,000 euros. Reports to the board every quarter.'], ['Senior accountant in the main office', 'Prepares the monthly closing. Checks invoices from suppliers and sends reminders to customers.'], ['Warehouse supervisor on duty', 'Accepts deliveries and compares them with the orders. Records damaged goods.'], ['Customer service representative', 'Answers calls and letters. Passes complaints to the quality manager on the same day.'], ['Quality manager of the plant', 'Investigates complaints. Proposes changes to the procedures and checks the results.'], ['Driver of the delivery van', 'Delivers goods according to the route plan. Returns signed delivery notes in the evening.'], ['Marketing assistant, part time', 'Updates the website and the catalogue. Prepares two newsletters a month.']];
    let y = 100;
    const lines = rows.flatMap((row) => {
      const cells = row.map((t, k) => wrap(t, [36, 56][k]));
      const out = cells.flatMap((c, k) => c.map((t, i): Parameters<typeof put>[0][number] => [t, [50, 240][k], y + i * 12, 10]));
      y += Math.max(...cells.map((c) => c.length)) * 12 + 6;
      return out;
    });
    expect(flat(texts(put(lines)))).toBe(rows.flat().join(' '));
  });
});

describe('две колонки из одинаковых частей и таблицы рядом с ними', () => {
  type Put = Parameters<typeof put>[0];
  const table = (got: ReturnType<typeof texts>) => got.filter((x): x is string[][] => typeof x !== 'string');
  /** Строки таблицы: у каждой своя высота, ячейки через « / » занимают несколько строк. right — столбцы, прижатые вправо */
  const grid = (rows: string[][], xs: number[], y: number, { size = 10, step = 12, gap = 6, right = [] as number[] } = {}): Put => rows.flatMap((row) => {
    const cells = row.map((t) => t.split(' / '));
    const out = cells.flatMap((c, k) => c.flatMap((t, i): Put => (t ? [[t, right.includes(k) ? xs[k] - t.length * size * 0.5 : xs[k], y + i * step, size]] : [])));
    y += Math.max(...cells.map((c) => c.length)) * step + gap;
    return out;
  });
  const SELLER = ['Поставщик:', 'ООО «Канцтовары Плюс»', '100000, г. Ташкент, ул. Навои, 12', 'ИНН 301234567', 'р/с 20208000900123456001', 'АКБ «Банк развития», МФО 00842'];
  const BUYER = ['Покупатель:', 'ООО «Садовый дом»', '140100, г. Самарканд, ул. Регистан, 3', 'ИНН 309876543', 'р/с 20208000600765432001', 'АКБ «Восток», МФО 00974'];
  const GOODS = [['№', 'Наименование', 'Ед.', 'Кол-во', 'Цена', 'Сумма'], ['1', 'Степлер № 24/6', 'уп.', '130', '74 657,69', '50 936,73'], ['2', 'Ножницы канцелярские', 'пач.', '34', '56 657,88', '50 246,98'], ['3', 'Кресло офисное с подголовником', 'шт.', '71', '96 394,87', '93 748,55'], ['4', 'Маркер перманентный чёрный', 'кор.', '77', '74 445,26', '56 115,93'], ['5', 'Папка-регистратор 75 мм', 'уп.', '40', '20 541,39', '94 940,13'], ['6', 'Дырокол на 30 листов', 'шт.', '84', '89 409,89', '95 935,47']];
  it.each([
    ['таблица товаров в счёте не делится пополам, хотя над ней две колонки реквизитов, а под ней итоги и подписи', SELLER, GOODS],
    ['и тогда, когда товаров меньше, чем строк о продавце', [...SELLER, 'тел. +998 71 200-10-20', 'info@kanstovary.example.uz'], GOODS.slice(0, 5)],
  ])('%s', (_, seller, goods) => {
    const sides = [seller, BUYER].flatMap((list, c) => list.map((t, i): Put[number] => [t, [57, 300][c], 100 + i * 14, 10, !i]));
    const y = 240 + goods.length * 18;
    const foot: Put = [['Итого: 441 923,79', 433, y, 10, true], ['НДС 12 %: 53 030,85', 423, y + 18, 10, true], ['Всего к оплате: 494 954,64', 388, y + 36], ['Расходы на доставку несёт покупатель. Счёт действителен в течение пяти дней.', 57, y + 62], ['Руководитель ____________ Каримов Р. А.', 57, y + 90], ['Бухгалтер ____________ Белова Е. С.', 330, y + 90]];
    const got = texts(put([['Счёт на оплату № 118 от 3 февраля 2026 г.', 57, 70, 14, true], ...sides, ...grid(goods, [60, 86, 330, 400, 460, 518], 230, { right: [3, 4, 5] }), ...foot]));
    for (const row of goods) expect(table(got).flat().map((r) => r.join(' '))).toContain(row.join(' '));
  });

  const DISHES = [['Плов по-ташкентски', '69 000', 'рис, баранина, морковь, нут, барбарис'], ['Лагман', '60 000', 'домашняя лапша, говядина, овощи'], ['Салат «Ачичук»', '22 000', 'помидоры, лук, базилик'], ['Шашлык из баранины', '58 000', 'с луком и лепёшкой'], ['Манты с тыквой', '81 000', 'четыре штуки, сметана'], ['Самса с мясом', '78 000', 'из тандыра'], ['Суп-пюре из чечевицы', '32 000', 'с сухариками и лимоном'], ['Стейк из лосося', '36 000', 'с овощами на гриле и соусом песто'], ['Чизкейк', '91 000', 'с ягодным соусом'], ['Чай зелёный', '86 000', 'чайник 0,5 л'], ['Кофе американо', '50 000', '200 мл'], ['Лимонад домашний', '36 000', 'мята, лимон, лайм']];
  it('меню в две колонки: цена остаётся при своём блюде, и колонки читаются по очереди', () => {
    const lines = DISHES.flatMap(([name, price, what], i): Put => {
      const [x, y] = [[57, 320][i < 6 ? 0 : 1], 110 + (i % 6) * 32];
      return [[name, x, y, 10, true], [price, x + 225 - price.length * 5, y], [what, x, y + 12, 9]];
    });
    const got = texts(put([['Меню', 275, 70, 16, true], ...lines]));
    for (const [name, price] of DISHES) expect(table(got).flat()).toContainEqual([name, price]);
    expect(got.flat(2).filter(Boolean).slice(1)).toEqual(DISHES.flat());
  });

  const PEOPLE = [['Рахимова Дилноза', 'Термез, пер. Тихий, 9', '+998 91 624 33 27', 'd.rakhimova@example.uz'], ['Лебедева Ольга', 'Термез, ул. Навои, 12', '+998 97 473 28 15', 'o.lebedeva@example.uz'], ['Ермакова Нина', 'Фергана, пр. Амира Темура, 45', '+998 92 670 77 76', 'n.ermakova@example.uz'], ['Шевченко Наталья', 'Ургенч, пер. Тихий, 9', '+998 95 586 15 73', 'shevchenko.n@example.uz'], ['Турсунова Мадина', 'Термез, ул. Гагарина, 61', '+998 92 907 64 60', 'm.tursunova@example.uz'], ['Ким Анна', 'Ургенч, ул. Садовая, 118', '+998 92 473 94 31', 'anna.kim@example.uz'], ['Белова Елена', 'Термез, ул. Садовая, 118', '+998 97 338 63 27', 'belova.elena@example.uz'], ['Жуков Олег', 'Ташкент, пр. Мира, 45', '+998 92 766 20 42', 'zhukov@example.uz'], ['Давыдов Тимур', 'Ташкент, ул. Навои, 12', '+998 95 211 59 72', 'tdavydov@example.uz']];
  /** Карточки колонками: cols — сколько колонок, lines — какие строки есть у карточки с этим номером */
  const cards = (cols: number, lines: (i: number) => number[], bold = true) => {
    const list = PEOPLE.map((p, i) => lines(i).map((n) => p[n]));
    const each = Math.ceil(list.length / cols);
    const out = Array.from({ length: cols }, (_, c) => {
      let y = 100;
      return list.slice(c * each, (c + 1) * each).flatMap((card) => {
        const at = card.map((t, i): Put[number] => [t, 57 + c * (500 / cols), y + i * 13, 10, bold && !i]);
        y += card.length * 13 + 9;
        return at;
      });
    }).flat();
    return [list.flat().join(' '), texts(put(out)).flat(2).join(' ').replaceAll(' / ', ' ')];
  };
  it.each([
    ['в две колонки', 2, () => [0, 1, 2, 3], true], ['в три колонки', 3, () => [0, 2, 3], true], ['из двух строк', 2, () => [0, 2], false],
    ['из разного числа строк', 2, (i: number) => [[0, 1, 2, 3], [0, 2], [0, 1, 2]][(i * i) % 3], true],
  ] as const)('карточки людей %s читаются одна за другой', (_, cols, lines, bold) => {
    const [want, got] = cards(cols, lines as (i: number) => number[], bold);
    expect(got).toBe(want);
  });

  it('таблица, где одни ячейки пусты, а другие занимают по две строки, остаётся целой', () => {
    const rows = [['№', 'Наименование', 'Дата', 'Примечание', 'Ответственный'], ['1', 'Кресло офисное с / подголовником', '', 'Покупка в магазине / «Корзинка»', 'Васильев Пётр'], ['2', 'Ножницы канцелярские', '16.12.2026', '', 'Каримов Шавкат'], ['3', 'Стол письменный угловой', '23.12.2026', '', 'Каримов Шавкат'], ['4', 'Папка-регистратор / 75 мм', '21.12.2026', 'Выплата заработной / платы сотрудникам', 'Жуков Олег'], ['5', 'Блокнот на спирали', '11.12.2026', 'Налог на прибыль', 'Васильев Пётр'], ['6', 'Лоток для бумаг', '', 'Покупка в магазине / «Корзинка»', 'Васильев Пётр']];
    const got = texts(put(grid(rows, [50, 70, 220, 290, 430], 60, { step: 13, gap: 4 })));
    expect(table(got)).toHaveLength(1);
    const lines = table(got)[0].map((r) => r.filter(Boolean).join(' '));
    for (const row of rows) expect(lines).toContainEqual(expect.stringContaining(row.filter(Boolean).map((t) => t.split(' / ')[0]).slice(0, -1).join(' ')));
    for (const row of rows) expect(lines.find((l) => l.startsWith(`${row[0]} `))).toContain(row[4]);
  });

  it('таблица под колонками остаётся целой, хотя названия в ней занимают по две строки', () => {
    const goods = [['Товар', 'Штук', 'Цена', 'Сумма'], ['Стол письменный угловой / с тумбой', '12', '450 000', '5 400 000'], ['Кресло с подголовником / и подлокотниками', '24', '890 000', '21 360 000'], ['Шкаф для документов / со стеклом', '6', '100 000', '600 000'], ['Лампа настольная / с зажимом', '9', '70 000', '630 000']];
    const story = ['Весной жители города увидели на набережной новый', 'мост, который строители сдали на месяц раньше', 'намеченного срока. По нему уже прошли тысячи', 'пешеходов, а осенью откроют движение машин. Вечером', 'мост светится, и его огни отражаются в воде.', 'Туристы приходят сюда за красивыми снимками, а', 'местные назначают здесь встречи.'];
    const other = ['Архитектор рассказал, что форму опор подсказала', 'сама река: они похожи на волны, которые набегают', 'на берег. На открытии выступил городской оркестр,', 'и люди ещё долго не расходились по домам. Музей', 'собрал больше трёхсот фотографий, на которых видно,', 'как менялась главная улица.'];
    const got = texts(put([...[story, other].flatMap((list, c) => list.map((t, i): Put[number] => [t, [50, 320][c], 100 + i * 13, 10])), ...grid(goods, [50, 250, 400, 535], 230, { right: [1, 2, 3] })]));
    expect(got.slice(0, 2)).toEqual([story.join(' / '), other.join(' / ')]);
    expect(table(got)).toHaveLength(1);
    expect(table(got)[0].filter((r) => r.every(Boolean)).map((r) => r.slice(1))).toEqual(goods.map((r) => r.slice(1)));
  });

  it('таблица с номерами строк остаётся целой, даже когда каждая строка занимает по три', () => {
    const rows = [['№', 'Товар', 'Адрес', 'Примечание'], ['1', 'Замок врезной с / ключами, сохнет два / часа, без запаха', 'Гулистан, ул. Победы, 90, / офис 12, +998 40 866 64 / 46', 'Гарантия действует один год / со дня покупки.'], ['2', 'Доска сосновая / строганая, для / внутренних работ', 'Гулистан, ул. Бунёдкор, 7, / +998 25 905 75 96', 'Собрание жильцов состоится / в школе, вход со двора.'], ['3', 'Клей столярный, 1 кг, / для внутренних работ', 'Джизак, ул. Лесная, 3, кв. / 18, +998 59 708 65 52', 'Собрание жильцов состоится / в школе, вход со двора.'], ['4', 'Плёнка защитная, / производство Россия', 'Коканд, ул. Победы, 90, / офис 12, +998 33 855 70 45', 'Мастер приедет в назначенный / день и проверит всю проводку / в доме.'], ['5', 'Саморезы по дереву, / упаковка 50 штук', 'Чирчик, ул. Бунёдкор, 7, / +998 48 914 63 50', 'Плату за воду вносят до / десятого числа каждого месяца.'], ['6', 'Уголок стальной, / производство Россия', 'Джизак, ул. Победы, 90, / офис 12, +998 46 931 69 72', 'Мастер приедет в назначенный / день и проверит проводку.']];
    const got = texts(put(grid(rows, [49, 75, 221, 379], 60, { step: 13, gap: 3 })));
    expect(table(got)).toHaveLength(1);
    for (const row of rows) expect(table(got)[0]).toContainEqual(row.map((t) => t.split(' / ')[0]));
  });

  it('анкета с разделами остаётся таблицей: подписи стоят против ответов, а не против таких же подписей', () => {
    const parts = [[['Фамилия и имя', 'Каримова Дилноза'], ['Дата рождения', '14.03.1991'], ['Гражданство', 'Узбекистан']], [['Телефон', '+998 71 200 10 20'], ['Электронная почта', 'karimova@example.uz'], ['Адрес', 'Ташкент, ул. Навои, 12']], [['Место работы', 'ООО «Садовый дом»'], ['Стаж', '12'], ['Дата приёма', '02.05.2019']]];
    const got = texts(put(parts.flatMap((rows, p) => rows.flatMap(([a, b], i): Put => [[a, 57, 100 + p * 62 + i * 14, 10], [b, 280, 100 + p * 62 + i * 14, 10]]))));
    expect(got).toEqual([parts.flat()]);
  });
});

describe('перенос строки', () => {
  it('дата у правого края не становится красной строкой абзаца под ней', () => {
    const body: Parameters<typeof put>[0] = [['Общество с ограниченной ответственностью «Северный Ветер», именуемое', 57, 118], ['в дальнейшем «Поставщик», в лице директора Абдуллаевой Нигоры', 57, 132], ['Рустамовны, с одной стороны, заключило настоящий договор.', 57, 146]];
    expect(texts(put([['г. Ташкент', 57, 100], ['14 сентября 2026 г.', 336, 100], ...body]))).toEqual(['г. Ташкент', '14 сентября 2026 г.', body.map(([t]) => t).join(' / ')]);
    // А обычная красная строка остаётся в своём абзаце
    const [first, ...rest] = body;
    expect(texts(put([[first[0].slice(0, -9), 95, 118], ...rest]))).toHaveLength(1);
  });
  it('заголовок в три строки и абзац с рваным краем не рвутся', () => {
    expect(texts(put([
      ['День открытых', 57, 81, 27, true], ['дверей в бумажной', 57, 111, 27, true], ['мастерской', 57, 141, 27, true],
      ['Приходите посмотреть, как делают', 57, 200], ['бумагу. Мастера покажут каждый шаг: от', 57, 217], ['мокрой массы до готового листа.', 57, 234],
      ['Мастерская стоит в десяти минутах ходьбы от вокзала, за зданием есть парковка.', 57, 290],
    ])).slice(0, 2)).toEqual(['День открытых / дверей в бумажной / мастерской', 'Приходите посмотреть, как делают / бумагу. Мастера покажут каждый шаг: от / мокрой массы до готового листа.']);
  });
  it.each([
    ['1.1. Подрядчик выполняет работы, указанные в договоре.', '1.2. Заказчик принимает работы и оплачивает их не позже'],
    ['3.1 Поставщик передаёт товар на складе покупателя в срок.', '3.2 «Северный Ветер» принимает товар и оплачивает его в срок'],
    ['5.1. Для расчётов покупатель передаёт поставщику вместе:', '5.1.1. документы, которые подтверждают оплату товара, а также'],
    ['1.1. Подрядчик выполняет работы и сдаёт их Заказчику,', '1.2. Заказчик принимает работы и оплачивает их не позже'],
    ['2.1.9. передаёт заказчику все документы об этой работе,', '2.1.10. устраняет недостатки, которые он нашёл, не позже'],
  ])('пункт с номером начинается своим абзацем, даже если строка над ним дошла до края: %s', (first, second) => {
    expect(texts(put([[first, 57, 118], [second, 57, 132], ['пяти рабочих дней после поставки.', 57, 146]]))).toEqual([first, `${second} / пяти рабочих дней после поставки.`]);
  });
  it.each([
    ['Работы сдаются в порядке, который установлен в пункте', '4.2. Договора, и в сроки, указанные в приложении к нему,'],
    ['Работы сдаются в порядке, который установлен в п.', '4.2. Договора, и в сроки, указанные в приложении к нему,'],
    ['Скорость соединения с каждым рабочим местом не ниже', '2.5 Гбит в секунду, и это записано в техническом задании,'],
    ['Стоимость каждого листа бумаги составляет 3,5 руб.', '2.5 мм толщины бумаги указаны в задании, это не изменится'],
    ['3.1. Работы сдаются в порядке, указанном в пунктах 2.7,', '3.2. Договора, и в сроки, указанные в приложении к нему,'],
    ['3.1. Работы сдаются в порядке, который здесь не указан,', '4.2. Договора это не касается, сроки указаны в приложении'],
    ['3.1. Работы сдаются в порядке, который указан в пункте', '3.2. Договора, и в сроки, указанные в приложении к нему,'],
  ])('а число посреди предложения абзац не рвёт: %s', (first, second) => {
    expect(texts(put([[first, 57, 118], [second, 57, 132], ['на весь срок его действия.', 57, 146]]))).toEqual([`${first} / ${second} / на весь срок его действия.`]);
  });
  it.each([
    ['дого-', 'вор', 'договор'], ['мес-', 'то,', 'место,'], ['по-', 'нять', 'понять'], ['Из-', 'за', 'Из-за'], ['какой-', 'либо', 'какой-либо'],
    ['что-', 'то.', 'что-то.'], ['во-', 'первых,', 'во-первых,'], ['state-of-', 'the-art', 'state-of-the-art'], ['up-to-', 'date', 'up-to-date'], ['mother-in-', 'law,', 'mother-in-law,'],
    ['купли-про-', 'дажи', 'купли-продажи'], ['приёма-пе-', 'редачи', 'приёма-передачи'], ['Санкт-Петер-', 'бурге', 'Санкт-Петербурге'], ['EU-Verord-', 'nung', 'EU-Verordnung'], ['long-stand-', 'ing', 'long-standing'], ['self-em-', 'ployed', 'self-employed'],
    ['в том же дого-', 'воре между сторонами', 'в том же договоре между сторонами'],
  ])('слово, разделённое переносом, снова целое: %s %s', (a, b, whole) => {
    expect(halfOf(a, b) + b).toBe(whole);
  });
  it('список без точек и цифр остаётся списком', () => {
    expect(texts(put([
      ['бумага А4', 57, 200], ['картон для обложек', 57, 217], ['краска', 57, 234], ['клей и нитки', 57, 251],
      ['Всё это лежит на складе и отпускается по накладной в тот же день, когда пришла оплата.', 57, 290],
    ])).slice(0, 4)).toEqual(['бумага А4', 'картон для обложек', 'краска', 'клей и нитки']);
  });
});
