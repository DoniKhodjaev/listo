/**
 * Словарики языков: сокращения, служебные слова, месяцы и единицы. Это данные для разбора чужих документов,
 * а не надписи программы, поэтому переводить их не нужно.
 */

/** После этих сокращений предложение не кончается никогда: дальше идёт имя, номер или название */
export const NEVER = new Set(('ул д кв корп стр рис табл см ст п пп гл ч т тт им проф акад доц инж св д-р р-н пос вып изд ред сост пер прим ок напр обл просп пл наб оф г-н г-жа гг-н исх вх ' +
  'mr mrs ms dr prof st vs fig e.g i.e approx dept art sec eds ed nos vol pp cf al ' +
  'z.b bspw ca nr abs evtl ggf vgl zzgl inkl hr fr str m mme mlle sr sra srta ud uds pág núm sig dott ecc pag').split(' '));
/** Эти стоят и в середине, и в конце: решает следующее слово */
export const MAYBE = new Set('г гг др пр руб коп млн млрд тыс шт экз чел сек мин н.э т.д т.п т.е т.к etc inc ltd co corp jr sr a.m p.m u.s no usw etc.'.split(' '));

/** Числа словами, месяцы, формы собственности: сами по себе темой не бывают */
const PLAIN = 'один одна одно одного одной два две двух три трех четыре четырех пять пяти шесть шести семь семи восемь восьми девять девяти десять десяти сто ' +
  'one two three four five six seven eight nine ten hundred thousand first second third ' +
  'январь января февраль февраля март марта апрель апреля май мая июнь июня июль июля август августа сентябрь сентября октябрь октября ноябрь ноября декабрь декабря ' +
  'january february march april june july august september october november december ' +
  'ооо оао зао пао ип ао ltd llc inc gmbh corp именуемый именуемая именуемое именуемые дальнейшем далее следующий следующие следующего год года году лет день дня дней месяц месяца дата номер фамилия имя отчество страница стр пункт пункта статья раздел приложение настоящий настоящего настоящему обязуется обязуются обязан обязана обязаны наименование количество ' +
  'called following year years day days month months date number name page section chapter table figure please ';

export const STOP = new Set((PLAIN +
  'и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая много разве три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно всю между это которые который которая которое которых которого также либо весь вся своего своей своих свои иной иных любой каждый каждая каждого данный данная данного является являются должен должна должны ' +
  'the and of to in is that for with this are be by on not from or as it was at an a if but will can has have had may shall must which their its they we you he she his her them there been were would could should any all each other than then these those such no do does did so into over under about between after before also when where who whom whose what how our your my me us i one two more most some only own same too very just up out off down again further once here why both few nor s t ' +
  'der die und das ist nicht mit den von zu ein eine für auf sich dem auch wird oder im des als an es er sie wir ihr bei nach aus wie einer einem einen werden sind war hat haben kann durch über nur noch wenn dass am zum zur ' +
  'le la les et des est une dans que pour qui du par pas sur vous avec au ce sont un en de il elle nous ne se sa son ses ou aux plus cette ces être a été comme mais ' +
  'el los las del por una con para es se al como su lo este está un de y o en que no sus más ha son esta entre ser cuando muy sin sobre también ' +
  'il di che è per non della sono si da gli anche nel alla dei le i lo un uno una e o a in con su come ma al delle questo questa ' +
  'o os da do em dos das ao à são na no nas nos uma um não mais seu sua ou foi ser está pelo pela').split(' '));

export const CONCLUSION = /заключени|вывод|итог|резюме|аннотаци|результат|conclusion|summary|abstract|result|finding|fazit|ergebnis|conclusi|résumé|resumen|riassunto|resumo/i;
/** Строка оглавления или пустая строка бланка */
export const EMPTY = /(?:\.\s?){5,}|_{3,}|(?:…\s?){3,}/;
/** Без предыдущего предложения такое начало непонятно */
export const LEANS = /^(это|этот|эта|эти|этого|он|она|оно|они|их|его|ее|её|такой|такие|также|поэтому|однако|при этом|кроме того|но|тогда|this|these|those|it|they|he|she|however|therefore|thus|also|but|then|such|dies|diese|sie|er|es|jedoch|cela|ces|ils|elles|cependant|esto|estos|sin embargo|questo|questi|tuttavia)(?![\p{L}])/iu;

export type FactKind = 'date' | 'money' | 'term' | 'percent';

const MONTH = '(?:январ[ья]|феврал[ья]|марта?|апрел[ья]|ма[йя]|июн[ья]|июл[ья]|августа?|сентябр[ья]|октябр[ья]|ноябр[ья]|декабр[ья]|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|januar|februar|märz|mai|juni|juli|oktober|dezember|janvier|février|mars|avril|juin|juillet|août|septembre|octobre|novembre|décembre|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)';
const NUM = '\\d{1,3}(?:[  .,’\']\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?';
const BIG = '(?:тыс\\.?|млн\\.?|млрд\\.?|тысяч[аи]?|миллион(?:а|ов)?|миллиард(?:а|ов)?|thousand|million|billion|mio\\.?|[kKmM](?![\\p{L}]))';
const COIN = '(?:₽|руб(?:л(?:ей|я|ь|ях|ями))?(?![\\p{L}])\\.?|долл(?:ар(?:ов|а)?)?(?![\\p{L}])\\.?|евро|тенге|гривен|гривн[аыу]|€|\\$|£|¥|₴|₸|zł|EUR|USD|RUB|GBP|CHF|PLN|KZT|UAH|dollars?|euros?|pounds?)';
const SPAN = '(?:(?:рабоч|календарн|банковск)\\p{L}+\\s+)?(?:дн(?:я|ей|ю|ям|ями|ях)|день|дня|недел(?:я|и|ь|ю|ям|ях)|месяц(?:а|ев|ам|ах)?|год(?:а|у|ом|ах)?|лет|час(?:а|ов)?|суток|(?:(?:business|working|calendar)\\s+)?days?|weeks?|months?|years?|hours?|tagen?|wochen?|monaten?|jahren?|jours?|semaines?|mois|ans?|días?|semanas?|meses|mes|años?)(?![\\p{L}])';
const WORDED = '(?:(?:двадцати|тридцати|сорока|пятидесяти|шестидесяти|девяноста|двадцать|тридцать|twenty|thirty|forty|fifty|sixty|ninety)[\\s-]+)?(?:одного|одной|двух|тр[её]х|четыр[её]х|пяти|шести|семи|восьми|девяти|десяти|двенадцати|четырнадцати|пятнадцати|двадцати|тридцати|сорока|пятидесяти|шестидесяти|девяноста|ста|два|две|три|четыре|пять|шесть|семь|десять|тридцать|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen|fifteen|twenty|thirty|forty|fifty|sixty|ninety|zwei|drei|vier|fünf|sechs|sieben|zehn|vierzehn|dreißig|deux|trois|quatre|cinq|sept|dix|quinze|trente|dos|tres|cuatro|cinco|siete|diez|quince|treinta)';
export const FACTS: [FactKind, RegExp][] = [
  ['date', new RegExp(`(?<![\\d.])(?:\\d{1,2}[./]\\d{1,2}[./]\\d{2,4}|\\d{4}-\\d{2}-\\d{2})(?![\\d])|(?<![\\p{L}\\d])[«"]?\\d{1,2}[»"]?(?:st|nd|rd|th|\\.)?\\s+(?:de\\s+)?${MONTH}(?![\\p{L}])\\.?(?:,?\\s+(?:de\\s+)?\\d{4}(?:\\s*г(?:ода|\\.)?(?![\\p{L}]))?)?|(?<![\\p{L}])${MONTH}(?![\\p{L}])\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,\\s*\\d{4})?(?!\\d)|(?<![\\p{L}])${MONTH}(?![\\p{L}])\\s+\\d{4}(?:\\s*г(?:ода|\\.)?(?![\\p{L}]))?`, 'giu')],
  ['money', new RegExp(`(?<![\\p{L}\\d])(?:[€$£¥₽]\\s?(?:${NUM})(?:\\s?${BIG})?|(?:${NUM})(?:\\s*\\([^)]{3,120}\\))?(?:\\s?${BIG})?\\s?${COIN}(?:\\s+\\d{2}\\s+коп(?:\\.|еек|ейки)?)?)`, 'giu')],
  ['percent', /(?<![\p{L}\d.,])\d+(?:[.,]\d+)?\s?(?:%|процент(?:а|ов)?(?!\p{L})|percent(?!\p{L})|prozent(?!\p{L}))/giu],
  ['term', new RegExp(`(?<![\\p{L}\\d.,])(?!(?:19|20)\\d\\d\\s+г)(?:\\d+(?:\\s*\\([^)]{3,40}\\))?(?:-[a-z]{1,2})?|${WORDED})\\s+${SPAN}`, 'giu')],
];

/** По подписи видно, что в поле пишут дату или ставят подпись */
export const DATE_WORDS = /(?<![\p{L}])(?:дат[аыу]|date|datum|fecha|data di|data de)(?![\p{L}])/iu;
export const SIGN_WORDS = /(?<![\p{L}])(?:подпись|подписи|signature|signed|sign here|unterschrift|firma|assinatura)(?![\p{L}])/iu;

/** В договорах на английском у черты для подписи стоит только «By:» или «X» */
export const SIGN_LABELS = /^(?:by|x|sign|подп)$/i;
/** Место, куда вписывают имя рядом с подписью */
export const NAME_WORDS = /(?<![\p{L}])(?:расшифровка|ф\.? ?и\.? ?о\.?|фамилия|имя|name|nom|nombre|nome|imię|nazwisko)(?![\p{L}])/iu;
export const POST_WORDS = /(?<![\p{L}])(?:должность|title|position|capacity|funktion|cargo|fonction)(?![\p{L}])/iu;
/** Отметка, на которую ставят печать. Слова целиком считаются, только если стоят отдельно. */
export const SEAL_MARKS = /^\(?(?:М\.?\s?П\.?|L\.\s?S\.?)\)?$/iu;
export const SEAL_WORDS = /^\(?(?:место печати|печать|company seal|corporate seal|seal|stamp)\)?:?$/iu;

export const DATE_STYLES = ['dd.mm.yyyy', 'mm/dd/yyyy', 'dd/mm/yyyy', 'yyyy-mm-dd'] as const;
export type DateStyle = (typeof DATE_STYLES)[number];

/** Как в этом документе пишут даты: по подсказке вроде «дд.мм.гггг», иначе по языку */
export function dateStyle(text: string, code: string): DateStyle {
  if (/(?:mm|мм)\s?\/\s?(?:dd|дд)\s?\/\s?(?:yy|гг)/i.test(text)) return 'mm/dd/yyyy';
  if (/(?:dd|дд|tt|jj)\s?\/\s?(?:mm|мм)\s?\/\s?(?:yy|гг|jj|aa)/i.test(text)) return 'dd/mm/yyyy';
  if (/(?:dd|дд|tt)\s?\.\s?(?:mm|мм)\s?\.\s?(?:yy|гг|jj)/i.test(text)) return 'dd.mm.yyyy';
  if (/(?:yyyy|гггг)-(?:mm|мм)-(?:dd|дд)/i.test(text)) return 'yyyy-mm-dd';
  if (code === 'en') return 'mm/dd/yyyy';
  if (['fr', 'es', 'it', 'pt', 'vi', 'id', 'ar', 'el'].includes(code)) return 'dd/mm/yyyy';
  return ['zh', 'ja', 'ko', 'sv', 'hu', 'lt'].includes(code) ? 'yyyy-mm-dd' : 'dd.mm.yyyy';
}
