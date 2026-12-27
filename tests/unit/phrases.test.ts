import { describe, expect, it } from 'vitest';
import { LABELS } from '@/core/labels';
import { Phrases } from '@/core/phrases';

const ru = new Phrases('en', 'ru', ['The garden belongs to everyone.', 'Riverside Garden Rules']);
const en = new Phrases('ru', 'en', []);

describe('короткие надписи', () => {
  it('переводятся по словарику, с тем же регистром и знаками', () => {
    expect(ru.known('Seal')).toBe('М.П.');
    expect(ru.known('Total:')).toBe('Итого:');
    expect(ru.known('SIGNATURE')).toBe('ПОДПИСЬ');
    expect(ru.known('No.')).toBe('№');
    expect(ru.known('No')).toBe('Нет');
    expect(en.known('М.П.')).toBe('Seal');
    expect(en.known('(подпись)')).toBe('(signature)');
    expect(en.known('ИНН')).toBe('TIN');
    expect(en.known('Счёт')).toBe('Invoice');
    expect(ru.known('The seal is broken')).toBeNull();
  });
});

describe('подготовка', () => {
  it('раскрывает сокращения и оставляет точку в конце предложения', () => {
    expect(en.before('г. Тверь, ул. Лесная, д. 5, кв. 12')).toBe('Тверь, улица Лесная, дом 5, квартира 12');
    expect(en.before('Цена 100 руб. Оплата до 24 декабря 2026 г.')).toBe('Цена 100 рублей. Оплата до 24 декабря 2026 года');
    expect(en.before('в соответствии с п. 3 и ст. 15')).toBe('в соответствии с пункт 3 и статья 15');
  });
  it('английский заголовок пишет строчными, а имена не трогает', () => {
    expect(ru.before('Supply Agreement No. 18')).toBe('Supply agreement № 18');
    expect(ru.before('Riverside Garden Handbook')).toBe('Riverside garden handbook');
    expect(ru.before('Letter To John Miller')).toBe('Letter to John Miller');
    expect(ru.before('Grace Linden')).toBe('Grace Linden');
    expect(ru.before('We met John Miller in Paris.')).toBe('We met John Miller in Paris.');
    expect(ru.before('<span i="1">Terms And</span> Conditions')).toBe('<span i="1">Terms and</span> conditions');
  });
});

describe('правка после перевода', () => {
  it('номер, квадратные метры, регистр и точка', () => {
    expect(ru.after('Supply agreement № 18', 'Соглашение о поставках No 18')).toBe('Соглашение о поставках № 18');
    expect(ru.after('A4 paper, 80 g/m²', 'бумага А4, 80 г/м2')).toBe('Бумага А4, 80 г/м²');
    expect(en.after('Договор № 18', 'Contract No 18.')).toBe('Contract No. 18');
    expect(ru.after('Address:', 'Адрес')).toBe('Адрес:');
    expect(en.after('дом 5', 'House 5')).toBe('house 5');
  });
  it('месяц в русской дате пишется с маленькой буквы, а улица и праздник — как были', () => {
    expect(ru.after('Saturday, 16 January 2027', 'Суббота, 16 Января 2027')).toBe('Суббота, 16 января 2027');
    expect(ru.after('5 May 2027', '5 Мая 2027 года')).toBe('5 мая 2027 года');
    expect(ru.after('1 May Street', 'Улица 1 Мая')).toBe('Улица 1 Мая');
  });
  it('английская подпись не превращается в заголовок газеты', () => {
    expect(en.after('Как делают водяные знаки', 'How Watermarks Are Made')).toBe('How watermarks are made');
    expect(en.after('Экзамен по английскому языку в мае', 'English Exam in May')).toBe('English exam in May');
    expect(en.after('Договор с Анной Петровой', 'Contract With Anna Petrova')).toBe('Contract With Anna Petrova');
    expect(en.after('СМЕТА РАСХОДОВ', 'COST ESTIMATE')).toBe('COST ESTIMATE');
  });
  it('возвращает потерянные цифры', () => {
    const src = 'Расчётный счёт 40702810900000001234 в банке';
    const out = 'Checking account 4070281090000001234 in the bank';
    expect(en.lost(src, out)).toEqual(['40702810900000001234']);
    expect(en.lost(src, en.after(src, out))).toEqual([]);
    expect(en.after(src, out)).toContain('40702810900000001234');
  });
  it('другую запись того же числа ошибкой не считает', () => {
    expect(ru.lost('The total is $1,250.00 or 0.1%', 'Итого 1250,00 доллара или 0,1%')).toEqual([]);
    expect(ru.lost('Pay in 5 days', 'Оплатите в течение пяти дней')).toEqual([]);
    expect(ru.lost('Pay in 5 days', 'Оплатите в течение 6 дней')).toEqual(['5']);
  });
  it('коды и адреса берёт под защиту', () => {
    const src = 'IBAN GB29 NWBK 6016 1331 9268 19';
    const lost = ru.lost(src, 'ИБАН ГБ29 НВБК 6016 1331 9268 19');
    expect(lost).toEqual(['GB29 NWBK 6016 1331 9268 19']);
    expect(ru.guard(src, lost)).toBe('IBAN <code>GB29 NWBK 6016 1331 9268 19</code>');
    expect(ru.after('Write to a@b.com before Friday', 'Написать на  <code>a@b.com</code>До пятницы')).toBe('Написать на <code>a@b.com</code> до пятницы');
  });
});

describe('знак номера', () => {
  const says = (from: string, to: string, src: string, out: string) => {
    const p = new Phrases(from, to, [src]);
    return p.known(src) ?? p.after(p.before(src), out, src);
  };
  it('в каждом языке свой, что бы ни напечатал переводчик', () => {
    const src = 'Supply agreement No. 18';
    for (const [to, out, want] of [
      ['es', 'Acuerdo de suministro n.o 18', 'Acuerdo de suministro n.º 18'], ['de', 'Liefervertrag Nr 18', 'Liefervertrag Nr. 18'],
      ['fr', 'Accord de fourniture no 18', 'Accord de fourniture n° 18'], ['it', 'Accordo di fornitura n. 18', 'Accordo di fornitura n. 18'],
      ['pt', 'Acordo de fornecimento não. 18', 'Acordo de fornecimento n.º 18'], ['pl', 'Umowa dostawy nie. 18', 'Umowa dostawy nr 18'],
      ['uk', 'Договір поставки No 18', 'Договір поставки № 18'], ['nl', 'Leveringsovereenkomst nr 18', 'Leveringsovereenkomst nr. 18'],
      ['ro', 'Acord de furnizare nr 18', 'Acord de furnizare nr. 18'], ['tr', 'Tedarik sözleşmesi Hayır. 18', 'Tedarik sözleşmesi No. 18'],
      ['vi', 'Thỏa thuận cung cấp Không. 18', 'Thỏa thuận cung cấp số 18'], ['id', 'Perjanjian pasokan No 18', 'Perjanjian pasokan No. 18'], ['ru', 'Соглашение о поставках No 18', 'Соглашение о поставках № 18'],
      ['be', 'Дагавор пастаўкі No 18', 'Дагавор пастаўкі № 18'], ['bg', 'Договор за доставка номер 18', 'Договор за доставка № 18'], ['sr', 'Уговор о снабдевању број 18', 'Уговор о снабдевању бр. 18'],
      ['bs', 'Ugovor o snabdijevanju broj 18', 'Ugovor o snabdijevanju br. 18'], ['hr', 'Ugovor o opskrbi br 18', 'Ugovor o opskrbi br. 18'], ['sl', 'Pogodba o dobavi številka 18', 'Pogodba o dobavi št. 18'],
      ['cs', 'Smlouva o dodávkách číslo 18', 'Smlouva o dodávkách č. 18'], ['sk', 'Zmluva o dodávkach číslo 18', 'Zmluva o dodávkach č. 18'], ['lt', 'Tiekimo sutartis Nr 18', 'Tiekimo sutartis Nr. 18'],
      ['lv', 'Piegādes līgums Nr 18', 'Piegādes līgums Nr. 18'], ['da', 'Leveringsaftale Nr 18', 'Leveringsaftale nr. 18'], ['nb', 'Leveringsavtale nummer 18', 'Leveringsavtale nr. 18'],
      ['sv', 'Leveransavtal nr. 18', 'Leveransavtal nr 18'], ['is', 'Samningur um afhendingu nr 18', 'Samningur um afhendingu nr. 18'], ['fi', 'Toimitussopimus No 18', 'Toimitussopimus nro 18'],
      ['et', 'Tarneleping Nr. 18', 'Tarneleping nr 18'], ['ca', 'Acord de subministrament No 18', 'Acord de subministrament núm. 18'], ['gl', 'Acordo de subministración no 18', 'Acordo de subministración n.º 18'],
      ['sq', 'Marrëveshja e furnizimit Nr 18', 'Marrëveshja e furnizimit nr. 18'], ['el', 'Συμφωνία προμήθειας αριθμός 18', 'Συμφωνία προμήθειας αριθ. 18'], ['az', 'Təchizat müqaviləsi No 18', 'Təchizat müqaviləsi № 18'],
      ['af', 'Verskaffingsooreenkoms No 18', 'Verskaffingsooreenkoms nr. 18'], ['ms', 'Perjanjian Bekalan Tiada 18', 'Perjanjian Bekalan No. 18'], ['tl', 'Kasunduan sa Suplay Walang 18', 'Kasunduan sa Suplay Blg. 18'],
      // Здесь номер стоит перед словом, и переводчик ставит его сам
      ['hu', '18. számú szállítási szerződés', '18. számú szállítási szerződés'], ['eu', '18 zenbakiko hornidura-hitzarmena', '18 zenbakiko hornidura-hitzarmena'],
    ] as const) expect(says('en', to, src, out), to).toBe(want);
  });
  it('переводчик видит «№», а не «No.», которое он читает как «нет»', () => {
    const pl = new Phrases('en', 'pl', []);
    expect(pl.before('Contract No. 18')).toBe('Contract № 18');
    expect(pl.before('contract no. A-18')).toBe('contract № A-18');
    expect(pl.before('<b>Contract No.</b> 18')).toBe('<b>Contract №</b> 18');
    expect(pl.before('Clauses Nos. 3 and 4')).toBe('Clauses № 3 and 4');
    expect(pl.before('No. 5 is missing')).toBe('Number 5 is missing');
    expect(pl.before('Invoice No.')).toBe('Invoice number');
    expect(pl.before('Passport No.:')).toBe('Passport number:');
    expect(pl.before('No. of pages')).toBe('Number of pages');
  });
  it('«to Contract» переводчик принимает за глагол «заключить договор», поэтому получает его с артиклем', () => {
    const af = new Phrases('en', 'af', []);
    expect(af.before('Annex No. 1 to Contract No. 18')).toBe('Annex № 1 to the contract № 18');
    expect(af.before('This is Annex No. 1 to Contract No. 18.')).toBe('This is Annex № 1 to the Contract № 18.');
    expect(af.before('ANNEX No. 1 TO CONTRACT No. 18')).toBe('Annex № 1 to the contract № 18');
    expect(af.before('Payment according to supply agreement No. 7')).toBe('Payment according to the supply agreement № 7');
    for (const s of ['We want to order № 5', 'Annex № 1 to the contract № 18', 'From page № 5 to № 8']) expect(af.before(s)).toBe(s);
  });
  it('по-турецки и по-азербайджански номер теряет своё слово, пока вместо знака не стоит «numbered»', () => {
    const [tr, az] = ['tr', 'az'].map((l) => new Phrases('en', l, []));
    expect(tr.before('Contract No. 18 dated May 5, 2026')).toBe('Contract numbered 18 dated 5 May 2026');
    expect(tr.before('Invoice No. 18 is paid')).toBe('Invoice numbered 18 is paid');
    for (const x of [tr, az]) expect(x.before('Annex No. 1 to Contract No. 18')).toBe('Annex numbered 1 to the Contract numbered 18');
    expect(az.before('See clause 4 of Contract No. AB-118.')).toBe('See clause 4 of Contract numbered AB-118.');
    for (const x of [tr, az]) expect(x.before('Order No. 12')).toBe('Order № 12');
  });
  it('перед кодом, который переводчику велено не трогать, остаётся пробел', () => {
    const uk = new Phrases('en', 'uk', []);
    expect(uk.after('Contract № <code>AB-118</code>', 'Договір No <code>AB-118</code>')).toBe('Договір № <code>AB-118</code>');
    expect(uk.after('<b>Contract №</b> 18', '<b>Договір No</b> 18')).toBe('<b>Договір №</b> 18');
    expect(uk.after('See <code>AB-118</code>.', 'Див. <code>AB-118</code>..')).toBe('Див. <code>AB-118</code>.');
  });
  it('настоящее «нет» остаётся на месте', () => {
    const pl = new Phrases('en', 'pl', []);
    for (const s of ['No, thank you.', 'The answer is no. 18 people came.', 'There are no 18th century books.', 'No one came.']) expect(pl.before(s)).toBe(s);
    expect(pl.after('No, thank you.', 'Nie, dziękuję.')).toBe('Nie, dziękuję.');
    expect(new Phrases('en', 'tr', []).after('No, thank you.', '- Hayır, teşekkür ederim.')).toBe('Hayır, teşekkür ederim.');
  });
  it('одинокий номер и надпись большими буквами', () => {
    expect(new Phrases('en', 'de', []).known('No. 18/2026')).toBe('Nr. 18/2026');
    expect(new Phrases('en', 'ru', []).known('No. 18')).toBe('№ 18');
    expect(new Phrases('ru', 'en', []).known('№ 18')).toBe('No. 18');
    expect(new Phrases('en', 'fi', []).known('No. 18')).toBe('Nro 18');
    expect(new Phrases('en', 'hu', []).known('No. 18')).toBe('18. sz.');
    expect(says('en', 'pl', 'SUPPLY AGREEMENT No. 18', 'Umowa dostawy nr 18')).toBe('UMOWA DOSTAWY NR 18');
  });
  it('в русском документе', () => {
    expect(en.before('Закон N 44-ФЗ')).toBe('Закон № 44-ФЗ');
    expect(en.before('№ договора')).toBe('Номер договора');
    expect(en.after('Паспорт №', 'Passport No')).toBe('Passport No.');
    expect(en.before('Счёт № 1042 от 5 мая')).toBe('Счёт-фактура № 1042 от 5 мая');
    expect(en.before('Оплата по счёту № 15')).toBe('Оплата по счёту-фактуре № 15');
    for (const s of ['Расчётный счёт № 40702', 'Счёт № 40702810500000001234', 'Открыт счёт № 15 в банке']) expect(en.before(s)).toBe(s);
  });
});

describe('даты', () => {
  it('переводчик получает их в порядке «число месяц год», иначе «May 5, 2026» так и остаётся по-английски: «maj 5, 2026»', () => {
    const sv = new Phrases('en', 'sv', []);
    expect(sv.before('Signed on May 5, 2026 in London')).toBe('Signed on 5 May 2026 in London');
    expect(sv.before('September 21st, 2026')).toBe('21 September 2026');
    expect(sv.before('Dec. 3, 2025')).toBe('3 December 2025');
    for (const s of ['On May 5 we met', 'March 2026', 'May 2026, 5 people']) expect(sv.before(s)).toBe(s);
  });
  it('месяц пишется с маленькой буквы там, где так принято', () => {
    const says = (to: string, out: string) => new Phrases('en', to, []).after('7 May 2026', out);
    expect(says('sq', '7 Maj 2026')).toBe('7 maj 2026');
    expect(says('az', '7 May 2026')).toBe('7 may 2026');
    expect(says('bs', '7. Maj 2026. Godine')).toBe('7. maj 2026. godine');
    expect(says('bg', '12 Октомври 2026')).toBe('12 октомври 2026');
    expect(says('af', '7 Mei 2026')).toBe('7 Mei 2026');
    expect(says('el', '7 Μαΐου 2026')).toBe('7 Μαΐου 2026');
  });
  it('точка в конце даты остаётся там, где без неё не пишут', () => {
    const ends = (to: string, out: string) => new Phrases('en', to, []).after('5 May 2026', out);
    expect(ends('hr', '5. svibnja 2026.')).toBe('5. svibnja 2026.');
    expect(ends('sr', '5. маја 2026.')).toBe('5. маја 2026.');
    expect(ends('hu', '2026. május 5.')).toBe('2026. május 5.');
    expect(ends('lt', '2026 m. gegužės 5 d.')).toBe('2026 m. gegužės 5 d.');
    expect(ends('bg', '5 май 2026 г.')).toBe('5 май 2026 г.');
    expect(ends('cs', '5. května 2026.')).toBe('5. května 2026');
    // «Рисунок 3» — не дата
    expect(new Phrases('en', 'hr', []).after('Figure 3', 'Slika 3.')).toBe('Slika 3');
    expect(new Phrases('en', 'lt', []).after('Figure 3', '3 pav.')).toBe('3 pav.');
  });
});

describe('подписи в документах', () => {
  it('есть на всех языках, на которые программа переводит', () => {
    const said = (to: string, s: string) => new Phrases('en', to, []).known(s);
    expect(['es', 'de', 'fr', 'it', 'pt', 'pl', 'uk', 'nl', 'ro', 'tr', 'vi', 'id'].map((l) => said(l, 'Seal'))).toEqual(['Sello', 'Siegel', 'Cachet', 'Timbro', 'Carimbo', 'Pieczęć', 'М.П.', 'Stempel', 'Ștampila', 'Mühür', 'Đóng dấu', 'Stempel']);
    expect(said('de', 'VAT')).toBe('MwSt.');
    expect(said('de', 'Total:')).toBe('Gesamt:');
    expect(said('es', 'BILL TO')).toBe('FACTURAR A');
    // Заглавная «i» по-турецки с точкой
    expect(said('tr', 'DATE OF ISSUE')).toBe('VERİLİŞ TARİHİ');
    expect(said('az', 'SIGNATURE')).toBe('İMZA');
    // А в греческом у заглавных букв нет ударений
    expect(said('el', 'INVOICE')).toBe('ΤΙΜΟΛΟΓΙΟ');
    expect(['be', 'bg', 'sr', 'bs', 'hr', 'sl', 'cs', 'sk', 'lt', 'lv', 'da', 'nb', 'sv', 'is', 'fi', 'et', 'ca', 'gl', 'eu', 'sq', 'el', 'hu', 'az', 'af', 'ms', 'tl'].map((l) => said(l, 'Bill to'))).toEqual([
      'Плацельшчык', 'Платец', 'Платилац', 'Platilac', 'Platitelj', 'Plačnik', 'Fakturační adresa', 'Fakturačná adresa', 'Mokėtojas', 'Maksātājs', 'Faktureres til', 'Faktureres til', 'Faktureras till', 'Greiðandi', 'Laskutusosoite', 'Maksja',
      'Facturar a', 'Facturar a', 'Ordaintzailea', 'Paguesi', 'Χρέωση σε', 'Számlázási cím', 'Ödəyici', 'Faktureer aan', 'Bil kepada', 'Sisingilin',
    ]);
  });
  it('у каждой надписи есть перевод на каждый язык, с которым переводчик ошибается', () => {
    const more = LABELS[0].to;
    expect(Object.keys(more)).toHaveLength(39);
    for (const { en, to } of LABELS) for (const l of ['be', 'lt', 'da', 'ca', 'tl']) expect(to[l], `${en[0]} ${l}`).toBeTruthy();
  });
  it('номер страницы, который переводчик оставляет в английском порядке', () => {
    const said = (to: string, s: string) => new Phrases('en', to, []).known(s);
    expect(said('hu', 'Page 5')).toBe('5. oldal');
    expect(said('hu', 'Page 5 of 12')).toBe('5. oldal, összesen 12');
    expect(said('et', 'Page 5 of 12')).toBe('Lehekülg 5 / 12');
    expect(said('az', 'PAGE 5 OF 12')).toBe('SƏHİFƏ 5 / 12');
    expect(said('de', 'Page 5 of 12')).toBe(null);
  });
  it('в таблице нет пустых и лишних строк', () => {
    const seen = new Set<string>();
    for (const { en, to } of LABELS) {
      for (const s of en) {
        expect(seen.has(s.toLowerCase()), s).toBe(false);
        seen.add(s.toLowerCase());
      }
      for (const [lang, s] of Object.entries(to)) expect(s.trim(), `${en[0]} ${lang}`).toBe(s);
      expect(Object.values(to).every(Boolean), en[0]).toBe(true);
    }
  });
});

describe('название фирмы', () => {
  const de = new Phrases('en', 'de', ['The garden is open every day of the year.']);
  it('остаётся как есть', () => {
    for (const s of ['Riverside Garden Ltd', 'Green Valley Foods LLC', 'Smith &amp; Sons Inc.', 'RIVERSIDE GARDEN LTD', 'Blue Mountain Trading Co.']) expect(de.known(s), s).toBe(s);
    expect(new Phrases('de', 'en', []).known('Müller Gartenbau GmbH')).toBe('Müller Gartenbau GmbH');
    expect(de.before('Agreement Between Riverside Garden Ltd And Green Valley Foods LLC')).toBe('Agreement between Riverside Garden Ltd and Green Valley Foods LLC');
  });
  it('обычную надпись за название не принимает', () => {
    for (const s of ['Garden Rules', 'Limited Liability Company', 'The Company', 'Same As Above', 'Corporate Policy']) expect(de.known(s), s).toBeNull();
    expect(de.before('Riverside Garden Handbook')).toBe('Riverside garden handbook');
  });
});

describe('надпись большими буквами', () => {
  it('переводится обычными, а печатается снова большими', () => {
    const de = new Phrases('en', 'de', []);
    expect(de.before('GENERAL TERMS AND CONDITIONS')).toBe('General terms and conditions');
    expect(de.after('General terms and conditions', 'Allgemeine Geschäftsbedingungen', 'GENERAL TERMS AND CONDITIONS')).toBe('ALLGEMEINE GESCHÄFTSBEDINGUNGEN');
    // Коды и сокращения не трогаем
    expect(de.before('IBAN GB29 NWBK 6016 1331 9268 19')).toBe('IBAN GB29 NWBK 6016 1331 9268 19');
    expect(de.before('VAT INVOICE')).toBe('VAT invoice');
    expect(de.after('Terms &amp; conditions', 'Bedingungen &amp; mehr', 'TERMS &amp; CONDITIONS')).toBe('BEDINGUNGEN &amp; MEHR');
  });
});
