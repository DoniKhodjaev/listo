/**
 * Подготовка текста к переводу и правка после него.
 * Модель переводит предложения хорошо, а короткие надписи, сокращения и длинные номера портит:
 * «Seal» у неё «тюлень», «No. 18» — «нет. 18», а в номере счёта может пропасть ноль.
 */

/** Надписи, у которых в документе одно значение. Первое английское слово идёт в обратный перевод. */
const PAIRS = `
seal|М.П.
stamp|Печать
signature|Подпись
signatures|Подписи
signed|Подписано
signed by|Подписал
date|Дата
date of birth|Дата рождения
place of birth|Место рождения
date of issue|Дата выдачи
issued by|Кем выдан
valid until|Действителен до
full name|Ф. И. О.
surname, first name, middle name|Фамилия, имя, отчество
first name|Имя
last name/surname|Фамилия
middle name|Отчество
address|Адрес
registered address|Адрес регистрации
phone|Телефон
tel.|Тел.
mobile|Мобильный телефон
fax|Факс
email/e-mail|Эл. почта
website|Сайт
page|Страница
total|Итого
grand total|Всего
subtotal|Промежуточный итог
amount|Сумма
quantity|Количество
qty/qty.|Кол-во
price|Цена
unit price|Цена за единицу
unit|Ед. изм.
item/item name|Наименование
description|Описание
discount|Скидка
tax|Налог
vat|НДС
invoice|Счёт
due date|Срок оплаты
bill to|Плательщик
ship to|Получатель
supplier|Поставщик
buyer|Покупатель
seller|Продавец
customer|Заказчик
client|Клиент
contractor|Исполнитель
tenant|Арендатор
landlord|Арендодатель
borrower|Заёмщик
lender|Займодавец
employer|Работодатель
employee|Работник
director|Директор
general director|Генеральный директор
chief accountant|Главный бухгалтер
position|Должность
department|Отдел
company|Компания
contents/table of contents|Содержание
how to get there/how to find us|Как добраться
chapter|Глава
section|Раздел
appendix/annex|Приложение
figure|Рисунок
note|Примечание
notes|Примечания
yes|Да
no|Нет
approved|Утверждаю
agreed|Согласовано
draft|Черновик
sample|Образец
copy|Копия
original|Оригинал
confidential|Конфиденциально
urgent|Срочно
paid|Оплачено
to|Кому
from|От кого
subject|Тема
nationality/citizenship|Гражданство
sex|Пол
male|Мужской
female|Женский
country|Страна
city|Город
street|Улица
postcode/zip code/zip|Почтовый индекс
passport|Паспорт
bank details|Банковские реквизиты
account number/account no.|Номер счёта
liability|Ответственность
delivery|Доставка
warranty|Гарантия
no.|№
`;

const EXTRA_RU_EN: Record<string, string> = {
  'печать': 'Seal', 'подпись, печать': 'Signature, seal', 'расшифровка подписи': 'Printed name', 'фио': 'Full name', 'ф.и.о.': 'Full name', 'ф. и. о': 'Full name', 'фамилия, имя, отчество': 'Full name',
  'кому выдан': 'Issued to', 'код подразделения': 'Issuing authority code', 'серия': 'Series', 'номер': 'Number', '№ п/п': 'No.', '№': 'No.', 'п/п': 'No.', 'наименование товара': 'Item', 'ед.': 'Unit',
  'инн': 'TIN', 'кпп': 'KPP', 'огрн': 'OGRN', 'огрнип': 'OGRNIP', 'бик': 'BIC', 'р/с': 'Account No.', 'к/с': 'Correspondent account', 'расчётный счёт': 'Account number', 'расчетный счет': 'Account number', 'корреспондентский счёт': 'Correspondent account',
  'реквизиты': 'Bank details', 'реквизиты сторон': 'Details of the parties', 'счет': 'Invoice', 'оглавление': 'Contents', 'утверждено': 'Approved', 'заемщик': 'Borrower', 'подрядчик': 'Contractor', 'всего к оплате': 'Total due', 'в том числе ндс': 'Including VAT', 'без ндс': 'Excluding VAT',
  'договор': 'Agreement', 'приказ': 'Order', 'акт': 'Certificate', 'акт выполненных работ': 'Certificate of completion', 'доверенность': 'Power of attorney', 'справка': 'Certificate', 'заявление': 'Application', 'накладная': 'Delivery note',
};

const tidy = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
const EN_RU = new Map<string, string>();
const RU_EN = new Map<string, string>();
for (const row of PAIRS.trim().split('\n')) {
  const [en, ru] = row.split('|');
  const list = en.split('/');
  for (const x of list) EN_RU.set(tidy(x), ru);
  RU_EN.set(tidy(ru), list[0][0].toUpperCase() + list[0].slice(1));
}
RU_EN.set('ндс', 'VAT');
for (const [ru, en] of Object.entries(EXTRA_RU_EN)) RU_EN.set(tidy(ru), en);

const LATIN: Record<string, string> = {
  А: 'A', Б: 'B', В: 'V', Г: 'G', Д: 'D', Е: 'E', Ё: 'E', Ж: 'Zh', З: 'Z', И: 'I', Й: 'Y', К: 'K', Л: 'L', М: 'M', Н: 'N', О: 'O', П: 'P', Р: 'R', С: 'S', Т: 'T', У: 'U', Ф: 'F', Х: 'Kh', Ц: 'Ts', Ч: 'Ch', Ш: 'Sh', Щ: 'Shch', Э: 'E', Ю: 'Yu', Я: 'Ya',
};
/** Инициалы переводчик путает: русскую С принимает за латинскую */
const initials = (s: string) => s.replace(/(?<![а-яёА-ЯЁ])[А-ЯЁ]\.\s?[А-ЯЁ]\.(?=\s?[А-ЯЁ][а-яё])|(?<=[А-ЯЁ][а-яё]+\s)[А-ЯЁ]\.\s?[А-ЯЁ]\.?(?![а-яё])/g, (m) => m.replace(/[А-ЯЁ]/g, (c) => LATIN[c]));

type Rule = [RegExp, string | ((m: string, a: string, at: number, all: string) => string)];
/** Точка сокращения бывает заодно и концом предложения: тогда её оставляем */
const last = (r: RegExp, to: string): Rule => [r, (m, a, at, all) => `${a}${to}${/^\s+[А-ЯЁ]/.test(all.slice(at + m.length)) ? '.' : ''}`];
const RU_SHORT: Rule[] = [
  [/(^|[\s(,;])г\.\s?(?=[А-ЯЁ])/g, '$1'], last(/(\d{4})\s?г\./g, ' года'), last(/(\d{4})\s?(?:гг|г\.\s?г)\./g, ' годов'),
  [/(^|[\s(,;])ул\.\s?(?=[А-ЯЁ\d])/g, '$1улица '], [/(^|[\s(,;])пер\.\s?(?=[А-ЯЁ\d])/g, '$1переулок '], [/(^|[\s(,;])(?:пр-т|пр-кт|просп\.)\s?(?=[А-ЯЁ\d])/g, '$1проспект '],
  [/(^|[\s(,;])наб\.\s?(?=[А-ЯЁ])/g, '$1набережная '], [/(^|[\s(,;])пл\.\s?(?=[А-ЯЁ])/g, '$1площадь '], [/(^|[\s(,;])обл\./g, '$1область'], [/(^|[\s(,;])р-н(?=[\s,.])/g, '$1район'],
  [/([,;]\s*)д\.\s?(?=\d)/g, '$1дом '], [/([,;]\s*)к(?:орп)?\.\s?(?=\d)/g, '$1корпус '], [/([,;]\s*)стр\.\s?(?=\d)/g, '$1строение '], [/(^|[\s(,;])кв\.\s?(?=\d)/g, '$1квартира '], [/(^|[\s(,;])оф\.\s?(?=\d)/g, '$1офис '],
  [/(^|[\s(,;])тел\.:?\s?(?=[+\d(])/gi, '$1телефон '],
  last(/(^|\s)руб\./g, 'рублей'), last(/(^|\s)коп\./g, 'копеек'), last(/(^|\s)тыс\./g, 'тысяч'), last(/(^|\s)шт\./g, 'штук'), last(/(^|\s)экз\./g, 'экземпляров'),
  [/(^|[\s(])т\.\s?е\./g, '$1то есть'], [/(^|[\s(])т\.\s?к\./g, '$1так как'], [/(^|[\s(])в\s+т\.\s?ч\./g, '$1в том числе'],
  last(/(^|[\s(])и\s+т\.\s?д\./g, 'и так далее'), last(/(^|[\s(])и\s+т\.\s?п\./g, 'и тому подобное'), last(/(^|[\s(])и\s+др\./g, 'и другие'), last(/(^|[\s(])и\s+пр\./g, 'и прочее'),
  [/(^|[\s(])им\.\s?(?=[А-ЯЁ])/g, '$1имени '], [/(^|[\s(])п\.\s?(?=\d)/g, '$1пункт '], [/(^|[\s(])пп\.\s?(?=\d)/g, '$1пункты '], [/(^|[\s(])ст\.\s?(?=\d)/g, '$1статья '], [/(^|[\s(])ч\.\s?(?=\d)/g, '$1часть '], [/(^|[\s(])гл\.\s?(?=\d)/g, '$1глава '],
  [/(^|[\s(])рис\.\s?(?=\d)/gi, '$1рисунок '], [/(^|[\s(])табл\.\s?(?=\d)/gi, '$1таблица '], [/(^|[\s(])с\.\s?(?=\d)/g, '$1страница '],
  [/(^|[\s(,])ИП\s+(?=[А-ЯЁ])/g, (_, a, at) => `${a}${at || a ? 'и' : 'И'}ндивидуальный предприниматель `],
];
const EN_SHORT: Rule[] = [
  [/\be\.\s?g\.,?/gi, 'for example'], [/\bi\.\s?e\.,?/gi, 'that is'], [/\bapprox\./gi, 'approximately'], [/\bArts?\.\s?(?=\d)/g, 'Article '], [/\bSec\.\s?(?=\d)/g, 'Section '], [/\bFigs?\.\s?(?=\d)/g, 'Figure '], [/\bpp?\.\s?(?=\d)/g, 'page '], [/\bCh\.\s?(?=\d)/g, 'Chapter '],
];
const DE_SHORT: Rule[] = [[/\bz\.\s?B\./g, 'zum Beispiel'], [/\bd\.\s?h\./g, 'das heißt'], [/\bu\.\s?a\./g, 'unter anderem'], [/\busw\./g, 'und so weiter'], [/\bbzw\./g, 'beziehungsweise'], [/\bca\./g, 'circa'], [/\bAbs\.\s?(?=\d)/g, 'Absatz '], [/\bArt\.\s?(?=\d)/g, 'Artikel ']];

/** Слова, которые в английском заголовке пишут с большой буквы, хотя это не имена */
const TITLE = new Set(`a about access account accounts action address administration advice after agenda agreement all amendment amount analysis and annex annual appeal appendix application applications approach are as assessment at attendance audit authority background bank basic before benefits best board budget building business by calculation certificate change changes chapter chart check checklist choice claim client code committee common community company comparison completion compliance conclusion conclusions conditions conduct confidentiality contact contacts content contents contract contracts control copy cost costs customer daily data date dates day days deadline decision declaration definition definitions delivery department description design details development director discussion disputes distribution document documents draft duration duties education effect electronic employee employees employer employment energy environment equipment estimate evaluation event events evidence example examples executive expenses experience fees figure figures final finance financial first for force form forms from further future garden general getting glossary goals governing group guarantee guide guidelines handbook health history home hours house how in income industry information inspection installation instruction instructions insurance interest internal international introduction invoice is issue issues it job key language last law lease legal letter level liability library license limitation limits list loan local long maintenance management manager manual market material materials measures medical meeting members membership message method methods minutes model monthly name national new next no notes notice notification number objectives obligations of offer office on open operation operations options or order orders organization our outline overview owner page paper part parties party payment payments performance period personal phone plan planning plans plots policy position practice presentation price prices pricing privacy problem procedure procedures process product production products professional program project projects property proposal protection provisions public purchase purpose quality quantity quarterly questions quick quotation rates rate receipt recommendations record records reference references register registration regulations release remarks rental report reports request requirements research resolution resources responsibilities responsibility results return review rights risk risks room rules safety sale sales sample schedule school scope second section security service services settlement short signature signatures simple site software solution specification specifications staff standard standards start statement statistics status steps storage strategy structure student students study subject summary supplier supply support survey system systems table tax team technical term termination terms test testing the third time to tools total training transfer types understanding unit update use user users using validity value versus version view warranty water week weekly what when where who why with work working works year yearly you your`.split(' '));
const SMALL = /^(?:a|an|and|as|at|but|by|for|from|in|nor|of|on|or|per|the|to|vs|with)$/;

const inText = (html: string, fn: (s: string) => string) => html.split(/(<[^>]*>)/).map((p) => (p[0] === '<' ? p : fn(p))).join('');
const bare = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const CJK = '\\u3040-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef\\u3000-\\u303f';
const CJK_GAP = new RegExp(`(?<=[${CJK}]) +(?=[${CJK}])`, 'g');

const EXACT = [
  /[\w.+-]+@[\w-]+\.[\w.-]*\w/g,
  /(?:https?:\/\/|www\.)[^\s<>"«»()]*[^\s<>"«»().,;:!?]/gi,
  /\b[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){2,7}(?: ?[A-Z\d]{1,3})?\b/g,
  /\b(?=[A-Z\d-]*\d)(?=[A-Z\d-]*[A-Z])[A-Z\d][A-Z\d-]{3,}\b/g,
];
/** Адреса, коды и номера счетов: их переводить нельзя */
const exact = (s: string) => {
  const all = [...new Set(EXACT.flatMap((r) => s.match(r) ?? []))];
  return all.filter((x) => !all.some((y) => y !== x && y.includes(x)));
};
const digits = (s: string) => s.match(/\d+/g) ?? [];

/** Сколько знаков надо поменять, чтобы из одного получить другое */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}

/** Эти слова по-английски пишут с большой буквы и посреди фразы */
const CAPITAL = /^(?:I|No|Ltd|Inc|Mr|Mrs|Ms|Dr|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|January|February|March|April|May|June|July|August|September|October|November|December|Christmas|Easter|English|British|American|European|Russian|Ukrainian|Polish|German|French|Spanish|Italian|Portuguese|Dutch|Turkish|Romanian|Greek|Latin|Arabic|Chinese|Japanese|Korean|Vietnamese|Indonesian)s?$/;
const MONTHS = /^(?:январ|феврал|март|апрел|ма[яй]$|июн|июл|август|сентябр|октябр|ноябр|декабр|січ|лют|берез|квіт|трав|черв|лип|серп|верес|жовт|листоп|груд)/i;

export class Phrases {
  private lower = new Set<string>();

  /** texts — весь текст документа: по нему видно, какие слова пишутся с маленькой буквы */
  constructor(private from: string, private to: string, texts: string[]) {
    if (from === 'en') for (const t of texts) for (const w of bare(t).match(/(?<![.!?:]\s)\b[a-z]{3,}\b/g) ?? []) this.lower.add(w);
  }

  /** Короткая надпись, для которой перевод известен заранее */
  known(html: string): string | null {
    const map = this.from === 'en' && this.to === 'ru' ? EN_RU : this.from === 'ru' && this.to === 'en' ? RU_EN : null;
    if (!map || html.length > 48 || html.includes('<')) return null;
    const [, head, body, tail] = /^([("«]?)(.*?)([)"»]?\s*:?)$/.exec(bare(html).trim())!;
    const hit = map.get(tidy(body)) ?? map.get(tidy(body.replace(/\.$/, '')));
    if (!hit) return null;
    const caps = body === body.toUpperCase() && /\p{L}{3}/u.test(body);
    const small = /^\p{Ll}/u.test(body) && /^\p{Lu}[\p{Ll} ]/u.test(hit);
    return head + (caps ? hit.toUpperCase() : small ? hit[0].toLowerCase() + hit.slice(1) : hit) + tail;
  }

  before(html: string): string {
    const rules = this.from === 'ru' ? RU_SHORT : this.from === 'en' ? EN_SHORT : this.from === 'de' ? DE_SHORT : [];
    let out = inText(html, (s) => rules.reduce((x, [r, to]) => x.replace(r, to as string), s));
    if (this.from === 'ru' && this.to !== 'uk') out = inText(out, initials);
    if (this.from === 'en' && (this.to === 'ru' || this.to === 'uk')) out = inText(out, (s) => s.replace(/\b(?:Nos?|Nr)\.\s?(?=\d)/g, '№ '));
    if (this.from === 'zh' || this.from === 'ja') out = inText(out, (s) => s.replace(CJK_GAP, ''));
    if (this.from === 'en' && this.isTitle(bare(out))) {
      let first = true;
      out = inText(out, (s) => s.replace(/[A-Za-z][A-Za-z’'-]*/g, (w) => {
        const low = w.toLowerCase();
        const keep = first || (w.length > 1 && w === w.toUpperCase()) || !(SMALL.test(low) || TITLE.has(low) || this.lower.has(low));
        first = false;
        return keep ? w : low;
      }));
    }
    return out;
  }

  /** «Terms And Conditions Of Sale»: каждое слово с большой буквы */
  private isTitle(s: string): boolean {
    const words = s.match(/[A-Za-z][A-Za-z’'-]*/g) ?? [];
    const main = words.filter((w) => !SMALL.test(w));
    return main.length > 1 && words.length < 16 && !/[.!?]\s+\S/.test(s.replace(/\bNo\.\s/g, '')) && main.every((w) => /^[A-Z]/.test(w)) && main.some((w) => /[a-z]/.test(w));
  }

  /** html — то, что вернула before(), out — ответ переводчика */
  after(html: string, out: string): string {
    const src = bare(html).trim();
    let s = out.replace(/ +<code>/g, ' <code>').replace(/<\/code>(\p{L}|\d)/gu, (_, c: string) => `</code> ${/<\/code>\s*\p{Lu}/u.test(html) ? c : c.toLowerCase()}`);
    if (/№|\bNo\.?\s?\d|\bNr\.?\s?\d/.test(src)) {
      if (this.to === 'ru' || this.to === 'uk') s = inText(s, (x) => x.replace(/(^|[^\p{L}])(?:No|Nr|Нет|нет|Ні|ні|Номер|номер)\.? ?(?=\d)/gu, '$1№ '));
      if (this.to === 'en') s = inText(s, (x) => x.replace(/\bNo ?(?=\d)/g, 'No. '));
    }
    for (const [, unit, sup] of src.matchAll(/(\p{L}{1,2})([²³])/gu)) {
      const n = sup === '²' ? '2' : '3';
      s = inText(s, (x) => x.replace(new RegExp(`(^|[^\\p{L}])(${unit}|м|см|мм|км|m|cm|mm|km)${n}(?!\\d)`, 'gu'), `$1$2${sup}`));
    }
    s = this.numbers(src, s);
    // «Как делают водяные знаки» переводчик пишет, как заголовок газеты: Каждое Слово С Большой. Если в исходной фразе большая буква одна, имён в ней нет
    if (this.to === 'en' && /^[^\p{Lu}]*\p{Lu}[^\p{Lu}]*$/u.test(src) && this.isTitle(bare(s))) {
      let first = true;
      s = inText(s, (x) => x.replace(/[A-Za-z][A-Za-z’'-]*/g, (w) => {
        const keep = first || CAPITAL.test(w) || /[A-Z]/.test(w.slice(1));
        first = false;
        return keep ? w : w.toLowerCase();
      }));
    }
    // По-английски месяц пишут с большой буквы, и переводчик иногда так её и оставляет
    if (this.to === 'ru' || this.to === 'uk') s = inText(s, (x) => x.replace(/(\d\s)(\p{Lu}\p{Ll}+)(?=\s\d{4}(?!\d))/gu, (all, d: string, m: string) => (MONTHS.test(m) ? d + m.toLowerCase() : all)));
    // Регистр первой буквы и знак в конце — как в исходном тексте
    const first = /\p{L}/u.exec(src)?.[0];
    if (first && /^\p{Lu}/u.test(src) && first !== first.toLowerCase()) s = s.replace(/^((?:<[^>]*>|[\s"“«„'(])*)(\p{Ll})/u, (_, a: string, c: string) => a + c.toUpperCase());
    else if (first && first !== first.toUpperCase() && this.to !== 'de' && /^\p{Ll}/u.test(src)) s = s.replace(/^((?:<[^>]*>|\s)*)(\p{Lu})(?=\p{Ll})/u, (_, a: string, c: string) => a + c.toLowerCase());
    const end = bare(s).trimEnd();
    if (/[.。]$/.test(end) && !/[.。…]$/.test(src) && !/\.\p{L}{0,2}\.$/u.test(end)) s = s.replace(/[.。]((?:<\/[^>]*>|\s)*)$/, '$1');
    if (/:$/.test(src) && !/:$/.test(end)) s = `${s.trimEnd()}:`;
    return s;
  }

  /** Вернуть на место цифры, которые изменились при переводе */
  private numbers(src: string, out: string): string {
    const want = digits(src);
    const got = digits(bare(out));
    if (want.join('') === got.join('')) return out;
    const missing = [...want];
    const extra = got.filter((d) => {
      const i = missing.indexOf(d);
      if (i >= 0) missing.splice(i, 1);
      return i < 0;
    });
    let s = out;
    for (const m of missing) {
      const near = extra.filter((e) => m.length > 3 && Math.abs(e.length - m.length) < 3).sort((a, b) => distance(a, m) - distance(b, m))[0];
      if (!near || distance(near, m) > Math.max(1, m.length * 0.25)) continue;
      extra.splice(extra.indexOf(near), 1);
      s = inText(s, (x) => x.replace(new RegExp(`(?<!\\d)${near}(?!\\d)`), m));
    }
    return s;
  }

  /** Числа, адреса и коды, которых в переводе не оказалось. html — то, что вернула before(). */
  lost(html: string, out: string): string[] {
    const src = bare(html);
    const text = bare(out);
    const codes = exact(src).filter((x) => !text.includes(x));
    const want = digits(src);
    const got = digits(text);
    if (want.join('') === got.join('')) return codes;
    const left = [...got];
    const missing = want.filter((d) => {
      const i = left.indexOf(d);
      if (i >= 0) left.splice(i, 1);
      return i < 0;
    });
    // «5» бывает и словом: пропажу одной цифры считаем ошибкой, только если вместо неё появилась другая
    return [...codes, ...missing.filter((d) => (d.length > 1 || left.length > 0) && !left.join('').includes(d) && !codes.some((c) => c.includes(d)))];
  }

  /** Второй подход: то, что потерялось, переводчику велено не трогать */
  guard(html: string, tokens: string[]): string {
    return inText(html, (s) => {
      const list = [...tokens].sort((a, b) => b.length - a.length).map((x) => x.replace(/&/g, '&amp;').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      return s.replace(new RegExp(`(?<![\\d])(?:${list.join('|')})(?!\\d)`, 'g'), '<code>$&</code>');
    });
  }
}
