import type { Line } from '@/core/layout';
import type { Box } from '@/core/pdfium';
import type { View } from '@/worker/views';
import { inside } from '@/editor/geometry';
import { pickRange, spotAt, type Spot, type TextPick } from '@/editor/words';
import { toSheet, turned, type Turn } from './spread';
import { turnOf, useReader } from './state';

/** Выделение текста, которое переходит с листа на лист */

export interface Caret {
  page: number;
  /** Место между буквами. start и end — края листа, когда его текст ещё не прочитан или его нет. */
  spot: Spot | 'start' | 'end';
}

/* ---------- Строки листов под рукой ---------- */

const cache = new WeakMap<View, Map<number, Line[]>>();

/** Строки листа, если их уже прочитали */
export const linesNow = (view: View, page: number): Line[] | undefined => cache.get(view)?.get(page);

export async function loadLines(view: View, pages: number[]): Promise<void> {
  const got = cache.get(view) ?? new Map<number, Line[]>();
  cache.set(view, got);
  await Promise.all(pages.filter((p) => !got.has(p)).map((p) => view.lines(p).then((l) => got.set(p, l), () => got.set(p, []))));
}

/* ---------- Между двумя местами ---------- */

const FIRST: Spot = { line: 0, word: 0, at: 0 };
const last = (l: Line[]): Spot => ({ line: l.length - 1, word: l.at(-1)!.words.length - 1, at: Infinity });
const rank = (s: Caret['spot']): number[] => (s === 'start' ? [-1, 0, 0] : s === 'end' ? [Infinity, 0, 0] : [s.line, s.word, s.at]);

function ahead(a: Caret, b: Caret): boolean {
  if (a.page !== b.page) return a.page > b.page;
  const [x, y] = [rank(a.spot), rank(b.spot)];
  const i = x.findIndex((v, k) => v !== y[k]);
  return i >= 0 && x[i] > y[i];
}

export function between(lines: (page: number) => Line[] | undefined, a: Caret, b: Caret): TextPick[] {
  const [from, to] = ahead(a, b) ? [b, a] : [a, b];
  const out: TextPick[] = [];
  for (let p = from.page; p <= to.page; p++) {
    const l = lines(p);
    if (!l?.length) continue;
    const real = (c: Caret, edge: Spot) => (p !== c.page ? edge : c.spot === 'start' ? FIRST : c.spot === 'end' ? last(l) : c.spot);
    const part = pickRange(l, p, real(from, FIRST), real(to, last(l)));
    if (part.boxes.length) out.push(part);
  }
  return out;
}

export function pick(doc: string, view: View, from: Caret, to: Caret, touch = false): void {
  useReader.setState({ card: null, picked: { doc, from, to, touch, parts: between((p) => linesNow(view, p), from, to) } });
  const [a, b] = [Math.min(from.page, to.page), Math.max(from.page, to.page)];
  const wait = Array.from({ length: b - a + 1 }, (_, i) => a + i).filter((p) => !linesNow(view, p));
  // Листы, до которых ещё не долистали, дочитываем. За это время выделение могли поменять.
  if (wait.length) void loadLines(view, wait).then(() => { const now = useReader.getState().picked; if (now?.from === from && now.to === to) pick(doc, view, from, to, touch); });
}

export const pickedText = (): string => useReader.getState().picked?.parts.map((p) => p.text).join('\n') ?? '';

/** Слово или вся строка вокруг места */
export function around(lines: Line[], page: number, s: Spot, what: 'word' | 'line'): [Caret, Caret] {
  const { words } = lines[s.line];
  return what === 'word' ? [{ page, spot: { ...s, at: 0 } }, { page, spot: { ...s, at: words[s.word].text.length } }]
    : [{ page, spot: { line: s.line, word: 0, at: 0 } }, { page, spot: { line: s.line, word: words.length - 1, at: Infinity } }];
}

/* ---------- Под курсором ---------- */

export interface Under {
  page: number;
  /** Точка листа */
  at: [number, number];
}

/** Лист под курсором или ближайший к нему */
export function under(e: { clientX: number; clientY: number }, doc: string, view: View): Under | null {
  const own = (el: Element | null) => el?.closest<HTMLElement>(`.page-slot[data-doc="${doc}"]`);
  let slot = document.elementsFromPoint(e.clientX, e.clientY).map(own).find(Boolean) ?? null;
  if (!slot) {
    let min = Infinity;
    for (const s of document.querySelectorAll<HTMLElement>(`.page-slot[data-doc="${doc}"]`)) {
      const r = s.getBoundingClientRect();
      const d = Math.hypot(Math.max(0, r.left - e.clientX, e.clientX - r.right), Math.max(0, r.top - e.clientY, e.clientY - r.bottom));
      if (d < min) [min, slot] = [d, s];
    }
  }
  if (!slot) return null;
  const page = +slot.dataset.page!;
  const turn: Turn = turnOf(doc);
  const r = slot.getBoundingClientRect();
  const z = r.width / turned(view.pages[page], turn).w;
  return { page, at: toSheet([(e.clientX - r.left) / z, (e.clientY - r.top) / z], view.pages[page], turn) };
}

export function caretOf(view: View, { page, at }: Under): Caret {
  const lines = linesNow(view, page);
  return { page, spot: (lines?.length && spotAt(lines, at)) || (at[1] < view.pages[page].height / 2 ? 'start' : 'end') };
}

export function caretAt(e: { clientX: number; clientY: number }, doc: string, view: View): Caret | null {
  const u = under(e, doc, view);
  return u && caretOf(view, u);
}

/** Что написано под маркером */
export const textUnder = (lines: Line[], boxes: Box[]): string =>
  lines.map((l) => l.words.filter((w) => boxes.some((b) => inside(b, [w.x + w.w / 2, l.y + l.h / 2]))).map((w) => w.text).join(' ')).filter(Boolean).join(' ');
