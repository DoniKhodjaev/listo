import { toLine, type Block, type Line, type Word } from '@/core/layout';
import type { Box, Erase, ImageRef, Patch } from '@/core/pdfium';
import type { View } from '@/worker/views';
import { inside, type Point } from './geometry';

/** Место между буквами: строка, слово, сколько букв слова позади */
export interface Spot {
  line: number;
  word: number;
  at: number;
}

export interface TextPick {
  page: number;
  boxes: Box[];
  text: string;
}

const gapTo = (v: number, from: number, size: number) => Math.max(0, from - v, v - from - size);

/** Ближайшее место в тексте. far — на каком расстоянии от строк щелчок уже не про текст. */
export function spotAt(lines: Line[], [x, y]: Point, far = Infinity): Spot | null {
  let best = -1;
  let min = Infinity;
  lines.forEach((l, i) => {
    // По вертикали промах важнее: курсор идёт вдоль строки
    const d = gapTo(y, l.y, l.h) * 3 + gapTo(x, l.x, l.w);
    if (d < min) [min, best] = [d, i];
  });
  if (best < 0 || min > far) return null;
  const { words } = lines[best];
  let word = words.findIndex((w) => x < w.x + w.w);
  if (word < 0) return { line: best, word: words.length - 1, at: words.at(-1)!.text.length };
  const w = words[word];
  return { line: best, word, at: Math.max(0, Math.min(w.text.length, Math.round(((x - w.x) / w.w) * w.text.length))) };
}

const order = (a: Spot, b: Spot) => a.line - b.line || a.word - b.word || a.at - b.at;

/** Рамки и текст между двумя местами */
export function pickRange(lines: Line[], page: number, a: Spot, b: Spot): TextPick {
  const [from, to] = order(a, b) <= 0 ? [a, b] : [b, a];
  const boxes: Box[] = [];
  const text: string[] = [];
  for (let i = from.line; i <= to.line; i++) {
    const l = lines[i];
    let x0 = Infinity;
    let x1 = -Infinity;
    const part: string[] = [];
    l.words.forEach((w, k) => {
      const start = i === from.line && k === from.word ? from.at : i === from.line && k < from.word ? w.text.length : 0;
      const end = i === to.line && k === to.word ? Math.min(to.at, w.text.length) : i === to.line && k > to.word ? 0 : w.text.length;
      if (start >= end) return;
      const step = w.w / w.text.length;
      x0 = Math.min(x0, w.x + start * step);
      x1 = Math.max(x1, w.x + end * step);
      part.push(w.text.slice(start, end));
    });
    if (!part.length) continue;
    boxes.push({ x: x0, y: l.y, w: x1 - x0, h: l.h });
    text.push(part.join(' '));
  }
  return { page, boxes, text: text.join('\n') };
}

/** Весь текст страницы */
export const pickAll = (lines: Line[], page: number): TextPick => pickRange(lines, page, { line: 0, word: 0, at: 0 }, { line: lines.length - 1, word: lines.at(-1)!.words.length - 1, at: Infinity });

export function wordAround(lines: Line[], page: number, s: Spot): TextPick {
  return pickRange(lines, page, { ...s, at: 0 }, { ...s, at: lines[s.line].words[s.word].text.length });
}

/* ---------- Что можно взять со страницы и поправить ---------- */

export interface Item {
  key: string;
  box: Box;
  lines?: Line[];
  align?: 'left' | 'center' | 'right' | 'justify';
  image?: ImageRef;
  /** Насколько надпись подвинулась на снимке вслед за исправленным соседом. В самих строках место прежнее. */
  shift?: { dx: number; dy: number };
}

export const frameOf = (list: Box[]): Box => {
  const x = Math.min(...list.map((b) => b.x));
  const y = Math.min(...list.map((b) => b.y));
  return { x, y, w: Math.max(...list.map((b) => b.x + b.w)) - x, h: Math.max(...list.map((b) => b.y + b.h)) - y };
};

export function itemsOf(blocks: Block[], lines: Line[], images: ImageRef[], erase: Erase | undefined, by: 'block' | 'line' | 'word', moved: Patch[] = []): Item[] {
  const taken = [...(erase?.text ?? []), ...(erase?.scan ?? []).map((p) => p.word)];
  const gone = (w: Box) => taken.some((b) => inside(b, [w.x + w.w / 2, w.y + w.h / 2]));
  /** Строка без слов, которые уже взяли: куски до и после каждого из них */
  const parts = (l: Line): Line[] => {
    if (!l.words.some(gone)) return [l];
    const runs: Word[][] = [[]];
    for (const w of l.words) if (gone(w)) runs.push([]); else runs.at(-1)!.push(w);
    return runs.filter((r) => r.length).map(toLine);
  };
  const out: Item[] = images.filter((m) => !erase?.images?.includes(m.index)).map((image) => ({ key: `i${image.index}`, box: image.box, image }));
  const shiftOf = (w: Word) => moved.find((p) => p.to && inside(p.word, [w.x + w.w / 2, w.y + w.h / 2]))?.to;
  const put = (list: Line[], align: Item['align'] = 'left') => {
    if (!list.length) return;
    const shift = moved.length ? shiftOf(list[0].words[0]) : undefined;
    const seen = moved.length ? list.flatMap((l) => l.words).map((w) => { const { dx = 0, dy = 0 } = shiftOf(w) ?? {}; return { x: w.x + dx, y: w.y + dy, w: w.w, h: w.h }; }) : list;
    out.push({ key: `t${list[0].x.toFixed(1)}:${list[0].y.toFixed(1)}`, box: frameOf(seen), lines: list, align, ...(shift && { shift }) });
  };
  const single = (l: Line) => parts(l).forEach((p) => put([p]));
  if (by === 'word') lines.forEach((l) => l.words.forEach((w) => single(toLine([w]))));
  else if (by === 'line') lines.forEach(single);
  else {
    const used: Box[] = [];
    for (const b of blocks) {
      if (b.kind !== 'paragraph') continue;
      put(b.lines.flatMap(parts), b.align);
      used.push(...b.lines);
    }
    // Строки таблиц в абзацы не входят: их правят по ячейкам
    lines.filter((l) => !used.some((t) => inside(t, [l.x + l.w / 2, l.y + l.h / 2], 0.5))).forEach(single);
  }
  // Мелкое поверх крупного: абзац на фоне картинки должен ловиться первым
  return out.sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
}

/* ---------- Черта бланка под курсором ---------- */

/**
 * Ищет линию, на которую в бланке пишут: сплошную, пунктир или подчёркивания.
 * Работает по картинке, поэтому годится и для сканов.
 */
export async function ruleUnder(view: View, page: number, [x, y]: Point): Promise<{ y: number; x0: number; x1: number } | null> {
  const info = view.pages[page];
  const k = 3;
  const region = { x: Math.max(0, x - 120), y: Math.max(0, y - 7), w: 240, h: 26 };
  region.w = Math.min(region.w, info.width - region.x);
  region.h = Math.min(region.h, info.height - region.y);
  if (region.w < 30 || region.h < 6) return null;
  const bmp = await view.render(page, k, { region }, 5);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const { data, width, height } = g.getImageData(0, 0, c.width, c.height);
  const found = findRule(data, width, height, Math.round((x - region.x) * k), k);
  return found && { y: region.y + found.y / k, x0: region.x + found.x0 / k, x1: region.x + found.x1 / k };
}

export function findRule(data: Uint8ClampedArray, width: number, height: number, col: number, k: number): { y: number; x0: number; x1: number } | null {
  const dark = (px: number, py: number) => {
    const i = (py * width + px) * 4;
    return data[i + 3] > 60 && data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11 < 150;
  };
  const cover = (py: number, a: number, b: number) => {
    if (py < 0 || py >= height) return 0;
    let n = 0;
    for (let px = a; px <= b; px++) if (dark(px, py)) n++;
    return n / Math.max(1, b - a + 1);
  };
  for (let py = 0; py < height; py++) {
    // От курсора влево и вправо, перепрыгивая промежутки пунктира
    const walk = (dir: 1 | -1) => {
      let edge = col;
      for (let px = col; px >= 0 && px < width && Math.abs(px - edge) <= 5 * k; px += dir) if (dark(px, py)) edge = px;
      return edge;
    };
    const [x0, x1] = [walk(-1), walk(1)];
    if (x1 - x0 < 40 * k || cover(py, x0, x1) < 0.18) continue;
    // У строки текста рядом тоже темно, у черты сверху и снизу пусто
    if (cover(py - Math.round(2.2 * k), x0, x1) > 0.12 || cover(py + Math.round(2.6 * k), x0, x1) > 0.12) continue;
    return { y: py, x0, x1 };
  }
  return null;
}
