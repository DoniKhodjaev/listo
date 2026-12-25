import type { Box } from './pdfium';
import { joint, type Block, type Word } from './layout';
import { sentenceSpans, tokens } from './sentences';

export interface Spot extends Box {
  page: number;
}

interface Bit {
  from: number;
  to: number;
  page: number;
  word: Word;
}

/** Абзац одной строкой; для каждого куска известно, где он на странице */
export class Passage {
  text = '';
  bits: Bit[] = [];
  constructor(public section = 0, public heading = 0, public first = false) {}

  add(words: Word[], page: number): void {
    for (const w of words) {
      // Перенос «дого- вор» читаем одним словом
      if (/\p{L}-$/u.test(this.text) && /^\p{Ll}/u.test(w.text) && this.bits.length) {
        this.text = this.text.slice(0, -1);
        this.bits.at(-1)!.to--;
      } else if (this.text) this.text += joint(this.text, w.text);
      this.bits.push({ from: this.text.length, to: this.text.length + w.text.length, page, word: w });
      this.text += w.text;
    }
  }

  /** Где на страницах стоит этот кусок строки: по полосе на каждую строку */
  spots(from: number, to: number): Spot[] {
    const out: (Spot & { by: number })[] = [];
    for (const b of this.bits) {
      if (b.to <= from || b.from >= to) continue;
      const w = b.word;
      const n = b.to - b.from || 1;
      const x = w.x + (w.w * Math.max(0, from - b.from)) / n;
      const right = w.x + (w.w * Math.min(n, to - b.from)) / n;
      const last = out.at(-1);
      if (last && last.page === b.page && Math.abs(last.by - w.by) < w.size * 0.4 && x >= last.x) {
        const y = Math.min(last.y, w.y);
        last.h = Math.max(last.y + last.h, w.y + w.h) - y;
        last.y = y;
        last.w = right - last.x;
      } else out.push({ page: b.page, x, y: w.y, w: right - x, h: w.h, by: w.by });
    }
    return out.map(({ by: _, ...s }) => ({ ...s, x: s.x - 1, y: s.y - 1, w: s.w + 2, h: s.h + 2 }));
  }
}

/** Где на странице сказано то же самое: предложение или строка таблицы с наибольшим числом общих слов */
export function whereSaid(blocks: Block[], page: number, said: string): Spot[] {
  const own = (s: string) => new Set(tokens(s).filter((w) => !w.dull || /\d/.test(w.word)).map((w) => w.stem));
  const words = own(said);
  let best: Spot[] = [];
  let top = 0;
  for (const b of blocks) {
    const rows = b.kind === 'table' ? b.lines.map((l) => l.words) : [b.lines.flatMap((l) => l.words)];
    for (const row of rows) {
      const p = new Passage();
      p.add(row, page);
      for (const [from, to] of b.kind === 'table' ? [[0, p.text.length]] : sentenceSpans(p.text)) {
        const set = own(p.text.slice(from, to));
        const both = [...words].filter((w) => set.has(w)).length;
        const score = both / Math.sqrt(Math.max(3, set.size));
        if (both > 1 && score > top) [top, best] = [score, p.spots(from, to)];
      }
    }
  }
  return best;
}
