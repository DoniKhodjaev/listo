import { num, plural, t } from '@/i18n';
import { UserError } from './env';

export { plural };

/** Слова о страницах на всех языках программы, без значков над буквами: «última» и «ultima», «нечётные» и «нечетные» */
const SAYS = {
  all: /^(?:все|all|tod[ao]s?|alle|tout(?:es)?|tous)$/,
  odd: /^(?:нечет[а-я]*|odd|impar(?:es)?|ungerade|impaires?|impairs?)$/,
  even: /^(?:чет[а-я]*|even|par(?:es)?|gerade|paires?|pairs?)$/,
  first: /^(?:перв(?:ая|ый|ую|ой)?|first|primer[ao]?|primeir[ao]|erste|premiere?)$/,
  last: /^(?:посл(?:едн[а-я]*)?|last|ultim[ao]|letzte|derniere?)$/,
};

/**
 * Разбор диапазона страниц. Понимает: «1-3, 5, 8-», «-2» (до второй), «чет», «нечет»,
 * «последняя», «все», обратный порядок «9-1». Возвращает номера с нуля.
 */
export function parsePages(spec: string | undefined, count: number): number[] {
  const s = (spec ?? '').trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[–—]/g, '-');
  const all = Array.from({ length: count }, (_, i) => i);
  if (!s || SAYS.all.test(s)) return all;
  const out: number[] = [];
  for (const raw of s.split(/[,;\s]+(?![-])/).filter(Boolean)) {
    const part = raw.trim();
    if (SAYS.odd.test(part)) out.push(...all.filter((i) => i % 2 === 0));
    else if (SAYS.even.test(part)) out.push(...all.filter((i) => i % 2 === 1));
    else if (SAYS.last.test(part)) out.push(count - 1);
    else if (SAYS.first.test(part)) out.push(0);
    else if (/^\d+$/.test(part)) push(out, +part, count);
    else {
      const m = /^(\d*)-(\d*|\p{L}+)$/u.exec(part);
      if (!m || !(/^\d*$/.test(m[2]) || SAYS.last.test(m[2]))) throw new UserError(t`Не понял «${raw}» в номерах страниц. Пример: 1-3, 5, 8-`, 'pages');
      const a = m[1] ? +m[1] : 1;
      const b = /^\d+$/.test(m[2]) ? +m[2] : count;
      if (a > count && b > count) throw new UserError(t`Страницы ${part} нет: в файле ${count} стр.`, 'pages');
      const from = Math.min(Math.max(a, 1), count);
      const to = Math.min(Math.max(b, 1), count);
      if (from <= to) for (let i = from; i <= to; i++) out.push(i - 1);
      else for (let i = from; i >= to; i--) out.push(i - 1);
    }
  }
  return out;
}

function push(out: number[], page: number, count: number) {
  if (page < 1 || page > count) throw new UserError(t`Страницы ${page} нет: в файле ${count} стр.`, 'pages');
  out.push(page - 1);
}

/** То же, но без повторов и по порядку: для «к каким страницам применить» */
export function pageSet(spec: string | undefined, count: number): Set<number> {
  return new Set(parsePages(spec, count));
}

/** Номера с единицы → «1-3, 7» */
export function pageList(pages: number[]): string {
  const out: [number, number][] = [];
  for (const p of [...pages].sort((a, b) => a - b)) {
    if (out.length && p <= out.at(-1)![1] + 1) out.at(-1)![1] = p;
    else out.push([p, p]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
}

/** «1-3; 4-6; 7-» → несколько групп для разрезания */
export function parseGroups(spec: string, count: number): number[][] {
  const groups = spec
    .split(/[;\n]+/)
    .map((g) => g.trim())
    .filter(Boolean);
  const list = groups.length > 1 ? groups : spec.split(',').map((g) => g.trim()).filter(Boolean);
  if (!list.length) throw new UserError(t('Укажите, какие страницы вынести в отдельные файлы. Пример: 1-3, 4-6'), 'pages');
  return list.map((g) => parsePages(g, count));
}

export const pagesWord = (n: number) => `${n} ${plural(n, 'страница', 'страницы', 'страниц')}`;

export function baseName(name: string): string {
  return name.replace(/\.[^./\\]+$/, '');
}

export function humanSize(bytes: number): string {
  if (bytes < 1024) return t`${bytes} Б`;
  if (bytes < 1024 * 1024) return t`${Math.round(bytes / 1024)} КБ`;
  return t`${num((bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0))} МБ`;
}

/** Миллиметры в пункты PDF */
export const mm = (v: number) => (v * 72) / 25.4;

export const PAPER: Record<string, [number, number]> = {
  A2: [420, 594],
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  A6: [105, 148],
  B5: [176, 250],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
};

export function paperSize(id: string, landscape = false): [number, number] {
  const [w, h] = PAPER[id] ?? PAPER.A4;
  return landscape ? [mm(h), mm(w)] : [mm(w), mm(h)];
}
