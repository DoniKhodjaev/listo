import { describe, expect, it } from 'vitest';
import { alphabet, scriptOf } from '@/core/ocr/alphabets';
import { blend, type Sight } from '@/core/ocr/blend';
import type { Letter } from '@/core/ocr/letters';

/** Строка букв по 20 точек каждая. Уверенность общая, а отдельные буквы можно назвать: { 3: 0.4 } */
function read(text: string, p = 0.95, own: Record<number, number> = {}, also: Record<number, [string, number][]> = {}): Letter[] {
  return [...text].map((c, i) => ({ c, p: own[i] ?? p, x0: i * 20 + 2, x1: i * 20 + 18, ...(also[i] ? { also: also[i] } : {}) }));
}
/** Как буквы стоят на полосе: просвет 4 точки между буквами и целая клетка на месте пробела. Заглавные и цифры выше остальных, а index — мелкие цифры чуть ниже строки */
function sight(text: string, walls: number[] = [], index: number[] = []): Sight {
  const w = text.length * 20;
  const [top, bottom] = [new Uint8Array(w).fill(255), new Uint8Array(w)];
  [...text].forEach((c, i) => {
    if (c === ' ') return;
    top.fill(c !== c.toLowerCase() || /[0-9₽€§≥бё]/.test(c) ? 20 : /[.,]/.test(c) ? 54 : 32, i * 20 + 2, i * 20 + 18);
    bottom.fill(c === ',' ? 66 : 60, i * 20 + 2, i * 20 + 18);
    // У «қ» и «щ» справа внизу хвостик
    if (/[қңҳщцД]/.test(c)) bottom.fill(65, i * 20 + 13, i * 20 + 18);
    // Апостроф, кавычка и степень висят под самым верхом, минус — посередине
    if (index.includes(i)) { top.fill(40, i * 20 + 2, i * 20 + 18); bottom.fill(65, i * 20 + 2, i * 20 + 18); }
    // У рубля под чашей вторая палочка, и торчит она по обе стороны ножки
    if (c === '₽') { bottom.fill(50, i * 20 + 2, i * 20 + 14); top.fill(40, i * 20 + 2, i * 20 + 4); bottom.fill(60, i * 20 + 4, i * 20 + 7); bottom.fill(42, i * 20 + 14, i * 20 + 18); }
    if (/['"²³-]/.test(c)) { top.fill(c === '-' ? 42 : 18, i * 20 + 2, i * 20 + 18); bottom.fill(c === '-' ? 47 : /['"]/.test(c) ? 30 : 40, i * 20 + 2, i * 20 + 18); }
  });
  const gaps: [number, number][] = [];
  for (let x = 2, from = -1; x < w - 2; x++) {
    if (top[x] === 255 && from < 0) from = x;
    if (top[x] !== 255 && from >= 0) { gaps.push([from, x]); from = -1; }
  }
  return { gaps, top, bottom, walls };
}
const russian = { scripts: ['cyrillic', 'latin'] as const, home: 'cyrillic' as const, letters: alphabet(['rus', 'eng']) };
const english = { ...russian, home: 'latin' as const };
const said = (tess: Letter[], net: Letter[] | null, look: Sight, tongue: Parameters<typeof blend>[3] = russian) => blend(tess, net, look, tongue).map((w) => w.text).join(' ');

describe('Два чтения одной строки', () => {
  it('там, где чтецы согласны, спорить не о чем', () => {
    const text = 'Счёт на оплату';
    expect(said(read(text), read(text), sight(text))).toBe(text);
  });

  it('спорную букву отдаёт тому, кто увереннее', () => {
    expect(said(read('договар', 0.9, { 5: 0.3 }), read('договор', 0.97), sight('договор'))).toBe('договор');
    expect(said(read('договор', 0.96), read('дотовор', 0.95, { 2: 0.5 }), sight('договор'))).toBe('договор');
  });

  it('вторая догадка нейросети помогает, если она совпала с чтением Tesseract', () => {
    expect(said(read('объект', 0.85), read('обьект', 0.95, { 2: 0.55 }, { 2: [['ъ', 0.42]] }), sight('объект'))).toBe('объект');
  });

  it('уверенность, которую нейросеть поделила между близнецами, складывает: в форме буквы она уверена', () => {
    const ukrainian = { ...russian, letters: alphabet(['ukr']) };
    expect(said(read('принтер!', 0.89), read('принтерi', 0.98, { 7: 0.71 }, { 7: [['і', 0.27]] }), sight('принтері'), ukrainian)).toBe('принтері');
  });

  it('букву, вместо которой Tesseract увидел «©» или черту, берёт у нейросети', () => {
    expect(said(read('ИП Ким ©. В.'), read('ИП Ким О. В.', 0.98, { 7: 0.78 }), sight('ИП Ким О. В.'))).toBe('ИП Ким О. В.');
    expect(said(read('|. Общие положения'), read('І. Общие положения', 0.98, { 0: 0.92 }), sight('I. Общие положения'))).toBe('I. Общие положения');
    for (const text of ['© 2026 Listo', 'да | нет']) expect(said(read(text), read(text, 0.9), sight(text)), text).toBe(text);
  });

  it('знак, которого Tesseract не знает, берёт у нейросети', () => {
    expect(said(read('80 r/m?', 0.4, { 0: 0.95, 1: 0.95 }), read('80 г/м²', 0.93), sight('80 г/м²'))).toBe('80 г/м²');
    // Вместо такого знака он уверенно называет похожую цифру или букву
    for (const [real, heard] of [['Норма ≤ 5,0 мг/л', 'Норма < 5,0 мг/л'], ['Норма ≥ 10 ед.', 'Норма 2 10 ед.'], ['Цена €100', 'Цена 6100'], ['Закон, § 12', 'Закон, 8 12'], ['Допуск ±0,5 мм', 'Допуск +0,5 мм'], ['Экран 2560×1600', 'Экран 2560х1600']]) {
      expect(said(read(heard), read(real, 0.9), sight(real)), real).toBe(real);
      expect(said(read(heard), read(heard, 0.9), sight(heard)), heard).toBe(heard);
    }
  });

  it('пишет слово буквами одного письма', () => {
    // Латинские «c», «e», «p» выглядят как русские
    expect(said(read('cepвep', 0.8), read('cервер', 0.9), sight('сервер'))).toBe('сервер');
    expect(said(read('СF259Х', 0.85), read('CF259X', 0.95), sight('CF259X'))).toBe('CF259X');
  });

  it('слово, одинаковое в обоих письмах, пишет письмом документа', () => {
    expect(said(read('CEBEP'), read('CEBEP'), sight('СЕВЕР'))).toBe('СЕВЕР');
    expect(said(read('СОРТ'), read('СОРТ'), sight('COPT'), english)).toBe('COPT');
  });

  it('а если рядом есть с чем сравнить, верит чтецам и соседям', () => {
    /** heard — как строку прочёл Tesseract, seen — как нейросеть */
    const lines = (tongue: typeof russian | typeof english, list: [real: string, heard?: string, seen?: string][]) => {
      for (const [real, heard = real, seen = real] of list) expect(said(read(heard, 0.93), read(seen, 0.97), sight(real), tongue), real).toBe(real);
    };
    lines(russian, [
      ['Принтер HP LaserJet'],
      ['Картридж CE278A чёрный'],
      // Номер модели стоит за названием, инициал — перед фамилией. Читают их как придётся
      ['Автомобиль BMW X5 белый', 'Автомобиль BMW Х5 белый'],
      ['Писатель C. Evans', 'Писатель С. Evans', 'Писатель С. Evans'],
      // Tesseract знает слова, а нейросеть подгоняет буквы под строку
      ['Название OPEC вместо', undefined, 'Название ОРЕС вместо'],
      ['Название scope вместо', undefined, 'Название ѕсоре вместо'],
      // «с», «а» и «А4» оба часто называют латинскими
      ['Работа с Word', 'Работа c Word', 'Работа c Word'],
      ['Печать на А4', 'Печать на A4'],
      ['Договор с ООО «Samsung»', 'Договор с OOO «Samsung»', 'Договор с OOO «Samsung»'],
      ['Microsoft Excel и Word', undefined, 'Microsoft Excel u Word'],
    ]);
    lines(english, [
      ['Срок, а также место', 'Срок, a также место', 'Срок, a также место'],
      ['с момента подписания', undefined, 'c момента подписания'],
      ['Director С. В. Орлов', undefined, 'Director C. B. Орлов'],
      ['Signed by А. Каримов', undefined, 'Signed by A. Каримов'],
      ['Under the name HOME instead', 'Under the name НОМЕ instead'],
      // «т» нейросеть приняла за «r», но слова по обе стороны русские
      ['Поставщик ООО «Ветер», ИНН 77', undefined, 'Поставщик OOO «Berep», ИНН 77'],
      // А когда они латинские, верит Tesseract: английское слово он пятью русскими буквами не прочтёт
      ['ООО Ветер, Tashkent', undefined, 'OOO Bemep, Tashkent'],
    ]);
  });

  it('русское слово из одних близнецов рядом с чужим названием остаётся русским, если так его прочёл хотя бы один', () => {
    for (const text of ['Телефон Samsung с Android', 'Клиент Outlook у Microsoft', 'В Excel и в Word', 'Марка Bosch, а Siemens', 'U = 220 В, I = 16 А', 'Телевизор Samsung ТВ LED']) {
      expect(said(read(text, 0.93), read(text, 0.9), sight(text)), text).toBe(text);
      expect(said(read(text, 0.95), null, sight(text)), text).toBe(text);
    }
    // Что на листе, что услышал Tesseract и что увидела нейросеть: так они и читают
    for (const [real, heard, seen] of [
      ['Письма Outlook у Microsoft в папке', 'Письма Outlook у Microsoft в папке', 'Письма Outlook y Microsoft в папке'], ['В Excel и в Word таблицы', 'В Excel и в Word таблицы', 'B Excel и в Word таблицы'],
      ['О Google и о Microsoft пишут', 'О Google и о Microsoft пишут', 'O Google и o Microsoft пишут'], ['Он пришёл со Skype домой', 'Он пришёл co Skype домой', 'Он пришёл со Skype домой'],
      // Одну строчную букву латинской называют и оба сразу
      ['Марка Bosch, а Siemens дороже', 'Марка Bosch, a Siemens дороже', 'Марка Bosch, a Siemens дороже'],
      // А это в самом деле чужое
      ['Принтер HP LaserJet и сканер', 'Принтер HP LaserJet и сканер', 'Принтер HP LaserJet и сканер'], ['Напишите в чат: once a day, twice', 'Напишите в чат: once a day, twice', 'Напишите в чат: once a day, twice'],
      ['HP LaserJet принтері', 'НР LaserJet принтері', 'HP LaserJet принтері'], ['y = kx + b', 'y = kx + b', 'y = kx + b'], ['E = mv', 'Е = mv', 'E = mv'],
    ]) expect(said(read(heard, 0.92), read(seen, 0.95), sight(real)), real).toBe(real);
    // Нейросеть приняла эти буквы за латинские, но форму собственности и «ОС» узнаём целиком
    for (const [real, seen] of [['АО «Samsung Electronics»', 'AO «Samsung Electronics»'], ['ТОО «Kaspi Service»', 'TOO «Kaspi Service»'], ['для ОС Windows', 'для OC Windows'], ['LED ТВ Samsung', 'LED TB Samsung']]) {
      expect(said(read(real, 0.92), read(seen, 0.92), sight(real)), real).toBe(real);
    }
    // На английском листе и после числа это уже другие слова
    expect(said(read('SSD 1 ТВ', 0.92), read('SSD 1 TB', 0.95), sight('SSD 1 TB'))).toBe('SSD 1 TB');
    expect(said(read('Section AO for members', 0.92), read('Section AO for members', 0.95), sight('Section AO for members'), english)).toBe('Section AO for members');
  });

  it('автомобильный номер пишет русскими буквами и рядом с чужой маркой', () => {
    for (const text of ['Lada Vesta, номер А123ВС 777', 'Госномер М777ММ177']) {
      const latin = text.replace(/[АМ](?=\d)|(?<=\d)[ВСМ]+/g, (c) => [...c].map((x) => ({ А: 'A', В: 'B', С: 'C', М: 'M' })[x]).join(''));
      expect(said(read(text, 0.95), read(latin, 0.9), sight(text)), text).toBe(text);
    }
    expect(said(read('Картридж A123X', 0.95), read('Картридж A123X', 0.95), sight('Картридж A123X'))).toBe('Картридж A123X');
  });

  it('цифру, напечатанную мелко под строкой, за запятую не принимает', () => {
    for (const [real, heard, k, tongue] of [['Выбросы СО2 за год выросли', 'Выбросы СО, за год выросли', 10, russian], ['The CO2 level', 'The CO, level', 6, english], ['Forces F1 and F2 act', 'Forces F1 and F, act', 15, english]] as const) {
      expect(said(read(heard, 0.79), read(real, 0.98), sight(real, [], [k]), tongue), real).toBe(real);
    }
  });

  it('голос чтеца, который сам не уверен, и слово из соседней колонки письма не решают', () => {
    const half = (text: string, from: number, twins: string) => read(text, 0.97, { [from]: 0.6, [from + 1]: 0.6, [from + 2]: 0.6, [from + 3]: 0.6 }, Object.fromEntries([...twins].map((c, i) => [from + i, [[c, 0.35]]])));
    expect(said(read('Хранить cyxo и тепло', 0.93, { 8: 0.5, 9: 0.5, 10: 0.5, 11: 0.5 }), read('Хранить сухо и тепло', 0.97), sight('Хранить сухо и тепло'), english)).toBe('Хранить сухо и тепло');
    const text = 'Хранить сухо    Keep dry';
    expect(said(read('Хранить cyxo    Keep dry', 0.93, { 8: 0.5, 9: 0.5, 10: 0.5, 11: 0.5 }), half('Хранить cyxo    Keep dry', 8, 'сухо'), sight(text), english)).toBe('Хранить сухо Keep dry');
  });

  it('букву, вместо которой Tesseract увидел похожую из другого письма, берёт у нейросети', () => {
    expect(said(read('Director S. У. Orlov', 0.93), read('Director S. V. Orlov'), sight('Director S. V. Orlov'), english)).toBe('Director S. V. Orlov');
    expect(said(read('Директор С. У. Орлов', 0.93), read('Директор С. У. Орлов'), sight('Директор С. У. Орлов'))).toBe('Директор С. У. Орлов');
    const code = read('РHВGК12345', 0.99, { 0: 0.53, 1: 0.53, 2: 0.79, 3: 0.97, 4: 0.85 }, { 0: [['P', 0.47]], 1: [['Н', 0.47]], 2: [['B', 0.2]], 4: [['K', 0.14]] });
    expect(said(read('РНВСК12345', 0.9), code, sight('PHBGK12345'))).toBe('PHBGK12345');
    const blood = read('CPБ 5,0 мг/л', 0.98, { 0: 0.52, 1: 0.56, 2: 0.81 }, { 0: [['С', 0.47]], 1: [['Р', 0.4]], 2: [['B', 0.17]] });
    expect(said(read('CPB 5,0 мг/л', 0.95), blood, sight('СРБ 5,0 мг/л'))).toBe('СРБ 5,0 мг/л');
    expect(said(read('СРВ 5,0 мг/л', 0.95), blood, sight('СРВ 5,0 мг/л'))).toBe('СРВ 5,0 мг/л');
    expect(said(read('в т.ч. HAC', 0.95), read('в т.ч. НДС', 0.97), sight('в т.ч. НДС'))).toBe('в т.ч. НДС');
  });

  it('оставляет в покое чужое слово посреди русской строки', () => {
    const text = 'модель LaserJet Pro';
    expect(said(read(text), read(text), sight(text))).toBe(text);
  });

  it('узнаёт заглавную букву по высоте', () => {
    expect(said(read('Стол 12 ШТ.', 0.95, { 8: 0.5, 9: 0.5 }), read('Стол 12 шT.', 0.9, { 9: 0.6 }), sight('Стол 12 шт.'))).toBe('Стол 12 шт.');
    expect(said(read('24 стол стол', 0.95, { 8: 0.5 }), read('24 стол стол', 0.95, { 8: 0.5 }), sight('24 стол Стол'))).toBe('24 стол Стол');
  });

  it('знак рубля ставит после цены, а инициал после номера в списке и букву, в которой все уверены, не трогает', () => {
    /** Нейросеть приняла знак под номером k за рубль наполовину */
    const torn = (text: string, k: number, real: string) => said(read(text, 0.9), read(text, 0.98, { [k]: 0.6 }, { [k]: [['₽', 0.28]] }), sight(real));
    for (const [text, k, real] of [['86 250 Р, в том', 7, '86 250 ₽, в том'], ['300 Р. Оплата', 4, '300 ₽. Оплата'], ['1 250,00 Р', 9, '1 250,00 ₽'], ['990 Р/мес', 4, '990 ₽/мес'], ['1. Р. Каримов', 3, '1. Р. Каримов'], ['12 Р. Назаров', 3, '12 Р. Назаров'], ['п. 5 Р. С. Орлов', 5, 'п. 5 Р. С. Орлов']] as const) {
      expect(torn(text, k, real), text).toBe(real);
      expect(said(read(text, 0.93), read(text, 0.98), sight(text)), text).toBe(text);
      expect(said(read(text, 0.93), null, sight(text)), text).toBe(text);
    }
  });

  it('рубль, в котором оба увидели букву, узнаёт по второй палочке', () => {
    for (const real of ['Аванс 300 ₽, остаток', 'Счёт 86 250 ₽, в том числе', 'Цена, ₽', 'Сумма (₽) всего', '990 ₽/мес']) {
      const text = real.replace('₽', 'Р');
      expect(said(read(text, 0.9), read(text, 0.98), sight(real)), real).toBe(real);
      expect(said(read(text, 0.9), read(text, 0.98), sight(text)), text).toBe(text);
    }
  });

  it('рост выбирает между заглавной и строчной, а не между двумя заглавными', () => {
    expect(said(read('CPB 5,0', 0.93), read('СРБ 5,0', 0.95), sight('СРБ 5,0'))).toBe('СРБ 5,0');
    expect(said(read('PHBCK12345', 0.9), read('PHBGK12345', 0.98), sight('PHBGK12345'), english)).toBe('PHBGK12345');
    expect(said(read('NJJ-3916', 0.88), read('NJJ-3916', 0.98, { 0: 0.76 }, { 0: [['№', 0.23]] }), sight('NJJ-3916'))).toBe('NJJ-3916');
    // И между двумя строчными: «е» не ниже и не выше, чем «с»
    expect(said(read('рсестр', 0.9), read('реестр', 0.98), sight('реестр'))).toBe('реестр');
  });

  it('пробел ставит, если он виден на полосе', () => {
    expect(said(read('172 200,00'), read('172200,00', 0.95).map((l, i) => ({ ...l, x0: l.x0 + (i > 2 ? 20 : 0), x1: l.x1 + (i > 2 ? 20 : 0) })), sight('172 200,00'))).toBe('172 200,00');
    // Tesseract увидел пробел там, где буквы стоят вплотную
    const tight = [...read('дого'), { c: ' ', p: 0.9, x0: 78, x1: 82 }, ...read('договор').slice(4)];
    expect(said(tight, read('договор'), sight('договор'))).toBe('договор');
  });

  it('на смазанном снимке буквы слиплись, просветов не видно, и пробелу хватает того, что его видят оба', () => {
    const text = 'СОГЛАШЕНИЕ О РАСТОРЖЕНИИ ДОГОВОРА';
    // Просвет остался только кое-где между буквами, а между словами его закрыла черта
    const glued = (n: number): Sight => ({ ...sight(text), gaps: sight(text).gaps.filter(([a, b], i) => b - a < 14 && i % n === 0) });
    expect(said(read(text), read(text), glued(3))).toBe(text);
    // Одному чтецу на таком снимке пробел может и показаться
    expect(said(read(text), read(text.replaceAll(' ', '')), glued(3))).not.toContain(' ');
    // А там, где буквы стоят раздельно, снимку веры больше: оба чтеца порой рвут слово посередине
    expect(said(read('дого вора'), read('дого вора'), { ...sight('дого вора'), gaps: sight('договорная').gaps })).toBe('договора');
  });

  it('пробел, который пропустили оба, ставит по просвету, если он такой же, как у соседних слов', () => {
    /** Обычный набор: между буквами 3 точки, между словами 11, а вокруг единицы чуть просторнее. lost — пробелы, которых не увидел никто. */
    const typed = (text: string, lost: number[], air = 11) => {
      const letters: Letter[] = [];
      const gaps: [number, number][] = [];
      let x = 2;
      [...text].forEach((c, i) => {
        const near = text[i - 1] ?? '';
        const step = !i || c === ' ' ? 0 : near === ' ' ? air : 3 + 3 * +(c === '1') + 3 * +(near === '1');
        if (c === ' ' && !lost.includes(i)) letters.push({ c, p: 0.95, x0: x, x1: x + air });
        if (c === ' ') return;
        if (step) gaps.push([x, x + step]);
        letters.push({ c, p: 0.95, x0: x + step, x1: x + step + 16 });
        x += step + 16;
      });
      const look = { gaps, top: new Uint8Array(x + 2).fill(255), bottom: new Uint8Array(x + 2), walls: [] };
      for (const l of letters) if (l.c !== ' ') {
        look.top.fill(l.c !== l.c.toLowerCase() || /\d/.test(l.c) ? 20 : 32, l.x0, l.x1);
        look.bottom.fill(60, l.x0, l.x1);
      }
      return said(letters, letters, look);
    };
    expect(typed('ИП Кравцов Илья Андреевич', [10])).toBe('ИП Кравцов Илья Андреевич');
    expect(typed('Бухгалтер Юсупова Д Ш', [17])).toBe('Бухгалтер Юсупова Д Ш');
    // Две единицы подряд стоят широко, но это одно число
    expect(typed('Счёт от 2011 года', [])).toBe('Счёт от 2011 года');
    // Сравнить не с чем: на одном просвете судить рано
    expect(typed('Кравцов Илья', [7])).toBe('КравцовИлья');
    // Слова здесь стоят просторно, и такой просвет между буквами ещё не пробел
    expect(typed('ИП Кравцов Илья Андреевич', [10], 20)).toBe('ИП Кравцов Илья Андреевич');
  });

  it('соседние ячейки таблицы не склеивает', () => {
    expect(said(read('1836'), read('1836'), sight('1836', [40]))).toBe('18 36');
  });

  it('грязь, в которой оба не уверены, выбрасывает', () => {
    expect(said(read('~;', 0.2), read('.', 0.4), sight('  '))).toBe('');
    expect(said([...read('итог'), { c: '|', p: 0.5, x0: 100, x1: 104 }], read('итог'), sight('итог  '))).toBe('итог');
  });

  it('знак, в котором Tesseract уверен, не пропадает, хотя нейросеть его не заметила', () => {
    for (const [text, missed, tongue] of [['ТОО «Береке»', '«', russian], ['Монитор 27", 2560 на 1440', '"', russian], ['C:\\Windows', '\\', english]] as const) {
      expect(said(read(text, 0.91), read(text, 0.97).filter((l) => l.c !== missed), sight(text), tongue), text).toBe(text);
    }
    // Кавычку, которая висит под верхом строки, с пятном не спутать, и хватит меньшей уверенности
    const net = read('{"id": 5}', 0.97).filter((_, i) => i !== 1);
    expect(said(read('{"id": 5}', 0.8), net, sight('{"id": 5}'), english)).toBe('{"id": 5}');
    expect(said(read('{"id": 5}', 0.8), net, sight('{.id": 5}'), english)).toBe('{id": 5}');
    // Пятно на листе он тоже читает, но так уверен в нём не бывает
    expect(said(read('Ед. \\', 0.95, { 4: 0.86 }), read('Ед.', 0.97), sight('Ед. \\'))).toBe('Ед.');
  });

  it('букву, которую разглядел один уверенный чтец, оставляет', () => {
    const gone = read('догвор').map((l, i) => ({ ...l, x0: l.x0 + (i > 2 ? 20 : 0), x1: l.x1 + (i > 2 ? 20 : 0) }));
    expect(said(gone, read('договор', 0.97), sight('договор'))).toBe('договор');
  });

  it('цифру, которую нейросеть проглотила, берёт у Tesseract', () => {
    /** Нейросеть пропустила знак k: из одинаковых соседей она часто видит только одного */
    const lost = (text: string, k: number, p: number) => said(read(text, p), read(text, 0.97).filter((_, i) => i !== k), sight(text));
    expect(lost('24 000,00', 4, 0.92)).toBe('24 000,00');
    expect(lost('019 111', 5, 0.91)).toBe('019 111');
    expect(lost('$531.00', 1, 0.91)).toBe('$531.00');
    // А в грязи рядом с числом он и сам не уверен
    expect(said(read('20235 г.', 0.96, { 4: 0.8 }), read('2023  г.', 0.97), sight('20235 г.'))).toBe('2023 г.');
  });

  it('там, где Tesseract увидел две буквы вместо одной, лишней не оставляет', () => {
    const torn = (text: string, k: number, two: string, p: number) =>
      read(text, p).flatMap((l, i) => (i === k ? [{ ...l, c: two[0], x1: l.x0 + 8 }, { ...l, c: two[1], x0: l.x0 + 8 }] : [l]));
    expect(said(torn('АЛТ 23', 1, 'JI', 0.93), read('АЛТ 23', 0.99), sight('АЛТ 23'))).toBe('АЛТ 23');
    expect(said(torn('47/2026-П', 8, '11', 0.89), read('47/2026-П', 0.96), sight('47/2026-П'))).toBe('47/2026-П');
    // Бывает и наоборот: две буквы слила в одну нейросеть
    expect(said(read('100 ft', 0.95), [...read('100 ', 0.97), { c: 'n', p: 0.97, x0: 90, x1: 110 }], sight('100 ft'), english)).toBe('100 ft');
  });

  it('без нейросети верит одному Tesseract, но письмо слова всё равно выправляет', () => {
    expect(said(read('Кaссовый чек'), null, sight('Кассовый чек'))).toBe('Кассовый чек');
  });

  it('там, куда нейросеть не смотрела, слово остаётся за Tesseract', () => {
    const text = 'Счёт на сумму';
    const tess = read('Счёт на сумну', 0.95, { 11: 0.4 });
    expect(blend(tess, read(text).slice(8), sight(text), russian, [[160, 260]]).map((w) => w.text).join(' ')).toBe(text);
    // Слово не рвётся там, где кончается то, что прочла нейросеть
    expect(blend(read('договор'), read('договор').slice(3), sight('договор'), russian, [[60, 140]]).map((w) => w.text)).toEqual(['договор']);
  });

  it('русское слово, прочитанное латинскими заглавными, возвращает в строчные', () => {
    expect(said(read('Дом 12 HEM', 0.95), read('Дом 12 нем', 0.95), sight('Дом 12 нем'))).toBe('Дом 12 нем');
  });

  it('хвостик у буквы не теряет: нейросеть его часто не видит', () => {
    const uzbek = { ...russian, letters: alphabet(['uzb_cyrl']) };
    expect(said(read('орқали', 0.9), read('оркали', 0.97), sight('орқали'), uzbek)).toBe('орқали');
    expect(said(read('маркали', 0.95), read('маркали', 0.97), sight('маркали'), uzbek)).toBe('маркали');
  });

  it('цифру среди цифр не меняет на похожую букву', () => {
    expect(said(read('КЗ80', 0.9), read('K380', 0.96, { 0: 0.75 }), sight('K380'), english)).toBe('K380');
    expect(said(read('За', 0.95), read('3а', 0.95, { 0: 0.76 }, { 0: [['З', 0.15]] }), sight('За'))).toBe('За');
  });

  it('точку от запятой отличает по росту и по низу', () => {
    expect(said(read('Итог 12,', 0.95, { 7: 0.8 }), read('Итог 12.', 0.95, { 7: 0.8 }), sight('Итог 12.'))).toBe('Итог 12.');
    expect(said(read('Итог 12,', 0.95, { 7: 0.8 }), read('Итог 12.', 0.95, { 7: 0.8 }), sight('Итог 12,'))).toBe('Итог 12,');
  });

  it('буквы без краски не берёт: так просвечивает оборот листа', () => {
    expect(said(read('итог  ', 0.95), read('итог во', 0.95), sight('итог   '))).toBe('итог');
  });

  it('знак рубля узнаёт после числа', () => {
    expect(said(read('5000 P', 0.91), read('5000 Р', 0.95, { 5: 0.88 }, { 5: [['₽', 0.07]] }), sight('5000 ₽'))).toBe('5000 ₽');
    expect(said(read('Кравцов И. Р.', 0.95), read('Кравцов И. Р.', 0.95), sight('Кравцов И. Р.'))).toBe('Кравцов И. Р.');
  });

  it('апостроф, который нейросеть пропустила, берёт у Tesseract', () => {
    const uzbek = { ...english, letters: alphabet(['uzb']) };
    const net = read('To lov', 0.99).filter((l) => l.c !== ' ');
    expect(said(read("To'lov", 0.86), net, sight("To'lov"), uzbek)).toBe('Toʻlov');
    // Уверенности мало, но краска висит под верхом строки
    expect(said(read("To'lov", 0.86, { 2: 0.45 }), net, sight("To'lov"), uzbek)).toBe('Toʻlov');
    expect(said(read("To'lov", 0.86, { 2: 0.45 }), net, sight('To lov'), uzbek)).not.toContain('ʻ');
  });

  it('хвостик, который потеряли оба, видит по краске', () => {
    const kazakh = { ...russian, letters: alphabet(['kaz']) };
    expect(said(read('кала туралы', 0.8), read('кала туралы', 0.97), sight('қала туралы'), kazakh)).toBe('қала туралы');
    expect(said(read('кала туралы', 0.8), read('кала туралы', 0.97), sight('кала туралы'), kazakh)).toBe('кала туралы');
  });

  it('у частей слова через дефис письмо своё', () => {
    expect(said(read('АР!-ключ', 0.69), read('API-ключ', 0.95, { 0: 0.84, 1: 0.82, 2: 0.36 }, { 0: [['А', 0.16]], 1: [['Р', 0.12]], 2: [['І', 0.24], ['l', 0.18]] }), sight('API-ключ'))).toBe('API-ключ');
  });

  it('русские заглавные, которые Tesseract принял за латинские, возвращает', () => {
    expect(said(read('5 Mb на диске', 0.95), read('5 МБ на диске', 0.95, { 2: 0.76 }), sight('5 МБ на диске'))).toBe('5 МБ на диске');
    expect(said(read('128-ОД', 0.89), read('128-Од', 0.98, { 4: 0.68, 5: 0.92 }, { 5: [['Д', 0.07]] }), sight('128-ОД'))).toBe('128-ОД');
  });

  it('знакомые сокращения узнаёт целиком', () => {
    expect(said(read('000 Ветер', 0.93), read('0ОО Ветер', 0.95, { 0: 0.83, 1: 0.59, 2: 0.49 }, { 0: [['О', 0.13]] }), sight('ООО Ветер'))).toBe('ООО Ветер');
    // И на листе, где больше латиницы: письмо у слова своё
    expect(said(read('000 Ветер', 0.93), read('0ОО Ветер', 0.95, { 0: 0.83, 1: 0.59, 2: 0.49 }, { 0: [['О', 0.13]] }), sight('ООО Ветер'), english)).toBe('ООО Ветер');
    expect(said(read('HHH 7701', 0.35), read('ИНH 7701', 0.95, { 0: 0.62, 1: 0.52, 2: 0.55 }, { 2: [['Н', 0.29]] }), sight('ИНН 7701'))).toBe('ИНН 7701');
    expect(said(read('3a каждый день', 0.95, { 0: 0.62, 1: 0.62 }), read('3а каждый день', 0.95, { 0: 0.78, 1: 0.5 }), sight('За каждый день'))).toBe('За каждый день');
    // После числа это цифры: «25 000»
    expect(said(read('25 000'), read('25 000'), sight('25 000'))).toBe('25 000');
  });

  it('знакомым сокращением слово не подменяет, если его буквы никто не назвал', () => {
    // Код бюджета, казахский номер вместо российского, заголовок заглавными
    for (const text of ['000 1 13 01994', 'ИИН 850101300123', 'ПЛАТА ЗА УСЛУГИ', 'ОБ УТВЕРЖДЕНИИ']) {
      expect(said(read(text, 0.93), null, sight(text)), text).toBe(text);
      expect(said(read(text, 0.9), read(text, 0.9), sight(text)), text).toBe(text);
    }
    // «Н» здесь лишь вторая догадка, а «ИИН» — такое же знакомое слово
    expect(said(read('ИИН 8501', 0.7), read('ИИН 8501', 0.95, { 0: 0.67, 1: 0.49, 2: 0.42 }, { 1: [['и', 0.26], ['Н', 0.05]] }), sight('ИИН 8501'))).toBe('ИИН 8501');
  });

  it('число из соседней ячейки к слову не относит', () => {
    const [tess, net] = [read('044525225 ВНК', 0.6), read('044525225 ВИК', 0.55, { 11: 0.41 }, { 10: [['Б', 0.3]], 11: [['Н', 0.2]] })];
    expect(said(tess, net, sight('044525225 БИК', [190]))).toBe('044525225 БИК');
  });

  it('цифру, под которой есть краска, не выбрасывает, если Tesseract поставил свою рамку мимо неё', () => {
    // В узкой графе таблицы рамки Tesseract уезжают на целую букву, и вместо «5» он видит в просвете «:»
    const tess = [{ c: ':', p: 0.68, x0: 5, x1: 20 }, ...read('  ,2').slice(2).map((l) => ({ ...l, x0: l.x0 + 20, x1: l.x1 + 20 }))];
    expect(said(tess, read('  5,2', 1).slice(2), sight('  5,2'))).toBe('5,2');
    // А если пусто под обоими, там и правда ничего нет
    expect(said([{ c: ':', p: 0.68, x0: 5, x1: 20 }, ...read('  12').slice(2)], [{ c: '5', p: 1, x0: 8, x1: 24 }, ...read('  12').slice(2)], sight('  12'))).toBe('12');
  });

  it('узбекские апострофы и номер пишет как положено', () => {
    const uzbek = { ...english, letters: alphabet(['uzb']) };
    expect(said(read('To`lov G*ani', 0.86), read('To lov G ani', 0.99).filter((l) => l.c !== ' '), sight("To'lov G'ani"), uzbek)).toBe('Toʻlov Gʻani');
    expect(said(read('Ne 14 don`t'), read('Nº 14 don', 0.98, { 1: 0.62 }, { 0: [['№', 0.02]] }), sight("№о 14 don't"), uzbek)).toBe('№ 14 donʼt');
    expect(said(read('don`t'), read("don't"), sight("don't"), { ...english, letters: alphabet(['eng']) })).toBe("don't");
  });

  it('знак номера ставит перед числом, а не вместо буквы «N»', () => {
    /** Нейросеть уверена в «№», Tesseract — в «N» */
    const seen = (text: string, p: number) => said(read(text, 0.89), read(text.replace(/N/, '№'), 0.97, { [text.indexOf('N')]: p }, { [text.indexOf('N')]: [['N', 0.97 - p]] }), sight(text));
    expect(seen('NJJ-3916', 0.74)).toBe('NJJ-3916');
    expect(seen('12 N*m', 0.96)).toBe('12 N*m');
    expect(seen('N3916', 0.74)).toBe('№3916');
    for (const text of ['№ 5 от', '№5', '№АБ-12']) expect(said(read(text), read(text), sight(text)), text).toBe(text);
    // «No.» с точкой — английское сокращение, а не знак, который прочли двумя буквами
    expect(said(read('No. 5', 0.95), read('No. 5', 0.97, { 0: 0.8 }, { 0: [['№', 0.15]] }), sight('No. 5'), english)).toBe('No. 5');
  });

  it('степень узнаёт по месту над строкой, даже если оба прочли обычную цифру', () => {
    const both = (heard: string, real: string) => said(read(heard, 0.9), read(heard, 0.98), sight(real));
    expect(both('25 м3 и 100 м2', '25 м³ и 100 м²')).toBe('25 м³ и 100 м²');
    expect(both('25 м3 и 100 м2', '25 м3 и 100 м2')).toBe('25 м3 и 100 м2');
    // Последняя цифра числа на кривой строке тоже бывает приподнята
    expect(both('итог 362', 'итог 36²')).toBe('итог 362');
  });

  it('широкий круг ростом с цифру считает буквой «О», а не нулём', () => {
    /** Круг в конце формулы бывает разной ширины, остальные знаки — по 20 точек */
    const formula = (round: number) => {
      const letters = [...'CO2H2O'].map((c, i) => ({ c, p: 0.9, x0: 2 + i * 24, x1: 22 + i * 24 + (i === 5 ? round - 20 : 0) }));
      const [top, bottom] = [new Uint8Array(180).fill(255), new Uint8Array(180)];
      for (const l of letters) { top.fill(20, l.x0, l.x1); bottom.fill(60, l.x0, l.x1); }
      const gaps = letters.slice(1).map((l): [number, number] => [l.x0 - 4, l.x0]);
      return said(letters.map((l, i) => (i === 5 ? { ...l, c: 'О', p: 0.7 } : l)), letters.map((l, i) => (i === 5 ? { ...l, c: '0', p: 0.93, also: [['O', 0.06]] } : l)), { gaps: [...gaps, [122 + round, 180]], top, bottom, walls: [] }, english);
    };
    expect(formula(34)).toBe('CO2H2O');
    expect(formula(25)).toBe('CO2H20');
  });

  it('звёздочка между латинскими буквами остаётся умножением', () => {
    const uzbek = { ...english, letters: alphabet(['uzb']) };
    for (const text of ['5 kW*h', 'F = m*a', 'S = a*b + c*d']) for (const tongue of [english, uzbek]) expect(said(read(text), read(text), sight(text), tongue), text).toBe(text);
    // А узбекское «Gʻ» Tesseract и правда читает со звёздочкой
    expect(said(read('G*ani'), null, sight("G'ani"), uzbek)).toBe('Gʻani');
    expect(said(read('ma`lumot'), null, sight("ma'lumot"), uzbek)).toBe('maʼlumot');
  });

  it('фунты после числа — это «lb», а не «Ib»', () => {
    expect(said(read('5 Ib'), read('5 Ib'), sight('5 lb'), english)).toBe('5 lb');
  });

  it('разряды суммы разделяет, если просвет стоит на своём месте', () => {
    const at = (text: string, shift: number, from: number) => {
      const move = (x: number) => x + (x >= from * 20 ? shift : 0);
      const look = sight(text);
      const [top, bottom] = [new Uint8Array(look.top.length + shift).fill(255), new Uint8Array(look.top.length + shift)];
      look.top.forEach((v, x) => { top[move(x)] = v; bottom[move(x)] = look.bottom[x]; });
      const gaps = look.gaps.map(([a, b]): [number, number] => [a >= from * 20 ? a + shift : a, move(b)]);
      const letters = read(text).map((l) => ({ ...l, x0: move(l.x0), x1: move(l.x1) }));
      return said(letters, letters, { ...look, top, bottom, gaps });
    };
    expect(at('1723,98', 8, 1)).toBe('1 723,98');
    expect(at('24000,00', 8, 2)).toBe('24 000,00');
    expect(at('1723,98', 8, 2)).toBe('1723,98');
    expect(at('044525225', 0, 0)).toBe('044525225');
  });

  it('чужую букву не берёт, если в выбранных языках её нет', () => {
    expect(said(read('Total', 0.6), read('Tótal', 0.9, { 1: 0.62 }, { 1: [['o', 0.33]] }), sight('Total'), { ...english, letters: alphabet(['eng']) })).toBe('Total');
    expect(said(read('cuó', 0.6), read('cuó', 0.9), sight('cuó'), { ...english, letters: alphabet(['spa']) })).toBe('cuó');
  });
});

describe('Буквы языков', () => {
  it('знает письмо языка', () => {
    expect(['rus', 'uzb_cyrl', 'uzb', 'deu', 'jpn', 'vie'].map(scriptOf)).toEqual(['cyrillic', 'cyrillic', 'latin', 'latin', '', '']);
    expect(alphabet(['kaz']).has('қ')).toBe(true);
    expect(alphabet(['rus']).has('қ')).toBe(false);
  });
});
