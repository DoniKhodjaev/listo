/** Какие буквы похожи и как часто чтецы принимают одну за другую. Числа замерены на испорченных листах с известным текстом */
import type { Script } from './alphabets';

/** Близнецы: на вид не отличить, решает только письмо слова */
const CYR = 'АВЕКМНОРСТУХЅІЈасеорухѕіјһӀӏԁ';
const LAT = 'ABEKMHOPCTYXSIJaceopyxsijhIld';
export const toLat = new Map([...CYR].map((c, i) => [c, LAT[i]]));
export const toCyr = new Map([...LAT].slice(0, -3).map((c, i) => [c, CYR[i]]));
const twinOf = (c: string) => toLat.get(c) ?? toCyr.get(c);
export const hasTwin = (c: string) => !!twinOf(c);

export const isLetter = (c: string) => /[\p{L}ºª]/u.test(c);
export const isDigit = (c: string) => /\p{Nd}/u.test(c);
export const isSign = (c: string) => !isLetter(c) && !isDigit(c);
export const isUpper = (c: string) => c !== c.toLowerCase();
export const isLower = (c: string) => c !== c.toUpperCase();
export const scriptOf = (c: string): Script | null => (/\p{Script=Cyrillic}/u.test(c) ? 'cyrillic' : /[\p{Script=Latin}]/u.test(c) && !/[ºª]/.test(c) ? 'latin' : null);
/** Заглавная — та же строчная, только выше */
export const CASES = /[сохзвктмнгпишщцлджчъьэюяуңұүөқғҳcovwxzsupkjy]/iu;

const TAILS: Record<string, string> = { қ: 'к', ғ: 'г', ң: 'н', ұ: 'у', ү: 'у', ў: 'у', ҳ: 'х', ҷ: 'ч', җ: 'ж', ө: 'о', ә: 'э', ӣ: 'и', ӯ: 'у', ъ: 'ь', щ: 'ш', ґ: 'г', ı: 'i', ł: 'l', đ: 'd', ø: 'o', ß: 'B' };
/** Буква без чёрточек, точек и хвостиков */
export const base = (c: string) => {
  const low = c.toLowerCase();
  const b = TAILS[low] ?? low.normalize('NFD')[0];
  return low === c ? b : b.toUpperCase();
};

const pairs = (...groups: string[]) => new Set(groups.flatMap((g) => [...g].flatMap((a) => [...g].map((b) => a + b))));
/** Чтец, который ждёт другое письмо, принимает одну букву за другую */
const FOREIGN = 'тm тr гr иu иn пn лn кk вb ьb бb шw цu дg мm ГR ГF ЯR ИN ИU ЦU ПN ЛL ШW ёë їï зs ғf қk ңh ұy үv ўy ҳx өe жx чy яa Бb БB ИH'.split(' ');
const foreign = pairs(...FOREIGN);
/** Похожие знаки, буквы и цифры */
const alike = pairs('0OoОо', '1lI|!іІ/', '3Зз', '4Ч', '6б', '8BВ', '5S', '?²2', '3³', '1¹', '2º', '0º°oо', 'aаª', '.,', ':;', '9g', '2Zz', '7Т', '©сcоo', '*®•·', '₽PР', '§$S', '№N', '"„“”«»', "'’‘`ʼʻ", '-–—−·•');
/** Похожи, но не так: путает их только грязь */
const near = pairs('ИНN', 'БВB', 'нпи', 'лдп', 'шщ', 'ьъы', 'ec', 'ea', 'еc', 'еa', 'CGС', 'OQ', 'uv', 'ij', 'hb', 'fltil', 'IПН', 'эә', 'Дд', 'rn');

/** Чем могла бы быть эта буква в слове такого письма */
export function inScript(c: string, s: Script): string[] {
  const own = scriptOf(c);
  if (!own || own === s) return [c];
  const same = (s === 'latin' ? toLat : toCyr).get(c);
  const other = FOREIGN.filter((p) => p.includes(c)).map((p) => (p[0] === c ? p[1] : p[0])).filter((x) => scriptOf(x) === s);
  return same ? [same, ...other] : other;
}

export const RARE = -5;
const known = new Map<string, number>();
/** Чтец ошибся и написал said. Как часто на листе на самом деле стоит real? Логарифм; 0 — на вид они одинаковы */
export function link(said: string, real: string): number {
  const key = said + real;
  let v = known.get(key);
  if (v === undefined) known.set(key, (v = Math.max(...[said, twinOf(said) ?? said].map((s) => relation(s, real)))));
  return v;
}
function relation(said: string, real: string): number {
  if (said === real) return 0;
  if (said.toLowerCase() === real.toLowerCase()) return CASES.test(real) ? -0.7 : -3;
  // Потерять чёрточку у буквы легче, чем увидеть лишнюю
  if (base(real) === said) return -1.2;
  if (base(said) === real) return -1.9;
  if (foreign.has(said + real) || alike.has(said + real)) return -1.4;
  return near.has(said + real) ? -2.2 : RARE;
}

/** Хвостики и чёрточки казахских, узбекских и таджикских букв нейросеть почти не видит: «қ» она прочла как «к» 75 раз из 75 */
const LOST: Record<string, number> = { қ: -0.02, ҳ: -0.02, ҷ: -0.1, җ: -0.1, ӣ: -0.3, ӯ: -0.3, ў: -0.3, ә: -0.35, ү: -0.45, ұ: -0.45, ң: -0.5, ґ: -1, ғ: -2.1 };
const loses = (said: string, real: string) => real !== said && base(real) === (toCyr.get(said) ?? said);

/** Привычные ошибки: чтец делает их и тогда, когда уверен. Логарифм доли */
export function habitNet(said: string, real: string): number {
  const lost = LOST[real.toLowerCase()];
  if (lost && loses(said, real)) return lost;
  if (real === '₽' && /[PРр]/.test(said)) return -1.6;
  if (/[·•]/.test(real) && said === '-') return -2;
  // Степень он часто читает обычной цифрой: отличить их можно только по месту над строкой
  if (/2²|3³/.test(said + real)) return -1;
  return foreign.has(said + real) ? -3 : -Infinity;
}
export function habitTess(said: string, real: string): number {
  if (/[?2][²º]|3³/.test(said + real)) return -1.2;
  // Почти всех этих знаков он не знает, а остальные путает и тогда, когда уверен: «≥ 10» читает как «2 10», «€100» — как «6100»
  if (/[≤≥±≈≠÷×√→€§]/.test(real)) return -1;
  // А круглую букву и палочку сам принимает за знаки: «©. В.» вместо «О. В.», «|. Общие» вместо «I. Общие»
  if (/©[ӨөОоСсҫOoCcQ]|\|[1lIІі]/.test(said + real)) return -1;
  if (real === '₽' && /[PР]/.test(said)) return -0.9;
  if (real === '№' && said === 'N') return -1.2;
  // Приняв слово за русское, он видит вместо «G» похожую «С», а приняв русское за латинское, читает «НДС» как «HAC»
  if (/УV|СG|[КВЕ]R|ОQ|BБ|AД/.test(said + real)) return -1.5;
  if (/[қҳ]/i.test(real) && loses(said, real)) return -2.6;
  if (scriptOf(real) === 'cyrillic' && isLower(real)) {
    const own = toCyr.get(said) ?? said;
    // «нет» он может прочесть английским словом: «HeT», а высокую «ё» — заглавной «Е»
    if (own.toLowerCase() === real && own !== real && toLat.has(own)) return -2.8;
    if (real === 'ё' && own === 'Е') return -2.5;
  }
  return foreign.has(said + real) ? -3.5 : -Infinity;
}
