/** Предложения, основы слов и служебные слова: на них держатся краткое содержание и поиск ответа в документе. */

import { MAYBE, NEVER, STOP } from './lexicon';

const END = /[.!?…]+["'»”’)\]]*(?=\s|$)|[。！？]+[」』”）]*/g;

/** Границы предложений в абзаце: пары «начало, конец» */
export function sentenceSpans(text: string): [from: number, to: number][] {
  const out: [number, number][] = [];
  let from = 0;
  const push = (to: number) => {
    const a = from + (/^\s*/.exec(text.slice(from, to))![0].length);
    if (/[\p{L}\p{N}]/u.test(text.slice(a, to))) out.push([a, to]);
    from = to;
  };
  for (const m of text.matchAll(END)) {
    const to = m.index + m[0].length;
    if (!/^[。！？]/.test(m[0]) && !ends(text, m.index, m[0], to, from)) continue;
    push(to);
  }
  if (from < text.length) push(text.length);
  return out;
}

function ends(text: string, at: number, mark: string, to: number, from: number): boolean {
  const next = /^\s+(\S+)/.exec(text.slice(to, to + 60))?.[1];
  if (!next) return true;
  const start = next.replace(/^[«"“„'(\[–—-]+/, '');
  if (/^\p{Ll}/u.test(start)) return false;
  if (!/^\./.test(mark) || mark.startsWith('...')) return true;
  const word = /(\S+)$/.exec(text.slice(Math.max(from, at - 40), at))?.[1].replace(/^[«"“„'(\[]+/, '') ?? '';
  const low = word.toLowerCase();
  // Инициалы: «А. Б. Иванов»
  if (/^\p{Lu}$/u.test(word)) return false;
  // Номер пункта в начале: «1. Предмет договора»
  if (/^[\d.]+$|^[a-zа-я]$/i.test(word) && !text.slice(from, at - word.length).trim()) return false;
  // «В 2026 г.» — ещё не предложение: слишком коротко
  if (MAYBE.has(low) && text.slice(from, at).trim().split(/\s+/).length < 5) return false;
  if (low === /* ru */ 'г' || low === /* ru */ 'гг') return /\d\s*$/.test(text.slice(from, at - word.length)) && /^[\p{Lu}\d]/u.test(start);
  if (low === 'no' || low === '№') return !/^\d/.test(start);
  if (NEVER.has(low)) return false;
  return !MAYBE.has(low) || /^\p{Lu}/u.test(start);
}

/* ---------- Слова ---------- */

const CYR = /(иями|иях|ями|ами|ием|иям|ией|ого|его|ому|ему|ыми|ими|ешь|ишь|ете|ите|ают|яют|уют|ить|ать|ять|еть|ать|ься|ться|тся|ется|ится|ость|ости|остью|ях|ах|ей|ой|ый|ий|ая|яя|ое|ее|ые|ие|ую|юю|ов|ев|ам|ям|ом|ем|им|ым|их|ых|ия|ью|ею|ою|ал|ил|ла|ло|ли|ет|ит|ют|ут|ат|ят|ю|а|я|о|е|и|ы|у|й|ь)$/;

/** Грубая основа слова: «договора» и «договором» дают одно и то же */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/ё/g, /* ru */ 'е');
  if (/^[а-яіїєґў]/.test(w)) {
    for (let i = 0; i < 2 && w.length > 4; i++) {
      const cut = w.replace(CYR, '');
      if (cut === w || cut.length < 3) break;
      w = cut;
    }
    return w.length > 8 ? w.slice(0, 8) : w;
  }
  w = w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’]s$/, '');
  if (w.length > 4) w = w.replace(/(ingly|edly|ings|ing|ies|ied|ed|es|ly|s|e|y)$/, (x, _y, at: number) => (at >= 3 ? '' : x));
  return w.length > 9 ? w.slice(0, 9) : w;
}

const DENSE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
let segmenter: Intl.Segmenter | null | undefined;

export interface Token {
  word: string;
  stem: string;
  at: number;
  /** Служебное слово, число или обрывок: в темы не годится */
  dull: boolean;
}

export function tokens(text: string): Token[] {
  const out: Token[] = [];
  const add = (word: string, at: number) => {
    const low = word.toLowerCase().replace(/ё/g, /* ru */ 'е');
    const dense = DENSE.test(word);
    out.push({ word, at, stem: dense ? word : stem(word), dull: STOP.has(low) || /^[\d.,]+$/.test(word) || (dense ? word.length < 2 : word.length < 3) });
  };
  if (DENSE.test(text)) {
    segmenter ??= typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
    if (segmenter) {
      for (const s of segmenter.segment(text)) if (s.isWordLike) add(s.segment, s.index);
      return out;
    }
  }
  for (const m of text.matchAll(/[\p{L}\p{N}]+(?:[-’'.][\p{L}\p{N}]+)*/gu)) add(m[0], m.index);
  return out;
}
