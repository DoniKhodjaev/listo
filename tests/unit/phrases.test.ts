import { describe, expect, it } from 'vitest';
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
