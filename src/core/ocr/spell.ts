/** То, чего не видно по отдельным буквам: знакомые сокращения, знак номера, апострофы, разряды числа */
import { inScript, isDigit, isLetter, link, RARE, scriptOf } from './alike';
import type { Sight } from './ink';
import type { Letter } from './letters';

/** Буква вместе с тем, что о ней сказали чтецы */
export interface Told {
  letter: Letter;
  /** Насколько вероятно такое прочесть, если на листе стоит c */
  fits(c: string): number;
  /** Называл ли кто-нибудь такой знак или его близнеца, хотя бы второй догадкой */
  heard(c: string): boolean;
}

/** Короткие слова, буквы которых легко принять за цифры или за другое письмо. Число — насколько увереннее чтецы могут быть в другом */
const KNOWN: [string, number][] = [
  ['ООО', 30], ['За', 14], ['за', 14], ['Об', 9], ['об', 9], ['ИНН', 8], ['ИИН', 8], ['БИК', 8], ['КПП', 8], ['НДС', 8], ['ОГРН', 8],
  // Эти целиком состоят из близнецов и часто стоят рядом с чужим названием: «ОС Windows», «АО „Samsung“»
  ['АО', 1], ['ОАО', 1], ['НАО', 1], ['ТОО', 1], ['ОС', 1], ['ТВ', 1],
];
/** Автомобильный номер. В нём берут только те русские буквы, у которых есть латинский близнец */
const PLATE = /^[АВЕКМНОРСТУХABEKMHOPCTYX]\d{3}[АВЕКМНОРСТУХABEKMHOPCTYX]{2}(\d{2,3})?$/;
const TICK = /['’‘ʼʻ`´]/;

/** letters — буквы выбранных языков, number — перед словом стоит число */
export function settle(word: Told[], letters: ReadonlySet<string>, russian: boolean, number: boolean): Letter[] {
  let list = word;
  const at = (k: number) => list[k]?.letter.c ?? '';
  // «№» чтец без кириллицы видит двумя буквами: «Ne». А «No.» с точкой — английское слово
  for (let k = list.length - 2; k >= 0; k--) if (/[N№]/.test(at(k)) && /[eеoоs°º]/.test(at(k + 1)) && !/[\p{L}.]/u.test(at(k + 2)) && (at(k) === '№' || list[k].heard('№') || list[k + 1].heard('№'))) {
    Object.assign(list[k].letter, { c: '№', x1: list[k + 1].letter.x1 });
    list = list.filter((_, j) => j !== k + 1);
  }
  const uzbek = letters.has('ʻ');
  list.forEach(({ letter }, k) => {
    const inside = isLetter(at(k + 1));
    const og = uzbek && /[oOgG]/.test(at(k - 1));
    // «Gʻani» Tesseract читает и как «G*ani», а в других местах звёздочка настоящая: «5 kW*h»
    if (!isLetter(at(k - 1)) || !(TICK.test(letter.c) || (og && inside && letter.c === '*'))) return;
    if (uzbek && (inside || og)) letter.c = og ? 'ʻ' : 'ʼ';
    else if (inside && /[`´]/.test(letter.c) && scriptOf(at(k - 1)) === 'latin') letter.c = "'";
  });
  const from = list.findIndex(({ letter }) => isLetter(letter.c) || isDigit(letter.c));
  let to = Math.max(0, from);
  while (to < list.length && (isLetter(at(to)) || isDigit(at(to)))) to++;
  const text = list.slice(Math.max(0, from), to).map(({ letter }) => letter.c).join('');
  // Фунты: в шрифте без засечек «l» и «I» — одна и та же палочка
  if (number && /^Ibs?$/.test(text)) list[from].letter.c = 'l';
  if (russian && letters.has('ы') && PLATE.test(text)) for (const { letter } of list.slice(from, to)) letter.c = inScript(letter.c, 'cyrillic')[0] ?? letter.c;
  if (russian && !number && !KNOWN.some(([real]) => real === text) && !list.slice(to).some(({ letter }) => isDigit(letter.c))) {
    // Букву на месте цифры могут не узнать оба, остальные кто-то должен был назвать. И хотя бы одну — всегда: «000» бывает кодом
    const heard = (c: string, k: number) => list[from + k].heard(c);
    const named = (real: string) => [...real].some(heard) && [...real].every((c, k) => heard(c, k) || isDigit(text[k]));
    const lose = (real: string) => [...real].reduce((sum, c, k) => sum + (link(text[k], c) > RARE ? list[from + k].fits(text[k]) - list[from + k].fits(c) : Infinity), 0);
    const [best] = KNOWN.filter(([real]) => real.length === text.length && named(real)).map(([real, most]) => ({ real, most, lose: lose(real) })).filter((x) => x.lose < x.most).sort((x, y) => x.lose - y.lose);
    if (best) [...best.real].forEach((c, k) => { list[from + k].letter.c = c; });
  }
  return list.map(({ letter }) => letter);
}

/**
 * «1 723,98»: пробел между разрядами узкий, и чтецы его часто не видят. Делим, только если шире обычного стоят все границы
 * разрядов и ни одна другая пара цифр
 */
export function thousands(word: Letter[], { gaps }: Sight): Letter[][] {
  const whole = word.findIndex((l) => !isDigit(l.c));
  const n = whole < 0 ? word.length : whole;
  if (n < 4 || (n < word.length && !/^[.,]\d{1,2}\D?$|^\D$/.test(word.slice(n).map((l) => l.c).join('')))) return [word];
  const steps = Array.from({ length: n - 1 }, (_, i) => {
    const [a, b] = [mid(word[i]), mid(word[i + 1])];
    return { edge: (n - i - 1) % 3 === 0, step: b - a, gap: gaps.reduce((m, [x, y]) => Math.max(m, Math.min(y, b) - Math.max(x, a)), 0) };
  });
  const usual = steps.filter((s) => !s.edge).map((s) => s.step).sort((a, b) => a - b);
  const wide = (s: { step: number; gap: number }) => s.gap >= 9 && s.step > usual[usual.length >> 1] * 1.22;
  if (steps.some((s) => wide(s) !== s.edge)) return [word];
  const out: Letter[][] = [[]];
  word.forEach((l, i) => {
    if (i && i < n && steps[i - 1].edge) out.push([]);
    out[out.length - 1].push(l);
  });
  return out;
}
const mid = (l: Letter) => (l.x0 + l.x1) / 2;
