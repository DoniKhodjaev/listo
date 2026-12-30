/**
 * Что показать нейросети. На грязном листе она читает точнее Tesseract, но вдесятеро дольше, поэтому получает только
 * сомнительные места. Заодно здесь отсеивается текст, который просвечивает с оборота листа.
 */
import { hasTwin, isDigit, isLetter, scriptOf } from './alike';
import type { Script } from './alphabets';
import type { Sight } from './ink';
import type { Letter } from './letters';

/** Ниже этой уверенности Tesseract ошибается хотя бы раз на полсотни букв */
const SURE = 0.9;
/** Знаки, которые он охотно видит вместо других: «§» читает как «$», «²» как «?», линейку таблицы как «|», а «№» как «Ne» */
const ODD = /[$|?!*®©°~_\\=«‹›<>[\]{}^]|^N[eеoоsº]$/;

/** Уверенным Tesseract бывает и тогда, когда в числе проглотил запятую или принял «3» за «5», а по смыслу такую ошибку не заметить */
const NUMBER = /\p{Nd}/u;
const CODE = /\p{L}\p{Nd}|\p{Nd}\p{L}/u;

/** Куски полосы от и до. words — слова Tesseract слева направо, home — письмо, которым написан лист, или null, если чужое письмо не в диковинку */
export function doubts(look: Sight, words: Letter[][], home: Script | null): [number, number][] {
  const width = look.top.length;
  const edge = words.map((w): [number, number] => [w[0].x0, w[w.length - 1].x1]);
  const bad = words.map((w) => {
    const text = w.map((l) => l.c).join('');
    return w.some((l) => l.p < SURE || (home && (scriptOf(l.c) ?? home) !== home)) || ODD.test(text) || (home ? NUMBER : CODE).test(text) || ![...text].some((c) => isLetter(c) || isDigit(c));
  });
  /** Кончается ли слово i настоящим пробелом: Tesseract иногда рвёт слово посередине */
  const ends = (i: number) => i + 1 >= words.length || look.gaps.some(([a, b]) => b - a >= 9 && a >= edge[i][1] - 6 && b <= edge[i + 1][0] + 6);
  const spans: [number, number][] = [];
  words.forEach((_, i) => {
    if (!bad[i]) return;
    // Соседнее слово даёт нейросети разбег: по одной букве она угадывает хуже
    let [a, b] = [Math.max(0, i - 1), Math.min(words.length - 1, i + 1)];
    while (a > 0 && !ends(a - 1)) a--;
    while (b + 1 < words.length && !ends(b)) b++;
    spans.push([a ? (edge[a - 1][1] + edge[a][0]) / 2 : edge[a][0] - 8, b + 1 < words.length ? (edge[b][1] + edge[b + 1][0]) / 2 : edge[b][1] + 8]);
  });
  /** Кусок режем по белому и между словами. Место букв Tesseract меряет неточно: букву у разреза прочли бы оба, и в слове она встала бы дважды */
  const clear = (x: number, step: 1 | -1): number => {
    for (;;) {
      while (x > 0 && x < width && look.top[x] !== 255) x += step;
      const w = edge.find(([a, b]) => x > a && x < b);
      if (!w) return x;
      x = step > 0 ? Math.ceil(w[1]) : Math.floor(w[0]);
    }
  };
  // Краска, мимо которой Tesseract прошёл
  for (let x = 0, from = -1; x <= width; x++) {
    const lost = x < width && look.top[x] !== 255 && !edge.some(([a, b]) => x >= a - 8 && x <= b + 8);
    if (lost && from < 0) from = x;
    if (!lost && from >= 0) {
      if (x - from > 6) spans.push([clear(from - 60, -1), clear(x + 60, 1)]);
      from = -1;
    }
  }
  const out: [number, number][] = [];
  for (const [a, b] of spans.sort((p, q) => p[0] - q[0])) {
    const last = out[out.length - 1];
    if (last && a < last[1] + 40) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  const cut = out.map(([a, b]): [number, number] => [Math.max(0, Math.round(a)), Math.min(width, Math.round(b))]);
  return cut.reduce((s, [a, b]) => s + b - a, 0) > width * 0.6 ? [[0, width]] : cut;
}

/**
 * Какой модели показать кусок. Знающая кириллицу читает и латиницу, а латинская на русских буквах молчит. Поэтому на листе,
 * где больше латиницы, ей достаются только куски, в которых Tesseract не услышал русских букв. Близнецы не в счёт: русскую
 * «а» он видит и в английской формуле
 */
export function modelFor([from, to]: [number, number], words: Letter[][], home: Script): Script {
  const russian = (l: Letter) => scriptOf(l.c) === 'cyrillic' && !hasTwin(l.c);
  return words.flat().some((l) => russian(l) && l.x1 > from && l.x0 < to) ? 'cyrillic' : home;
}

/** Каким письмом написана большая часть листа. Верим только уверенно прочитанным буквам */
export function homeOf(strips: Letter[][][], scripts: readonly Script[]): Script {
  let score = 0;
  for (const words of strips) for (const w of words) for (const l of w) if (l.p > 0.8) score += scriptOf(l.c) === 'cyrillic' ? 1 : scriptOf(l.c) === 'latin' ? -1 : 0;
  return scripts.length === 1 ? scripts[0] : score < 0 ? 'latin' : 'cyrillic';
}

interface Shade { force: number; x: number; w: number }
/**
 * Куски строк, которые просвечивают с оборота: краска у них вчетверо бледнее, а прочесть их нельзя, они отражены.
 * Бледный, но чёткий текст остаётся: так печатают подписи и колонтитулы
 */
export function ghosts<C extends Shade>(strips: { cells: C[] }[], words: Letter[][][]): Set<C> {
  const list = strips.flatMap((s, i) => s.cells.map((cell) => ({ cell, i }))).sort((a, b) => a.cell.force - b.cell.force);
  // На листе с короткой запиской просвета бывает больше, чем текста, поэтому меряем по верхней четверти, а не по середине
  let rest = list.reduce((s, { cell }) => s + cell.w, 0) * 0.75;
  const usual = list.find(({ cell }) => (rest -= cell.w) < 0)?.cell.force ?? 1;
  const pale = list.filter(({ cell }) => cell.force < usual * 0.45);
  const heard = pale.flatMap(({ cell, i }) => words[i].flat().filter((l) => l.x0 >= cell.x - 4 && l.x1 <= cell.x + cell.w + 4 && cell.force >= usual * 0.15));
  const trust = heard.reduce((s, l) => s + l.p, 0) / Math.max(1, heard.length);
  return new Set(pale.filter(({ cell }) => trust < 0.75 || cell.force < usual * 0.15).map(({ cell }) => cell));
}
