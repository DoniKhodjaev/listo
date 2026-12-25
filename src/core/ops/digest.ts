import { type OpCtx, type PdfFile, UserError } from '../env';
import { readFlow, type FlowBlock } from '../flow';
import { CONCLUSION, EMPTY, FACTS, LEANS, type FactKind } from '../lexicon';
import { Passage, type Spot } from '../passage';
import { sentenceSpans, tokens, type Token } from '../sentences';
import { tongue } from '../tongue';
import { t } from '@/i18n';

/**
 * Краткое содержание без нейросети: программа ничего не сочиняет, а выбирает из документа
 * самые весомые предложения. Поэтому у каждого есть страница и место на ней.
 */

export interface Pick {
  text: string;
  page: number;
  spots: Spot[];
  /** Номер раздела, −1 до первого заголовка */
  section: number;
  /** Порядок в документе */
  at: number;
}

export type { FactKind, Spot };

export interface Fact {
  kind: FactKind;
  text: string;
  page: number;
  spots: Spot[];
  /** Слова вокруг: о чём эта дата или сумма */
  before: string;
  after: string;
  /** Сколько раз встречается */
  count: number;
}

export interface Term {
  text: string;
  count: number;
  spots: Spot[];
}

export interface Digest {
  /** Предложения от самого важного к менее важным */
  picks: Pick[];
  /** Лучшее предложение каждого раздела */
  sections: { title: string; page: number; pick: number }[];
  /** Запасные предложения для разделов: на них ссылается pick */
  extra: Pick[];
  facts: Fact[];
  terms: Term[];
  /** Текст по страницам: его читает языковая модель */
  pages: string[];
  /** Страницы без текста */
  blank: number[];
  words: number;
  lang: string;
}

interface Sentence extends Pick {
  words: Token[];
  score: number;
  passage: Passage;
  from: number;
}

export async function digest(file: PdfFile, ctx: OpCtx): Promise<Digest> {
  const flow = await readFlow(file, { pictures: false, dropRunning: true, joinPages: false }, { ...ctx, progress: (d, l) => ctx.progress(d * 0.7, l) });
  const list: Passage[] = [];
  const pages: string[] = [];
  const blank: number[] = [];
  const titles: { title: string; page: number; passage: Passage }[] = [];
  const cells: Passage[] = [];
  let section = -1;
  for (const p of flow.pages) {
    pages[p.index] = p.blocks.map(plainText).filter(Boolean).join('\n\n');
    if (!/[\p{L}\p{N}]{2}/u.test(pages[p.index])) blank.push(p.index);
    p.blocks.forEach((b, k) => {
      if (b.kind === 'table') {
        // Строка таблицы — не предложение, но сроки и суммы чаще всего как раз в таблицах
        let row: Passage | null = null;
        let by = -99;
        for (const l of [...b.lines].sort((a, c) => (Math.abs(a.by - c.by) < a.size * 0.5 ? a.x - c.x : a.by - c.by))) {
          if (!row || Math.abs(l.by - by) > l.size * 0.5) cells.push((row = new Passage(section, 0, false)));
          row.add(l.words, p.index);
          by = l.by;
        }
        return;
      }
      if (b.kind !== 'paragraph') return;
      const words = b.lines.flatMap((l) => l.words);
      const last = list.at(-1);
      // Абзац, начатый на прошлой странице
      const goesOn = k === 0 && last && !last.heading && !b.heading && last.bits.at(-1)?.page === p.index - 1 && !/[.!?…:;]["»”)]*$/.test(last.text) && /^\p{Ll}/u.test(words[0]?.text ?? '');
      if (goesOn) return last.add(words, p.index);
      const one = new Passage(section, b.heading, !!last?.heading);
      one.add(words, p.index);
      if (b.heading) {
        if (one.text.length < 160) titles.push({ title: one.text, page: p.index, passage: one });
        one.section = section = titles.length - 1;
      }
      list.push(one);
    });
  }
  const all = pages.join('\n');
  if (!/[\p{L}]{2}/u.test(all)) throw new UserError(t`В «${file.name}» нет текста: похоже, это скан. Сначала распознайте его.`, 'no-text');

  const sentences: Sentence[] = [];
  for (const p of list) {
    if (p.heading || EMPTY.test(p.text)) continue;
    sentenceSpans(p.text).forEach(([from, to]) => {
      const text = p.text.slice(from, to).trim();
      const words = tokens(text);
      if (words.length < 4 && text.length < 24) return;
      sentences.push({ text, page: p.bits.find((b) => b.to > from)?.page ?? 0, spots: [], section: p.section, at: sentences.length, words, score: 0, passage: p, from });
    });
  }
  ctx.progress(0.75, t('Выбираю главное'));
  rank(sentences, titles.map((x) => x.title));
  const chosen = pickBest(sentences, 40);
  const show = (s: Sentence): Pick => ({ text: s.text, page: s.page, spots: s.passage.spots(s.from, s.from + s.text.length), section: s.section, at: s.at });
  const picks = chosen.map(show);
  const sections: Digest['sections'] = [];
  const extra: Pick[] = [];
  titles.forEach((x, i) => {
    const best = sentences.filter((s) => s.section === i).sort((a, b) => b.score - a.score)[0];
    if (best) sections.push({ title: x.title, page: x.page, pick: extra.push(show(best)) - 1 });
  });
  ctx.progress(0.9, t('Ищу даты и суммы'));
  return {
    picks, sections, extra, facts: findFacts([...list, ...cells]), terms: findTerms([...list, ...cells].filter((p) => !EMPTY.test(p.text))),
    pages: Array.from({ length: Math.max(pages.length, 1) }, (_, i) => pages[i] ?? ''), blank, words: tokens(all).length, lang: tongue(all),
  };
}

function plainText(b: FlowBlock): string {
  if (b.kind === 'table') return b.rows.map((r) => r.cells.map((c) => c.text).join(' | ')).join('\n');
  if (b.kind !== 'paragraph') return '';
  const p = new Passage(0, 0, false);
  p.add(b.lines.flatMap((l) => l.words), 0);
  return b.heading ? `${'#'.repeat(b.heading)} ${p.text}` : p.text;
}

/* ------------------------------ Что важнее ------------------------------ */

/** Предложение тем важнее, чем больше других говорят о том же. Дальше поправки: место, длина, заголовок. */
function rank(list: Sentence[], titles: string[]): void {
  if (!list.length) return;
  const df = new Map<string, number>();
  const sets = list.map((s) => new Set(s.words.filter((w) => !w.dull).map((w) => w.stem)));
  for (const set of sets) for (const w of set) df.set(w, (df.get(w) ?? 0) + 1);
  const N = list.length;
  const idf = (w: string) => Math.log(1 + N / df.get(w)!);
  const norm = sets.map((set) => Math.sqrt([...set].reduce((s, w) => s + idf(w) ** 2, 0)) || 1);

  // На больших документах связи считаем только между самыми содержательными предложениями
  const rich = [...list.keys()];
  if (N > 1600) {
    const mass = sets.map((set) => [...set].reduce((s, w) => s + Math.log(1 + df.get(w)!), 0) / Math.max(8, set.size));
    rich.sort((a, b) => mass[b] - mass[a]).length = 1600;
  }
  const where = new Map<string, number[]>();
  for (const i of rich) for (const w of sets[i]) if (df.get(w)! > 1) where.set(w, [...(where.get(w) ?? []), i]);
  const links = new Map<number, Map<number, number>>(rich.map((i) => [i, new Map()]));
  for (const [w, at] of where) {
    if (at.length > 400) continue;
    const v = idf(w) ** 2;
    for (let a = 0; a < at.length; a++) for (let b = a + 1; b < at.length; b++) {
      links.get(at[a])!.set(at[b], (links.get(at[a])!.get(at[b]) ?? 0) + v);
      links.get(at[b])!.set(at[a], (links.get(at[b])!.get(at[a]) ?? 0) + v);
    }
  }
  for (const [i, m] of links) for (const [j, v] of m) {
    const s = v / (norm[i] * norm[j]);
    if (s < 0.06) m.delete(j);
    else m.set(j, s);
  }
  const sum = new Map(rich.map((i) => [i, [...links.get(i)!.values()].reduce((a, b) => a + b, 0)]));
  let value = new Map(rich.map((i) => [i, 1]));
  for (let step = 0; step < 24; step++) {
    const next = new Map<number, number>();
    for (const i of rich) {
      let s = 0;
      for (const [j, v] of links.get(i)!) s += (v / sum.get(j)!) * value.get(j)!;
      next.set(i, 0.2 + 0.8 * s);
    }
    value = next;
  }
  const heads = new Set(titles.flatMap((x) => tokens(x)).filter((w) => !w.dull).map((w) => w.stem));
  list.forEach((s, i) => {
    const n = s.words.length;
    const solid = s.words.filter((w) => !w.dull).length;
    let v = value.get(i) ?? 0.1;
    v *= n < 6 ? 0.45 : n < 9 ? 0.8 : n > 60 ? 0.55 : n > 42 ? 0.8 : 1;
    if (solid < 3) v *= 0.4;
    if (i < Math.max(2, N * 0.04)) v *= 1.3;
    if (s.from === 0) v *= 1.12;
    if (s.passage.first) v *= 1.15;
    if (heads.size) v *= 1 + 0.5 * Math.min(1, [...sets[i]].filter((w) => heads.has(w)).length / 3);
    if (s.section >= 0 && CONCLUSION.test(titles[s.section])) v *= 1.45;
    if (LEANS.test(s.text)) v *= 0.7;
    if (/[:;]$/.test(s.text)) v *= 0.6;
    if (/\?$/.test(s.text)) v *= 0.7;
    if ((s.text.match(/\d/g)?.length ?? 0) > s.text.length * 0.2) v *= 0.5;
    if ((s.text.match(/\p{Lu}/gu)?.length ?? 0) > s.text.length * 0.3) v *= 0.5;
    if (!/[.!?…。！？]["»”)」』]*$/.test(s.text)) v *= 0.55;
    s.score = v;
  });
}

const likeness = (a: Set<string>, b: Set<string>) => {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / Math.min(a.size || 1, b.size || 1);
};

/** Берём лучшие по одному и не повторяем то, что уже сказано */
function pickBest(list: Sentence[], limit: number): Sentence[] {
  const rest = [...list].sort((a, b) => b.score - a.score).slice(0, 300).map((s) => ({ s, set: new Set(s.words.filter((w) => !w.dull).map((w) => w.stem)), near: 0 }));
  const out: Sentence[] = [];
  while (rest.length && out.length < limit) {
    let best = 0;
    rest.forEach((x, i) => { if (x.s.score * (1 - x.near) > rest[best].s.score * (1 - rest[best].near)) best = i; });
    const [one] = rest.splice(best, 1);
    if (one.near > 0.85) continue;
    out.push(one.s);
    for (const x of rest) x.near = Math.max(x.near, likeness(x.set, one.set) * 0.9);
  }
  return out;
}

/* ------------------------------ Ключевые слова ------------------------------ */

function findTerms(list: Passage[]): Term[] {
  interface Seen { count: number; forms: Map<string, number>; spots: Spot[] }
  const one = new Map<string, Seen>();
  const two = new Map<string, Seen>();
  const note = (map: Map<string, Seen>, key: string, form: string, p: Passage, from: number, to: number) => {
    const x: Seen = map.get(key) ?? { count: 0, forms: new Map(), spots: [] };
    map.set(key, x);
    x.count++;
    x.forms.set(form, (x.forms.get(form) ?? 0) + 1);
    if (x.count <= 200) x.spots.push(...p.spots(from, to));
  };
  for (const p of list) {
    const words = tokens(p.text);
    words.forEach((w, i) => {
      if (w.dull) return;
      note(one, w.stem, w.word, p, w.at, w.at + w.word.length);
      const next = words[i + 1];
      // Устойчивая пара: слова стоят рядом, между ними только пробел
      if (next && !next.dull && /^\s?$/.test(p.text.slice(w.at + w.word.length, next.at))) note(two, `${w.stem} ${next.stem}`, p.text.slice(w.at, next.at + next.word.length), p, w.at, next.at + next.word.length);
    });
  }
  const pairs = [...two].filter(([k, x]) => {
    const [a, b] = k.split(' ').map((s) => one.get(s)!.count);
    return x.count > 1 && x.count >= Math.min(a, b) * 0.5;
  });
  for (const [k, x] of pairs) for (const s of k.split(' ')) one.get(s)!.count -= x.count;
  const form = (x: Seen) => {
    const best = [...x.forms].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
    const low = best.toLowerCase();
    // С большой буквы слово остаётся, только если так написано почти везде
    const upper = [...x.forms].filter(([f]) => f[0] !== f[0].toLowerCase()).reduce((s, [, n]) => s + n, 0);
    return upper > x.count * 0.8 && upper > 1 ? best : low;
  };
  return [...pairs.map(([, x]) => ({ x, w: x.count * 1.8 })), ...[...one.values()].map((x) => ({ x, w: x.count }))]
    .filter(({ x }) => x.count > 1).sort((a, b) => b.w - a.w).slice(0, 14).map(({ x }) => ({ text: form(x), count: x.count, spots: x.spots }));
}

/* ------------------------------ Даты, суммы, сроки ------------------------------ */

function findFacts(list: Passage[]): Fact[] {
  const seen = new Map<string, Fact>();
  for (const p of list) for (const [kind, re] of FACTS) for (const m of p.text.matchAll(re)) {
    const text = m[0].trim();
    const at = m.index + m[0].indexOf(text);
    const key = `${kind} ${text.toLowerCase().replace(/[\s  ]+/g, ' ')}`;
    const old = seen.get(key);
    if (old) {
      old.count++;
      if (old.spots.length < 40) old.spots.push(...p.spots(at, at + text.length));
      continue;
    }
    const spots = p.spots(at, at + text.length);
    if (!spots.length) continue;
    seen.set(key, { kind, text, page: spots[0].page, spots, before: around(p.text.slice(0, at), -1), after: around(p.text.slice(at + text.length), 1), count: 1 });
  }
  return [...seen.values()];
}

/** Несколько слов рядом, не дальше границы предложения */
function around(s: string, side: 1 | -1): string {
  const spans = sentenceSpans(s);
  const near = side < 0 ? (/[.!?…]\s*$/.test(s) ? '' : s.slice(spans.at(-1)?.[0] ?? 0)) : s.slice(0, spans[0]?.[1] ?? s.length);
  if (near.length <= 70) return near;
  return side < 0 ? `…${near.slice(-68).replace(/^\S*\s/, '')}` : `${near.slice(0, 68).replace(/\s\S*$/, '')}…`;
}
