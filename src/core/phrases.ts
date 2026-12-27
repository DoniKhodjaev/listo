import { LABELS } from './labels';

/**
 * Подготовка текста к переводу и правка после него.
 * Модель переводит предложения хорошо, а короткие надписи, сокращения и длинные номера портит:
 * «Seal» у неё «тюлень», «No. 18» — «нет. 18», а в номере счёта может пропасть ноль.
 */

const EXTRA_RU_EN: Record<string, string> = {
  'печать': 'Seal', 'подпись, печать': 'Signature, seal', 'расшифровка подписи': 'Printed name', 'фио': 'Full name', 'ф.и.о.': 'Full name', 'ф. и. о': 'Full name', 'фамилия, имя, отчество': 'Full name',
  'кому выдан': 'Issued to', 'код подразделения': 'Issuing authority code', 'серия': 'Series', 'номер': 'Number', '№ п/п': 'No.', '№': 'No.', 'п/п': 'No.', 'наименование товара': 'Item', 'ед.': 'Unit',
  'инн': 'TIN', 'кпп': 'KPP', 'огрн': 'OGRN', 'огрнип': 'OGRNIP', 'бик': 'BIC', 'р/с': 'Account No.', 'к/с': 'Correspondent account', 'расчётный счёт': 'Account number', 'расчетный счет': 'Account number', 'корреспондентский счёт': 'Correspondent account',
  'реквизиты': 'Bank details', 'реквизиты сторон': 'Details of the parties', 'счет': 'Invoice', 'оглавление': 'Contents', 'утверждено': 'Approved', 'заемщик': 'Borrower', 'подрядчик': 'Contractor', 'всего к оплате': 'Total due', 'в том числе ндс': 'Including VAT', 'без ндс': 'Excluding VAT',
  'сторона а': 'Party A', 'сторона б': 'Party B', 'договор': 'Agreement', 'приказ': 'Order', 'акт': 'Certificate', 'акт выполненных работ': 'Certificate of completion', 'доверенность': 'Power of attorney', 'справка': 'Certificate', 'заявление': 'Application', 'накладная': 'Delivery note',
};

const tidy = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
/** Готовые надписи с английского, по языкам перевода */
const FROM_EN: Record<string, Map<string, string>> = {};
const RU_EN = new Map<string, string>();
for (const { en, to } of LABELS) {
  for (const [code, x] of Object.entries(to)) for (const name of en) (FROM_EN[code] ??= new Map()).set(tidy(name), x);
  RU_EN.set(tidy(to.ru), en[0][0].toUpperCase() + en[0].slice(1));
}
RU_EN.set('ндс', 'VAT');
for (const [ru, en] of Object.entries(EXTRA_RU_EN)) RU_EN.set(tidy(ru), en);

/* ---------- Знак номера ---------- */

/** Как в языке пишут номер документа. «No.» переводчик принимает за слово «нет», поэтому получает от нас «№», а ответ мы приводим к этой записи */
const SIGN: Record<string, string> = {
  en: 'No.', ru: '№', uk: '№', de: 'Nr.', fr: 'n°', es: 'n.º', it: 'n.', pt: 'n.º', pl: 'nr', nl: 'nr.', ro: 'nr.', tr: 'No.', vi: 'số', id: 'No.',
};
/** Во что переводчик всё же превращает знак: в слово «нет» или «номер» */
const SLIPS: Record<string, string> = {
  ru: '[Нн]ет|[Нн]омер', uk: '[Нн]і|[Нн]омер', de: '[Nn]ein', fr: '[Nn]on', it: '[Nn]on', pt: '[Nn]ão', pl: '[Nn]ie', nl: '[Nn]ee|[Gg]een', ro: '[Nn]u', tr: '[Hh]ayır', vi: '[Kk]hông', id: '[Tt]idak(?: ada)?',
};
/** Между знаком и самим номером бывает разметка: «<b>No.</b> 18» */
const TO_DIGIT = '(?=(?:<[^>]*>|\\s)*(?:\\p{Lu}{1,4}[-–/]?)?\\d)';
const near = (sign: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${sign})\\s?${TO_DIGIT}`, 'gu');
const EN_SIGN = near('N[Oo][Ss]?\\.|N[Rr][Ss]?\\.|nrs?\\.|[Nn]\\.?[º°]');
/** Без точки или с маленькой буквы это номер, только если перед ним стоит название: «Contract No 18», «agreement no. 18» */
const EN_LATER = near('(?<=\\p{L}{2}\\s)No|(?<=\\p{L}{3}\\s)no\\.');
const NOT_A_NAME = /(?:^|\s)(?:is|was|are|were|say|says|said|answer|answered|and|but|or|then|there|with|had|has|have|yes)\s$/i;
const RU_SIGN = near('(?<=\\p{L}\\s)N(?!\\s?[\\d.,]+\\s?°)');
const ANY_SIGN = near('№|N[or]?|n[or]\\.|[Nn][or]?\\.?[º°]|[Nn]\\.|[Nn](?:ro|úm)\\.?');
const LONE = /^(?:№|N[Oo]\.?|N[Rr]\.?|nr\.?|no\.|[Nn]\.|[Nn]\.?[º°])\s?(\d[\d/–-]*)$/;
/** Слово «номер» в начале надписи: «N.º de factura», «N. fattura» */
const WORD: Record<string, string> = { ru: 'Номер', es: 'Número', pt: 'Número', fr: 'Numéro', it: 'Numero' };
const HEAD = /^(?:№|N(?:\.?[º°]|\.|úm\.?))\s?(?=\p{Ll}{2})/u;

const upFirst = (s: string) => s[0].toUpperCase() + s.slice(1);
const putSign = (sign: string) => (m: string, ...rest: unknown[]) => {
  const all = rest.at(-1) as string;
  const next = all[(rest.at(-2) as number) + m.length];
  return next === '<' ? sign : `${sign} `;
};

/** «Invoice No.» и «No. of pages»: знак стоит вместо слова */
const enLabel = (s: string) => s
  .replace(/\bNo\.\s+of\b/g, 'Number of')
  .replace(/^(\s*)((?:[A-Z][\w.'’/-]*\s+){1,4})(?:No|NO)\.?(?=\s*:?\s*$)/, (all, gap: string, name: string) => {
    if (NOT_A_NAME.test(name)) return all;
    return `${gap}${name.replace(/^Tel\.?\s/, 'Telephone ')}${name === name.toUpperCase() && /[A-Z]{3}/.test(name) ? 'NUMBER' : 'number'}`;
  });

const fromEnglish = (html: string) => {
  const s = html.replace(EN_SIGN, putSign('№')).replace(EN_LATER, (m, ...rest) => (NOT_A_NAME.test((rest.at(-1) as string).slice(0, rest.at(-2) as number)) ? m : putSign('№')(m, ...rest)));
  // В начале фразы «№ 5» переводчик всё равно путает с «нет»
  return inText(s, enLabel).replace(/^((?:<[^>]*>|\s)*)№ ?(?=(?:<[^>]*>|\s)*\d.*\p{L}{2})/u, (_, a: string) => `${a}Number `);
};

const LATIN: Record<string, string> = {
  А: 'A', Б: 'B', В: 'V', Г: 'G', Д: 'D', Е: 'E', Ё: 'E', Ж: 'Zh', З: 'Z', И: 'I', Й: 'Y', К: 'K', Л: 'L', М: 'M', Н: 'N', О: 'O', П: 'P', Р: 'R', С: 'S', Т: 'T', У: 'U', Ф: 'F', Х: 'Kh', Ц: 'Ts', Ч: 'Ch', Ш: 'Sh', Щ: 'Shch', Э: 'E', Ю: 'Yu', Я: 'Ya',
};
/** Инициалы переводчик путает: русскую С принимает за латинскую */
const initials = (s: string) => s.replace(/(?<![а-яёА-ЯЁ])[А-ЯЁ]\.\s?[А-ЯЁ]\.(?=\s?[А-ЯЁ][а-яё])|(?<=[А-ЯЁ][а-яё]+\s)[А-ЯЁ]\.\s?[А-ЯЁ]\.?(?![а-яё])/g, (m) => m.replace(/[А-ЯЁ]/g, (c) => LATIN[c]));

type Rule = [RegExp, string | ((m: string, a: string, at: number, all: string) => string)];
/** Точка сокращения бывает заодно и концом предложения: тогда её оставляем */
const last = (r: RegExp, to: string): Rule => [r, (m, a, at, all) => `${a}${to}${/^\s+[А-ЯЁ]/.test(all.slice(at + m.length)) ? '.' : ''}`];
const RU_SHORT: Rule[] = [
  // «Счёт № 1042» — документ для оплаты. Номер счёта в банке длиннее, и рядом обычно написано, что счёт банковский
  [/(?<!(?:расч[её]тн|лицев|корр?еспондентск|текущ|депозитн|валютн|личн|ссудн|карточн)\p{L}*\s|\p{L})сч[её]т([ауе]|ом)?(?=(?:\s+на\s+оплату)?\s*(?:№|N)\s?(?:\p{L}{1,4}[-–/]?)?\d{1,9}(?!\d))/giu, (w: string, end = '', at: number, all: string) => {
    if (/банк|(?<!\p{L})бик(?!\p{L})/iu.test(all)) return w;
    const e = end.toLowerCase();
    return `${/^С/.test(w) ? 'С' : 'с'}чёт${e}-фактур${{ а: 'ы', у: 'е', е: 'е', ом: 'ой' }[e as string] ?? 'а'}`;
  }],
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
const TITLE = new Set(`a about access account accounts action address administration advice after agenda agreement all amendment amount analysis and annex annual appeal appendix application applications approach are as assessment at attendance audit authority background bank basic before benefits best board budget building business by calculation certificate change changes chapter chart check checklist choice claim client code committee common community company comparison completion compliance conclusion conclusions conditions conduct confidentiality contact contacts content contents contract contracts control copy cost costs customer daily data date dates day days deadline decision declaration definition definitions delivery department description design details development director discussion disputes distribution document documents draft duration duties education effect electronic employee employees employer employment energy environment equipment estimate evaluation event events evidence example examples executive expenses experience fees figure figures final finance financial first for force form forms from further future garden general getting glossary goals governing group guarantee guide guidelines handbook health history home hours house how in income industry information inspection installation instruction instructions insurance interest internal international introduction invoice is issue issues it job key language last law lease legal letter level liability library license limitation limits list loan local long maintenance management manager manual market material materials measures medical meeting members membership message method methods minutes model monthly name national new next no notes notice notification number objectives obligations of offer office on open operation operations options or order orders organization our outline overview owner page paper part parties party payment payments performance period personal phone plan planning plans plots policy position practice presentation price prices pricing privacy problem procedure procedures process product production products professional program project projects property proposal protection provisions public purchase purpose quality quantity quarterly questions quick quotation rates rate receipt recommendations record records reference references register registration regulations release remarks rental report reports request requirements research resolution resources responsibilities responsibility results return review rights risk risks room rules safety sale sales sample schedule school scope second section security service services settlement short signature signatures simple site software solution specification specifications staff standard standards start statement statistics status steps storage strategy structure student students study subject summary supplier supply support survey system systems table tax team technical term termination terms test testing the third time to tools total training transfer types understanding unit update use user users using validity value versus version view warranty water week weekly what when where who why with work working works year yearly you your acceptance additional advance agency appointment arbitration assignment attorney authorization bid bill birth breach card cash claims commercial completed confirmation considerations consent cooperation corporate correct court credit currency damages death debt decree deed deposit divorce driving entire estate exclusive execution expiry extension foreign goods grant holder identity indemnification indemnity intellectual joint judgment jurisdiction justice labor labour legislation lender licence loans marriage maturity merchandise minimum maximum miscellaneous mortgage mutual notarized notary notices obligation packing partnership penalties penalty power preliminary principal private proof purchaser receiving refund regular related remuneration renewal rent repair repayment representation representations residence resident return salary seal severability shipment shipping stamp storage sworn tenant terms trade translation transportation true unpaid urgent venue visa void waiver warehouse warranties witness written`.split(' '));
/** Название фирмы узнаём по форме в конце: «Riverside Garden Ltd». Имя не переводят */
const FIRM = /(?:\p{Lu}[\p{L}\d.'’-]*,?\s+(?:(?:of|and|&|&amp;|de|del|la|du|und|y|e|et)\s+)?){1,6}(?:Ltd|LTD|LLC|LLP|Inc|INC|Corp|CORP|PLC|plc|GmbH|GMBH|Ltda|Lda|Kft|SARL|SAS|S\.A\.S|S\.A|S\.L|S\.p\.A|S\.r\.l|B\.V|N\.V|Oy|ApS|Co(?=\.))(?!\p{L})\.?/gu;
const LONE_FIRM = new RegExp(`^${FIRM.source}$`, 'u');
/** Короткие слова, которые среди больших букв можно принять за сокращение */
const SHORT = new Set(`act add age ago aid aim air all am any ask bad bag be big box boy bus but buy can car cut day did do dog due each eat end eye far fee few fix fly fun gas get go got had has he her him his hot if ill in into its key kid law lay let lie lot low man map may me men met mix must my net new nor not now odd off oil old on one our out own pay per pet put raw red rent rest row run same see set she shall six so such sum sun tax ten than that them then they this tie tip too top toy try two up us use very via war was way we well were wet who whom win yes yet`.split(' '));
const ACRONYM = /^(?:IBAN|SWIFT|GDPR|HTTPS?|NATO|UNESCO|UNICEF|ASAP|INCOTERMS)$/;
const SMALL = /^(?:a|an|and|as|at|but|by|for|from|in|nor|of|on|or|per|the|to|vs|with|between|among|within|during|without|under|over|into|about|against|via|until|upon)$/;

/** Надпись большими буквами. Коды и одиночные сокращения сюда не попадают */
const isLoud = (text: string) => {
  const s = text.replace(/\b(?:Nos?|Nr)\.?(?=\s*(?:\d|:?$))/g, '');
  const w = s.match(/\p{L}{2,}/gu) ?? [];
  return s === s.toUpperCase() && (w.length > 1 || (w[0]?.length ?? 0) > 5);
};
const shout = (html: string, lang: string) => inText(html, (s) => s.split(/(&\w+;)/).map((x) => (/^&\w+;$/.test(x) ? x : x.toLocaleUpperCase(lang))).join(''));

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
    if (html.length > 48 || html.includes('<')) return null;
    const lone = LONE.exec(bare(html).trim());
    if (lone && SIGN[this.to]) return `${upFirst(SIGN[this.to])} ${lone[1]}`;
    if (LONE_FIRM.test(html.trim())) return html;
    const map = this.from === 'en' ? FROM_EN[this.to] : this.from === 'ru' && this.to === 'en' ? RU_EN : null;
    if (!map) return null;
    const [, head, body, tail] = /^([("«]?)(.*?)([)"»]?\s*:?)$/.exec(bare(html).trim())!;
    const hit = map.get(tidy(body)) ?? map.get(tidy(body.replace(/\.$/, '')));
    if (!hit) return null;
    if (hit[0] === '=') return head + hit.slice(1) + tail;
    const caps = body === body.toUpperCase() && /\p{L}{3}/u.test(body);
    const small = /^\p{Ll}/u.test(body) && /^\p{Lu}[\p{Ll} ]/u.test(hit);
    return head + (caps ? hit.toLocaleUpperCase(this.to) : small ? hit[0].toLocaleLowerCase(this.to) + hit.slice(1) : hit) + tail;
  }

  before(html: string): string {
    const rules = this.from === 'ru' ? RU_SHORT : this.from === 'en' ? EN_SHORT : this.from === 'de' ? DE_SHORT : [];
    let out = inText(this.from === 'en' && isLoud(bare(html)) ? this.quiet(html) : html, (s) => rules.reduce((x, [r, to]) => x.replace(r, to as string), s));
    if (this.from === 'ru' && this.to !== 'uk') out = inText(out, initials);
    if (this.from === 'en') out = fromEnglish(out);
    // «Invoice № 18 is paid» по-турецки теряет само слово «счёт». С «numbered» всё на месте: «18 sayılı fatura»
    if (this.to === 'tr') out = out.replace(/№(?= ?(?:\p{Lu}{1,4}[-–/]?)?\d[\d/–-]*\s(?:is|was|are|were|has|have|shall|will|must|may|can)\b)/gu, 'numbered');
    else if (this.from === 'ru') out = out.replace(RU_SIGN, putSign('№'));
    if (WORD[this.from]) out = out.replace(HEAD, `${WORD[this.from]} `);
    if (this.from === 'zh' || this.from === 'ja') out = inText(out, (s) => s.replace(CJK_GAP, ''));
    if (this.from === 'en' && this.isTitle(bare(out))) {
      let first = true;
      out = inText(out, (s) => {
        // «Agreement Between Riverside Garden Ltd»: само название начинается после предлога
        const firms = [...s.matchAll(FIRM)].map((m) => [m.index + (/^.*\b(?:Between|With|By|To|For|From|And|The)\s/.exec(m[0])?.[0].length ?? 0), m.index + m[0].length]);
        return s.replace(/[A-Za-z][A-Za-z’'-]*/g, (w, at: number) => {
          const low = w.toLowerCase();
          const keep = first || (w.length > 1 && w === w.toUpperCase()) || firms.some(([a, b]) => at >= a && at < b) || !(SMALL.test(low) || TITLE.has(low) || this.lower.has(low));
          first = false;
          return keep ? w : low;
        });
      });
    }
    return out;
  }

  /** «SUPPLY AGREEMENT» → «Supply agreement»: большие буквы переводчик читает хуже. Сокращения остаются как были */
  private quiet(html: string): string {
    const long = (bare(html).match(/[A-Z]{2,}/g)?.length ?? 0) > 15;
    let fresh = true;
    return inText(html, (s) => s.replace(/(?<![\dA-Z]|\d-)[A-Z][A-Z’']*(?!-?\d)|[.!?:]\s/g, (w) => {
      if (/^[.!?:]/.test(w)) {
        fresh = true;
        return w;
      }
      const low = w.toLowerCase();
      const common = SMALL.test(low) || SHORT.has(low) || TITLE.has(low) || this.lower.has(low);
      if (!common && (w.length < 4 || !/[AEIOUY]/.test(w) || ACRONYM.test(w))) {
        fresh = false;
        return w;
      }
      const keep = fresh || !(common || long);
      fresh = false;
      return keep ? w[0] + low.slice(1) : low;
    }));
  }

  /** «Terms And Conditions Of Sale»: каждое слово с большой буквы */
  private isTitle(s: string): boolean {
    const words = s.match(/[A-Za-z][A-Za-z’'-]*/g) ?? [];
    const main = words.filter((w) => !SMALL.test(w));
    return main.length > 1 && words.length < 16 && !/[.!?]\s+\S/.test(s.replace(/\bNo\.\s/g, '')) && main.every((w) => /^[A-Z]/.test(w)) && main.some((w) => /[a-z]/.test(w));
  }

  /** html — то, что вернула before(), out — ответ переводчика, source — надпись до подготовки */
  after(html: string, out: string, source = html): string {
    const src = bare(html).trim();
    // Точка знака номера бывает и снаружи разметки: «<b>Nr</b>. 18»
    let s = out.replace(/((?:<\/[^>]*>)+)\.(?=\s*\d)/g, '.$1').replace(/ +<code>/g, ' <code>').replace(/<\/code>(\p{L}|\d)/gu, (_, c: string) => `</code> ${/<\/code>\s*\p{Lu}/u.test(html) ? c : c.toLowerCase()}`);
    s = this.signs(src, s);
    // К короткой фразе переводчик иногда приписывает тире или перевёрнутый вопрос, как в субтитрах
    if (!/^[-–—•]/.test(src)) s = s.replace(/^((?:<[^>]*>|\s)*)[-–—]\s+/, '$1');
    if (this.to === 'es') s = inText(s, (x) => x.replace(src.includes('?') ? /(?!)/ : /¿/g, '').replace(src.includes('!') ? /(?!)/ : /¡/g, ''));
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
    if (first && /^\p{Lu}/u.test(src) && first !== first.toLowerCase()) s = s.replace(/^((?:<[^>]*>|[\s"“«„'(])*)(\p{Ll})/u, (_, a: string, c: string) => a + c.toLocaleUpperCase(this.to));
    else if (first && first !== first.toUpperCase() && this.to !== 'de' && /^\p{Ll}/u.test(src)) s = s.replace(/^((?:<[^>]*>|\s)*)(\p{Lu})(?=\p{Ll})/u, (_, a: string, c: string) => a + c.toLocaleLowerCase(this.to));
    const end = bare(s).trimEnd();
    if (/[.。]$/.test(end) && !/[.。…]$/.test(src) && !/(?:\.\p{L}{0,2}|\d{4}\s?[rг]|\bNo)\.$/u.test(end)) s = s.replace(/[.。]((?:<\/[^>]*>|\s)*)$/, '$1');
    if (/:$/.test(src) && !/:$/.test(end)) s = `${s.trimEnd()}:`;
    const was = bare(source);
    const loud = this.from === 'en' ? isLoud(was) : was !== src && was === was.toUpperCase() && src !== src.toUpperCase() && /\p{L}{3}/u.test(was);
    return loud ? shout(s, this.to) : s;
  }

  /** Знак номера у переводчика выходит какой угодно: «No 18», «n.o 18», «não. 18». Ставим принятый в языке */
  private signs(src: string, out: string): string {
    const sign = SIGN[this.to];
    const count = src.match(ANY_SIGN)?.length ?? 0;
    if (!sign) return out;
    let s = out;
    if (count) {
      const caps = src === src.toUpperCase() && /\p{L}{3}/u.test(src);
      const slip = SLIPS[this.to] ? `|${SLIPS[this.to]}` : '';
      let left = count;
      s = s.replace(near(`(?:№|N[OoRr]|n[or]|[Nn]\\.?\\s?[oº°]|[Nn]|SỐ|[Ss]ố${slip})\\.?`), (m, ...rest) => {
        if (left-- <= 0) return m;
        const start = !bare((rest.at(-1) as string).slice(0, rest.at(-2) as number)).trim();
        return putSign(caps ? sign.toUpperCase() : start ? upFirst(sign) : sign)(m, ...rest);
      });
    }
    // «Счёт №»: точку в конце переводчик теряет
    return this.to === 'en' ? s.replace(/\bNo(s?) (?=\d)/g, 'No$1. ').replace(/\bNo(?=\s*:?$)/, /(?:№|N[r.º°]+)\s*:?$/.test(src) ? 'No.' : 'No') : s;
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
