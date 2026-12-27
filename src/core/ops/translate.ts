import { PDFArray, PDFDict, PDFHexString, PDFName, PDFString, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import { t } from '@/i18n';
import type { OpCtx, OutFile, PdfFile, Raster } from '../env';
import { FontBook, geometry, loadPdf, newPdf, pagesToForms, placeForm, savePdf, textWidth, type Face } from '../doc';
import { matchFamily } from '../fonts';
import { columnOf, pageBlocks, pageWords, paragraphSpans, toLine, type Align, type Line, type Paragraph, type Span, type TableBlock, type Word } from '../layout';
import { lead } from '../lead';
import { readLinks, readOutline, writeOutline, type OutlineNode } from '../outline';
import { pageSet } from '../pages';
import { Painter } from '../painter';
import { withPdfium, type Box, type Glyph } from '../pdfium';
import { rework } from '../rework';
import { linkTo } from './decorate';
import { listFields } from './forms';
import { openFlat, pdfOut, plain } from './organize';

/**
 * Перевод на месте исходного текста. Движок здесь ничего не переводит: он находит на странице
 * куски текста, запоминает, сколько вокруг них свободного места, и потом укладывает туда готовый перевод.
 */

export interface Style {
  font: string;
  bold: boolean;
  italic: boolean;
  color: string;
  /** Размер относительно основного текста куска */
  k: number;
  underline: boolean;
  href?: string;
}

/** Строка исходного текста: её сотрём */
interface Old extends Box {
  by: number;
  size: number;
  /** Точки или прочерк, а не слова */
  run?: true;
}

export interface Unit {
  page: number;
  /** Текст для переводчика. Слова другого начертания завёрнуты в <span i="номер стиля">. У продолжения абзаца пусто. */
  html: string;
  /** Где абзац продолжается: номер куска в соседней колонке или на следующей странице */
  next?: number;
  old: Old[];
  /** Подчёркивания, которые уходят вместе со словами */
  rules: Box[];
  styles: Style[];
  align: Align;
  size: number;
  leading: number;
  /** Сколько строк занимал исходный текст */
  lines: number;
  left: number;
  right: number;
  /** Базовая линия первой строки и нижний предел */
  y: number;
  bottom: number;
  indent: number;
  cell: boolean;
  /** Отточие до номера страницы или прочерк бланка сразу после текста */
  dots?: { char: string; from?: number; to: number; step: number };
  /** Текст нарисован на снимке: его надо закрыть цветом бумаги. Внутри слова и их ширина: по ним видно, каким шрифтом они набраны. */
  cover?: [text: string, w: number, size: number][];
}

export interface TranslatePlan {
  units: Unit[];
  /** Заголовки закладок и название документа, той же разметкой */
  titles: string[];
  /** Страницы, на которых нет ни одной буквы, с единицы */
  blank: number[];
  pages: number;
}

/** Кусок, пока его ещё можно склеить с продолжением */
interface Draft extends Unit {
  texts: Line[];
  /** Обычный абзац: он может продолжиться в другой колонке */
  prose: boolean;
  mark?: Mark;
}

/** Номер пункта перед абзацем. hangs — вторая строка стоит под текстом, а не под номером. */
interface Mark {
  x: number;
  hangs?: boolean;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const LETTER = /\p{L}/u;

export async function translatePlan(file: PdfFile, o: { pages?: string }, ctx: OpCtx): Promise<TranslatePlan> {
  const bytes = await plain(file);
  const doc = await loadPdf({ name: file.name, bytes });
  const links = readLinks(doc).filter((l) => l.url);
  const fields = (await listFields({ name: file.name, bytes }).catch(() => [])).flatMap((f) => f.places);
  const titles: string[] = [];
  const walk = (list: OutlineNode[]) => list.forEach((n) => { titles.push(escape(n.title)); walk(n.children); });
  walk(readOutline(doc));
  if (doc.getTitle()) titles.push(escape(doc.getTitle()!));
  return withPdfium({ name: file.name, bytes }, (d) => {
    const drafts: Draft[] = [];
    const blank: number[] = [];
    const list = [...pageSet(o.pages, d.pageCount)].sort((a, b) => a - b);
    for (const [n, page] of list.entries()) {
      ctx.progress(n / list.length, t`Разбираю страницу ${page + 1}`);
      const glyphs = d.glyphs(page);
      if (!glyphs.some((g) => LETTER.test(g.c))) {
        if (d.render(page, 0.4).data.some((v, i) => i % 4 !== 3 && v < 200)) blank.push(page + 1);
        continue;
      }
      const here = links.filter((l) => l.page === page);
      for (const g of here.length ? glyphs : []) {
        const [x, y] = [g.x + g.w / 2, g.y + g.h / 2];
        g.href = here.find(({ box: b }) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.url;
      }
      const cover = d.hiddenText(page);
      const { width, height } = d.page(page);
      const ground = new Ground(d.render(page, 2, { annots: false, ...(cover ? {} : { without: [1] }) }), 2);
      if (cover) ground.wipe(pageWords(glyphs));
      drafts.push(...pageDrafts(parted(glyphs), {
        page, width, height, cover, ground,
        rules: cover ? [] : d.paths(page).filter((b) => b.h < 1.8 && b.w > 3),
        fields: fields.filter((f) => f.page === page).map((f) => f.box),
      }));
    }
    thread(drafts);
    // У пункта в одну строку не видно, куда встанет вторая: смотрим на остальные пункты документа
    const hanging = drafts.filter((d) => d.mark?.hangs).length;
    const flat = drafts.filter((d) => d.mark?.hangs === false).length;
    for (const d of drafts) if (d.mark && d.mark.hangs === undefined && flat > hanging) {
      d.indent += d.left - d.mark.x;
      d.left = d.mark.x;
    }
    return { units: drafts.map(({ texts: _, prose: __, mark: ___, ...u }) => u), titles, blank, pages: list.length };
  });
}

/** Абзац, разорванный между колонками или страницами, переводим целиком: по половинке предложения смысл не понять */
function thread(list: Draft[]): void {
  const taken = new Set<number>();
  const text = (d: Draft) => paragraphSpans({ lines: d.texts } as Paragraph).map((x) => x.text).join('').trim();
  list.forEach((a, i) => {
    if (taken.has(i) || !a.prose || !openEnd(a, text(a))) return;
    const lines = [...a.texts];
    let from = i;
    for (;;) {
      const at = list[from];
      const to = list.findIndex((b, j) => j > from && j < from + 8 && !taken.has(j) && b.prose && Math.abs(b.size - a.size) < 0.4 && Math.abs(b.right - b.left - (at.right - at.left)) < 14
        && (b.page === at.page ? b.y < at.y - at.size * 3 && b.left > at.right - 4 : b.page === at.page + 1) && /^\p{Ll}/u.test(text(b)));
      if (to < 0) break;
      at.next = to;
      taken.add(to);
      list[to].html = '';
      lines.push(...list[to].texts);
      if (!openEnd(list[to], text(list[to]))) break;
      from = to;
    }
    if (a.next !== undefined) Object.assign(a, markup(lines, a.size, [...a.rules, ...list[a.next].rules]));
  });
}

const openEnd = (d: Draft, text: string) => /[\p{L}\p{N},–—-]$/u.test(text) && d.right - d.texts.at(-1)!.x - d.texts.at(-1)!.w < d.size * 4;

/** Разметка куска и таблица его начертаний */
function markup(lines: Line[], size: number, rules: Box[]): { html: string; styles: Style[] } {
  const ruled = new Set(lines.flatMap((l) => l.words.filter((w) => rules.some((r) => r.y > w.by - size * 0.05 && r.y < w.by + size * 0.3 && w.x + w.w / 2 > r.x && w.x + w.w / 2 < r.x + r.w))));
  const under = ruled.size > lines.flatMap((l) => l.words).length / 2;
  const spans = paragraphSpans({ lines } as Paragraph);
  const style = (x: Span): Style => ({
    font: matchFamily(x.font, x), bold: x.bold, italic: x.italic, color: x.color, k: Math.abs(x.size / size - 1) > 0.08 ? x.size / size : 1,
    underline: under || (!!x.href && ruled.size > 0), ...(x.href ? { href: x.href } : {}),
  });
  const styles: Style[] = [style([...spans].sort((a, b) => b.text.length - a.text.length)[0])];
  const html = spans.map((x) => {
    const inner = escape(x.text);
    if (!x.text.trim()) return inner;
    const st = JSON.stringify(style(x));
    let i = styles.findIndex((y) => JSON.stringify(y) === st);
    if (i < 0) i = styles.push(JSON.parse(st)) - 1;
    // Точка сразу после ссылки в неё не входит
    const [, a, body, z] = (x.href ? /^(\s*)([\s\S]*?)((?:[.,;:!?)»”]|&quot;)*\s*)$/ : /^(\s*)([\s\S]*?)(\s*)$/).exec(inner)!;
    return i && body ? `${a}<span i="${i}">${body}</span>${z}` : inner;
  }).join('').trim();
  return { html, styles };
}

/* ------------------------------ Что вокруг текста ------------------------------ */

/** Страница без букв: по ней видно, где линии таблицы, рамки и картинки */
/** Место, занятое буквами: от верха заглавных до хвостов под строкой. Рамки распознанных слов бывают уже самих букв. */
const inked = (b: { x: number; w: number; by: number; size: number }): Box => ({ x: b.x - b.size * 0.12, y: b.by - b.size * 0.92, w: b.w + b.size * 0.24, h: b.size * 1.2 });

class Ground {
  constructor(private r: Raster, private k: number) {}

  private each(b: Box, fn: (at: number) => void): void {
    const { width, height } = this.r;
    for (let y = Math.max(0, Math.round(b.y * this.k)); y < Math.min(height, Math.round((b.y + b.h) * this.k)); y++) {
      for (let x = Math.max(0, Math.round(b.x * this.k)); x < Math.min(width, Math.round((b.x + b.w) * this.k)); x++) fn((y * width + x) * 4);
    }
  }

  /** Самый частый цвет под текстом */
  paper(b: Box): number[] {
    const { data } = this.r;
    const seen = new Map<number, number[]>();
    this.each(b, (i) => {
      const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      const s = seen.get(key);
      if (s) { s[0] += data[i]; s[1] += data[i + 1]; s[2] += data[i + 2]; s[3]++; } else seen.set(key, [data[i], data[i + 1], data[i + 2], 1]);
    });
    const [x, y, z, n] = [...seen.values()].sort((a, z) => z[3] - a[3])[0] ?? [255, 255, 255, 1];
    return [x / n, y / n, z / n];
  }

  private alien(i: number, paper: number[]): boolean {
    const { data } = this.r;
    return Math.abs(data[i] - paper[0]) + Math.abs(data[i + 1] - paper[1]) + Math.abs(data[i + 2] - paper[2]) > 72;
  }

  /** На снимке текст и линии — одна картинка. Слова известны, поэтому закрашиваем их бумагой и остаёмся с линиями и рисунками. */
  wipe(words: Word[]): void {
    const { data, width } = this.r;
    for (const w of words) {
      const b = inked(w);
      const paper = this.paper(b);
      const across = Math.max(1, Math.round(b.w * this.k));
      const dark = new Map<number, number>();
      const row = (i: number) => Math.floor(i / 4 / width);
      this.each(b, (i) => { if (this.alien(i, paper)) dark.set(row(i), (dark.get(row(i)) ?? 0) + 1); });
      // Линейка таблицы проходит над буквами или под ними; посередине темно и от самих букв
      const [top, base] = [(w.by - w.size * 0.75) * this.k, (w.by + w.size * 0.05) * this.k];
      const ruled = (y: number) => (y < top || y > base) && (dark.get(y) ?? 0) > across * 0.6;
      this.each(b, (i) => { if (!ruled(row(i))) [data[i], data[i + 1], data[i + 2]] = paper; });
    }
  }

  /** Докуда от from в сторону to лежит чистая бумага. side — полоса поперёк хода. */
  reach(axis: 'x' | 'y', from: number, to: number, side: [number, number], paper: number[]): number {
    const { width, height } = this.r;
    const k = this.k;
    const step = Math.sign(to - from);
    if (!step) return from;
    const [a, z] = [Math.round(side[0] * k), Math.round(side[1] * k)];
    for (let p = Math.round(from * k); step > 0 ? p < to * k : p > to * k; p += step) {
      if (p < 0 || p >= (axis === 'x' ? width : height)) return p / k;
      for (let q = Math.max(0, a); q < Math.min(axis === 'x' ? height : width, z); q++) {
        if (this.alien((axis === 'x' ? q * width + p : p * width + q) * 4, paper)) return (p - step) / k;
      }
    }
    return to;
  }

  /** Проходит ли между двумя строками линия */
  line(x0: number, x1: number, y0: number, y1: number, paper: number[]): boolean {
    const { width } = this.r;
    const k = this.k;
    const [a, z] = [Math.round(x0 * k), Math.round(x1 * k)];
    for (let y = Math.round(y0 * k); y <= Math.round(y1 * k); y++) {
      let n = 0;
      for (let x = a; x < z; x++) if (this.alien((y * width + x) * 4, paper)) n++;
      if (n > (z - a) * 0.8) return true;
    }
    return false;
  }
}

/* ------------------------------ Куски текста ------------------------------ */

const DOT = /^[_.·…‗]$/u;
/** Прочерки и отточия отделяем от слов: их место на листе важнее, чем слово рядом */
function parted(glyphs: Glyph[]): Glyph[] {
  const out: Glyph[] = [];
  for (let i = 0; i < glyphs.length;) {
    const g = glyphs[i];
    let j = i + 1;
    if (DOT.test(g.c)) while (j < glyphs.length && glyphs[j].c === g.c && Math.abs(glyphs[j].by - g.by) < 1) j++;
    const run = glyphs.slice(i, j);
    const gap = { ...g, c: ' ', gen: true };
    out.push(...(run.length > (g.c === '…' ? 1 : 3) ? [gap, ...run, gap] : run));
    i = j;
  }
  return out;
}

const isRun = (w: Word) => /^(?:_{3,}|‗{3,}|\.{4,}|·{4,}|…{2,}|-{5,})$/u.test(w.text);
const isSpeck = (w: Word) => /^[_.·]$/u.test(w.text);
/** Пустые места в строке: сплошной прочерк или четыре точки подряд через пробел */
function gaps(words: Word[]): boolean[] {
  const out = words.map(isRun);
  for (let i = 0; i < words.length; i++) {
    let j = i;
    while (j < words.length && isSpeck(words[j])) j++;
    if (j - i >= 4) out.fill(true, i, j);
    i = Math.max(i, j - 1);
  }
  return out;
}

interface Piece {
  lines: Word[][];
  align: Align;
  left: number;
  right: number;
  indent: number;
  cell: boolean;
  dots?: Unit['dots'];
  mark?: Mark;
}

const span = (words: Word[]) => ({ x0: Math.min(...words.map((w) => w.x)), x1: Math.max(...words.map((w) => w.x + w.w)), y0: Math.min(...words.map((w) => w.y)), y1: Math.max(...words.map((w) => w.y + w.h)) });
const boxOf = (words: Word[]): Box => {
  const s = span(words);
  return { x: s.x0, y: s.y0, w: s.x1 - s.x0, h: s.y1 - s.y0 };
};
/** Соседние слова на одной линии стираем одной полосой. На снимке каждое отдельно: лист лежит с перекосом. */
function strips(words: Word[], apart: boolean): Old[] {
  const out: Word[][] = [];
  for (const w of words) {
    const p = out.at(-1)?.at(-1);
    if (!apart && p && Math.abs(p.by - w.by) < 0.3 && Math.abs(p.size - w.size) < 0.3 && isRun(p) === isRun(w)) out.at(-1)!.push(w);
    else out.push([w]);
  }
  return out.map((l) => ({ ...boxOf(l), by: l[0].by, size: l[0].size, ...(isRun(l[0]) ? { run: true } : {}) }));
}
/** Маркер списка или номер пункта остаётся на своём месте */
const marked = (words: Word[]) => words.length > 1 && !!lead(`${words.slice(0, 3).map((w) => w.text).join(' ')} `);

/** Строка с прочерками: переводим то, что между ними. Прочерк начинается сразу за подписью и кончается там же, где раньше. */
function brokenLine(l: Line, right: number): Piece[] {
  const empty = gaps(l.words);
  const out: Piece[] = [];
  for (let i = marked(l.words) ? 1 : 0; i < l.words.length;) {
    if (empty[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < l.words.length && !empty[j]) j++;
    let k = j;
    while (k < l.words.length && empty[k]) k++;
    const words = l.words.slice(i, j);
    const run = l.words.slice(j, k);
    const base = { align: 'left' as const, left: words[0].x, indent: 0, cell: true };
    if (!run.length) out.push({ ...base, lines: [words], right });
    else {
      const e = span(run);
      const char = run[0].text[0];
      // Отточие в оглавлении тянется от названия до номера страницы, прочерк в бланке уступает подписи не больше половины
      const toc = '.·…'.includes(char) && k === l.words.length - 1 && /^[\divxlc]+$/i.test(l.words[k].text);
      const limit = toc ? e.x1 - l.size * 1.5 : Math.max(e.x0, e.x1 - Math.max(40, (e.x1 - e.x0) * 0.5));
      const step = (e.x1 - e.x0) / Math.max(1, run.reduce((s, w) => s + w.text.length, 0));
      // Прочерк, который стоял вплотную к подписи, так и останется вплотную, а выровненный по соседям — на своём месте
      const apart = !toc && e.x0 - span(words).x1 > l.size * 0.8;
      out.push({ ...base, lines: [[...words, ...run]], right: limit - l.size * 0.25, dots: { char, to: e.x1, step, ...(apart ? { from: e.x0 } : {}) } });
    }
    i = k;
  }
  return out;
}

function fromParagraph(p: Paragraph): Piece[] {
  const out: Piece[] = [];
  let part: Line[] = [];
  const flush = () => {
    if (!part.length) return;
    const lines = part.map((l) => l.words);
    const flat = p.align === 'left' || p.align === 'justify';
    let first = lines[0][0].x;
    let sign: Mark | undefined;
    // По центру и по правому краю номер едет вместе с текстом: перевод другой длины иначе встал бы поверх него
    if (flat && part[0] === p.lines[0] && marked(lines[0])) {
      const [mark, next, third] = lines[0];
      const gap = next.x - mark.x - mark.w;
      // В растянутой строке пробел после номера широкий случайно, а вот табуляцию и висячий отступ сохраняем
      const stretched = third && Math.abs(third.x - next.x - next.w - gap) < p.size * 0.12 && !(lines[1] && lines[1][0].x > mark.x + p.size * 0.5);
      lines[0] = lines[0].slice(1);
      first = stretched && gap > p.size * 0.3 ? mark.x + mark.w + p.size * 0.28 : next.x;
      if (/\d/.test(mark.text)) sign = { x: mark.x, ...(lines[1] ? { hangs: lines[1][0].x > mark.x + p.size * 0.5 } : {}) };
    }
    const rest = lines.slice(1).map((l) => l[0].x);
    const left = Math.min(...(rest.length ? rest : [first]));
    out.push({ lines, align: p.align, left: flat ? Math.min(left, first) : p.left, right: p.right, indent: flat ? Math.max(0, first - Math.min(left, first)) : 0, cell: false, ...(sign ? { mark: sign } : {}) });
    part = [];
  };
  for (const l of p.lines) {
    if (!gaps(l.words).some(Boolean)) part.push(l);
    else {
      flush();
      out.push(...brokenLine(l, p.right));
    }
  }
  flush();
  return out;
}

function fromTable(tb: TableBlock, ground: Ground, limit: number): Piece[] {
  const columns = tb.columns.map((_, c) => tb.lines.filter((l) => columnOf(l, tb.columns) === c).sort((a, b) => a.by - b.by));
  const rowOf = (l: Line) => tb.lines.filter((x) => Math.abs(x.by - l.by) < l.size * 0.5);
  const out: Piece[] = [];
  columns.forEach((list, c) => {
    if (!list.length) return;
    const ruled = list.some((l, i) => i > 0 && ground.line(l.x, l.x + l.w, list[i - 1].y + list[i - 1].h, l.y, ground.paper(l)));
    const cells: Line[][] = [];
    for (const l of list) {
      const prev = cells.at(-1)?.at(-1);
      const tight = prev && Math.abs(prev.size - l.size) < 0.8 && l.y - (prev.y + prev.h) < l.size * 0.95;
      const row = rowOf(l);
      const goesOn = ruled ? prev && !ground.line(Math.max(l.x, prev.x), Math.min(l.x + l.w, prev.x + prev.w), prev.y + prev.h, l.y, ground.paper(l))
        : row.length < Math.max(2, tb.columns.length / 2) && !row.some((x) => columnOf(x, tb.columns) === 0 && c > 0);
      if (tight && goesOn) cells.at(-1)!.push(l);
      else cells.push([l]);
    }
    const edge = { left: Math.min(...list.map((l) => l.x)), right: Math.max(...list.map((l) => l.x + l.w)) };
    const near = (f: (l: Line) => number, to: number) => list.filter((l) => Math.abs(f(l) - to) < 2.5).length;
    const usual: Align = near((l) => l.x, edge.left) >= near((l) => l.x + l.w, edge.right) ? 'left' : 'right';
    const next = tb.columns[c + 1];
    const before = c ? tb.columns[c - 1] : Math.min(edge.left, tb.x);
    for (const cell of cells) {
      if (cell.some((l) => gaps(l.words).some(Boolean))) {
        out.push(...cell.flatMap((l) => brokenLine(l, next ? next - 4 : limit)));
        continue;
      }
      const lines = cell.map((l) => l.words);
      if (marked(lines[0])) lines[0] = lines[0].slice(1);
      const s = span(lines.flat());
      const sided = usual === 'left' ? Math.abs(s.x0 - edge.left) < 2.5 || lines[0] !== cell[0].words : Math.abs(s.x1 - edge.right) < 2.5;
      const centered = Math.abs((s.x0 + s.x1) / 2 - (edge.left + edge.right) / 2) < 3;
      const align: Align = sided ? usual : centered ? 'center' : Math.abs(s.x1 - edge.right) < 2.5 ? 'right' : 'left';
      const first = lines[0][0].x;
      const left = align === 'left' ? s.x0 : before;
      out.push({ lines, align, left, right: align === 'right' ? s.x1 : next ? next - 4 : limit, indent: align === 'left' ? first - left : 0, cell: true });
    }
  });
  return out;
}

interface Sheet {
  page: number;
  width: number;
  height: number;
  cover: boolean;
  ground: Ground;
  rules: Box[];
  fields: Box[];
}

function pageDrafts(glyphs: Glyph[], s: Sheet): Draft[] {
  const blocks = pageBlocks(glyphs, s.width);
  if (!blocks.length) return [];
  const all = blocks.flatMap((b) => b.lines);
  const margin = Math.max(18, Math.min(...all.map((l) => l.x)));
  const limit = s.width - margin;
  // Абзац в две строки по одной первой строке не отличить от набранного влево: смотрим, как набраны остальные
  const long = blocks.filter((b) => b.kind === 'paragraph' && b.lines.length > 2);
  const flush = (b: Paragraph) => b.lines.length === 2 && Math.abs(b.right - b.lines[0].x - b.lines[0].w) < 1.2;
  const justified = long.length ? long.filter((b) => (b as Paragraph).align === 'justify').length > long.length / 2 : blocks.filter((b) => b.kind === 'paragraph' && flush(b)).length > 1;
  const pieces = blocks.flatMap((b) => {
    if (b.kind === 'table') return fromTable(b, s.ground, Math.max(limit, b.x + b.w));
    if (justified && b.align === 'left' && !b.heading && (b.lines.length === 1 || flush(b))) b.align = 'justify';
    return fromParagraph(b);
  });
  const owner = new Map<Word, Piece | null>(all.flatMap((l) => l.words).map((w) => [w, null]));
  for (const p of pieces) for (const w of p.lines.flat()) owner.set(w, p);
  const words = [...owner];
  const out: Draft[] = [];
  for (const p of pieces) {
    const texts = (p.dots ? p.lines.map((l) => l.filter((_, i, a) => !gaps(a)[i])) : p.lines).map(toLine);
    if ((texts.map((l) => l.text).join('').match(/\p{L}/gu)?.length ?? 0) < 2) continue;
    const box = boxOf(texts.flatMap((l) => l.words));
    const size = [...texts].sort((a, b) => b.w - a.w)[0].size;
    const paper = s.ground.paper(box);
    const steps = texts.slice(1).map((l, i) => l.by - texts[i].by).sort((a, b) => a - b);

    /* Сколько места вокруг. Свободное место кончается там, где начинается чужое слово, поле формы или линия. */
    const foreign: Box[] = [...words.filter(([, own]) => own !== p).map(([w]) => w), ...s.fields];
    const band = foreign.filter((w) => w.y < box.y + box.h - 1 && w.y + w.h > box.y + 1);
    const wide = p.lines.length === 1 && !p.cell ? Math.max(p.right, limit) : p.right;
    const strip: [number, number] = [box.y + 0.5, box.y + box.h - 0.5];
    let right = Math.max(p.dots ? 0 : box.x + box.w, Math.min(wide, ...(p.dots ? [] : band).filter((w) => w.x > box.x + box.w - 1).map((w) => w.x - size * 0.4)));
    let left = Math.min(box.x, Math.max(p.left, ...band.filter((w) => w.x + w.w < box.x + 1).map((w) => w.x + w.w + size * 0.4)));
    if (p.align === 'left' || p.align === 'justify') left = Math.min(p.left, box.x);
    if (!p.dots) {
      const hit = s.ground.reach('x', box.x + box.w, right, strip, paper);
      if (hit < right) right = Math.max(box.x + box.w, hit - 2);
      const back = p.align === 'right' || p.align === 'center' ? s.ground.reach('x', box.x, left, strip, paper) : left;
      if (back > left) left = Math.min(box.x, back + 2);
    }
    if (p.align === 'center') {
      const middle = box.x + box.w / 2;
      const half = Math.max(box.w / 2, Math.min(middle - (p.cell ? left : Math.min(left, margin)), right - middle));
      [left, right] = [middle - half, middle + half];
    }
    const end = box.y + box.h;
    // Перевод часто длиннее. Расти вниз ему можно, но треть просвета до следующего абзаца оставляем: иначе заголовок прилипнет к чужому тексту
    const below = foreign.filter((w) => w.x < right && w.x + w.w > left && w.y > end - size * 0.3).map((w) => w.y - (p.cell ? size * 0.15 : Math.max(size * 0.4, (w.y - end) * 0.36)));
    let bottom = Math.max(end, Math.min(s.height - 12, ...below));
    const floor = s.ground.reach('y', end + 1, bottom, [Math.max(left, box.x), Math.min(right, box.x + box.w)], paper);
    if (floor < bottom) bottom = Math.max(end, floor - 1.5);
    const rules = s.rules.filter((r) => texts.some((l) => r.y > l.by - l.size * 0.05 && r.y < l.by + l.size * 0.3 && r.x > l.x - 2 && r.x + r.w < l.x + l.w + 2));
    out.push({
      page: s.page, ...markup(texts, size, rules), old: p.lines.flatMap((l) => strips(l, s.cover)), rules, align: p.align, size, leading: steps[steps.length >> 1] || size * 1.2, lines: texts.length,
      left, right, y: texts[0].by, bottom, indent: p.indent, cell: p.cell, ...(s.cover ? { cover: texts.flatMap((l) => l.words.map((w): [string, number, number] => [w.text, w.w, w.size])) } : {}), ...(p.dots ? { dots: p.dots } : {}),
      texts, prose: !p.cell && (p.align === 'left' || p.align === 'justify'), ...(p.mark ? { mark: p.mark } : {}),
    });
  }
  return out;
}

/* ------------------------------ Вёрстка перевода ------------------------------ */

interface Bit {
  text: string;
  s: number;
}
/** Слово целиком. Оно может состоять из кусков разного начертания: жирное слово и запятая после него. */
type Chunk = Bit[];

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decode = (s: string) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (all, k: string) => (k[0] === '#' ? String.fromCodePoint(/^#x/i.test(k) ? parseInt(k.slice(2), 16) : +k.slice(1)) : ENTITIES[k.toLowerCase()] ?? all));

export function readMarkup(html: string, styles: number): Chunk[] {
  const out: Chunk[] = [];
  let open = false;
  const stack = [0];
  for (const part of html.match(/<[^>]*>|[^<]+/g) ?? []) {
    if (part[0] === '<') {
      const i = /^<span i="(\d+)"/.exec(part);
      if (i) stack.push(+i[1] < styles ? +i[1] : 0);
      else if (part === '</span>' && stack.length > 1) stack.pop();
      continue;
    }
    for (const piece of decode(part).split(/([ \t\r\n]+)/)) {
      if (!piece) continue;
      if (!piece.trim() && !piece.includes('\u00a0')) {
        open = false;
        continue;
      }
      const bit = { text: piece, s: stack.at(-1)! };
      const last = out.at(-1);
      if (!open || !last) out.push([bit]);
      else if (last.at(-1)!.s === bit.s) last.at(-1)!.text += piece;
      else last.push(bit);
      open = true;
    }
  }
  return out;
}

const plainText = (html: string) => decode(html.replace(/<[^>]*>/g, ''));

/** Переводчик захватывает в ссылку соседний предлог или запятую. Возвращаем её ровно на адрес, а у обычных слов отрезаем знак в конце. */
export function settleLinks(words: Chunk[], u: Pick<Unit, 'html' | 'styles'>): Chunk[] {
  let out = words;
  u.styles.forEach((st, i) => {
    if (!st.href || !i) return;
    const said = decode(new RegExp(`<span i="${i}">([^<]*)</span>`).exec(u.html)?.[1] ?? '').trim();
    const at = /^\S*[@./]\S*$/.test(said) ? out.findIndex((c) => c.map((b) => b.text).join('').includes(said)) : -1;
    if (at >= 0) {
      const text = out[at].map((b) => b.text).join('');
      const from = text.indexOf(said);
      const own = [{ text: text.slice(0, from), s: 0 }, { text: said, s: i }, { text: text.slice(from + said.length), s: 0 }].filter((b) => b.text);
      out = out.map((c, k) => (k === at ? own : c.map((b) => (b.s === i ? { ...b, s: 0 } : b))));
      return;
    }
    out = out.map((c, k) => {
      const last = c.at(-1)!;
      const cut = last.s === i && !out[k + 1]?.some((b) => b.s === i) ? /^(.*[\p{L}\p{N}])([.,;:!?]+)$/u.exec(last.text) : null;
      return cut ? [...c.slice(0, -1), { text: cut[1], s: i }, { text: cut[2], s: 0 }] : c;
    });
  });
  return out;
}

/** Строки, которые легли в одну рамку */
interface Fit {
  unit: Unit;
  lines: Chunk[][];
  leading: number;
  /** Абзац продолжается в другой рамке: последнюю строку тоже растягиваем */
  open: boolean;
}

/** Один абзац перевода: он занимает одну рамку или несколько, если был разорван колонкой или страницей */
class Setter {
  readonly styles: Style[];
  readonly size: number;

  constructor(readonly frames: Unit[], private words: Chunk[], private faces: Face[]) {
    this.styles = frames[0].styles;
    this.size = frames[0].size;
  }

  face(i: number): Face {
    return this.faces[i];
  }
  width(c: Chunk, size: number): number {
    return c.reduce((s, b) => s + textWidth(this.faces[b.s], b.text, size * this.styles[b.s].k), 0);
  }
  space(size: number): number {
    return textWidth(this.faces[0], ' ', size);
  }
  length(line: Chunk[], size: number): number {
    return line.reduce((s, c) => s + this.width(c, size), 0) + this.space(size) * (line.length - 1);
  }

  private wrap(u: Unit, words: Chunk[], size: number): { lines: Chunk[][]; ok: boolean } {
    const full = u.right - u.left + 0.5;
    const lines: Chunk[][] = [[]];
    const gap = this.space(size);
    let at = u.indent;
    let ok = true;
    for (const c of words) {
      const w = this.width(c, size);
      const line = lines.at(-1)!;
      if (line.length && at + gap + w > full) {
        lines.push([c]);
        at = w;
      } else {
        at += (line.length ? gap : 0) + w;
        line.push(c);
      }
      if (at > full) ok = false;
    }
    return { lines, ok };
  }

  /** Уложить при таком уменьшении. Строки можно немного сблизить, но не слепить. */
  at(k: number): { fits: Fit[]; ok: boolean; lines: number } {
    const size = this.size * k;
    const fits: Fit[] = [];
    let words = this.words;
    let good = true;
    let count = 0;
    this.frames.forEach((u, i) => {
      const { lines, ok } = this.wrap(u, words, size);
      good &&= ok;
      const usual = u.leading * (k < 1 ? (1 + k) / 2 : 1);
      if (i < this.frames.length - 1) {
        const room = Math.max(1, Math.round(((u.lines - 1) * u.leading) / usual) + 1);
        const own = lines.slice(0, room);
        fits.push({ unit: u, lines: own, leading: usual, open: lines.length > room });
        words = lines.slice(room).flat();
        count += own.length;
        return;
      }
      count += words.length ? lines.length : 0;
      const fit: Fit = { unit: u, lines: words.length ? lines : [], leading: usual, open: false };
      fits.push(fit);
      if (lines.length <= u.lines) return;
      const most = (u.bottom - size * 0.24 - u.y) / (lines.length - 1);
      const least = size * Math.min(1.1, (u.leading / u.size) * 0.95);
      if (most < least) good = false;
      // Что не поместилось совсем, кладём с наименьшим шагом: пусть вылезет, но прочтётся
      fit.leading = Math.max(least, Math.min(usual, most));
    });
    return { fits, ok: good, lines: count };
  }

  /** Самый крупный кегль, при котором перевод помещается */
  best(top = 1): number {
    const [u] = this.frames;
    const had = this.frames.reduce((n, f) => n + f.lines, 0);
    if (had === 1) {
      const one = (u.right - u.left - u.indent) / this.length(this.words, this.size);
      // Подпись в одну строку лучше чуть уменьшить, чем разрывать на две
      if (one >= 0.86 && one < top) return one * 0.995;
    }
    // Чуть мельче, зато в столько же строк: отступы между абзацами останутся как были
    const now = this.at(top);
    if (now.ok && now.lines <= had) return top;
    for (let k = top - 0.02; k >= Math.min(0.9, top); k -= 0.02) {
      const x = this.at(k);
      if (x.ok && x.lines <= had) return k;
    }
    for (let k = top; k > 0.5; k -= 0.03) if (this.at(k).ok) return k;
    return 0.5;
  }
}

export interface Translated {
  bytes: Uint8Array;
  /** Страницы, где перевод пришлось сильно уменьшить, с единицы */
  tight: number[];
}

export async function applyTranslation(file: PdfFile, o: { units: Unit[]; texts: (string | null)[]; titles?: string[]; lang: string }, ctx: OpCtx): Promise<Translated> {
  const doc = await loadPdf({ name: file.name, bytes: await plain(file) });
  const jobs = o.units.flatMap((u, i) => {
    const html = u.html && o.texts[i];
    if (!html || !plainText(html).trim()) return [];
    const frames = [u];
    for (let n = u.next; n !== undefined; n = o.units[n].next) frames.push(o.units[n]);
    return [{ frames, words: settleLinks(readMarkup(html, u.styles.length), u) }];
  });
  const byPage = new Map<number, Unit[]>();
  for (const u of jobs.flatMap((j) => j.frames)) byPage.set(u.page, [...(byPage.get(u.page) ?? []), u]);

  const tones = new Map<Unit, Tones>();
  const snapped: number[] = [];
  await rework(doc, byPage.keys(), (d, at, i) => {
    const list = byPage.get(i)!;
    if (list.some((u) => u.cover)) {
      const shot = d.render(at, 3, { annots: false });
      for (const u of list) if (u.cover) tones.set(u, tonesOf(shot, 3, u.old));
      snapped.push(i);
    }
    d.removeInvisibleText(at, list.flatMap((u) => (u.cover ? u.old.map(inked) : [])));
    d.removeText(at, list.flatMap((u) => (u.cover ? [] : u.old.map(core))));
    const rules = list.flatMap((u) => u.rules);
    if (rules.length) d.removeObjects(at, [2], (b) => rules.some((r) => Math.abs(r.x - b.x) + Math.abs(r.y - b.y) + Math.abs(r.w - b.w) < 1));
    ctx.progress(0.3 * (i / doc.getPageCount()));
    return true;
  });

  /* Один шрифт на всё начертание: так в файл попадает один набор букв */
  const book = new FontBook(doc);
  for (const i of snapped) await dress(byPage.get(i)!.filter((u) => u.cover), tones);
  const need = new Map<string, { s: Style; text: Set<string> }>();
  const key = (s: Style) => `${s.font}|${+s.bold}|${+s.italic}`;
  for (const { frames: [u], words } of jobs) for (const b of words.flat()) {
    const s = u.styles[b.s];
    const n = need.get(key(s)) ?? { s, text: new Set<string>() };
    for (const ch of b.text) n.text.add(ch);
    need.set(key(s), n);
  }
  const faces = new Map<string, Face>();
  for (const [k, { s, text }] of need) faces.set(k, await book.cover(await book.face(s.font, s), [...text].join('')));
  const plainFace = await book.face();
  const setters = jobs.map((j) => new Setter(j.frames, j.words, j.frames[0].styles.map((s) => faces.get(key(s)) ?? plainFace)));

  /* Абзацы одного размера уменьшаем одинаково, чтобы страница не пестрила */
  const own = new Map(setters.map((s) => [s, s.best()]));
  const group = ({ frames: [u] }: Setter) => `${Math.round(u.size * 2)}|${+u.cell}|${+u.styles[0].bold}`;
  const common = new Map<string, number>();
  const gather = (name: (s: Setter) => string, pick: (list: number[], s: Setter) => number) => {
    const sets = new Map<string, Setter[]>();
    for (const s of setters) sets.set(name(s), [...(sets.get(name(s)) ?? []), s]);
    for (const [g, list] of sets) common.set(g, pick(list.map((s) => own.get(s)!).sort((a, b) => a - b), list[0]));
  };
  gather(group, (list) => Math.max(0.84, list[Math.floor(list.length * 0.2)]));
  // На одной странице разница в пару процентов заметна: равняемся на самый мелкий, если он не слишком мелкий
  const onPage = (s: Setter) => `${s.frames[0].page}/${group(s)}`;
  gather(onPage, ([least], s) => Math.min(common.get(group(s))!, least >= 0.88 ? least : 1));
  const ready = new Map<number, { fit: Fit; setter: Setter; size: number }[]>();
  const tight = new Set<number>();
  for (const setter of setters) {
    const top = Math.min(own.get(setter)!, common.get(onPage(setter))!);
    let k = top;
    let laid = setter.at(k);
    if (!laid.ok) laid = setter.at((k = setter.best(top)));
    for (const fit of laid.fits) {
      if (k < 0.62) tight.add(fit.unit.page + 1);
      ready.set(fit.unit.page, [...(ready.get(fit.unit.page) ?? []), { fit, setter, size: setter.size * k }]);
    }
  }

  let done = 0;
  for (const [i, list] of byPage) {
    const page = doc.getPage(i);
    const g = geometry(page);
    const p = new Painter(doc, g.vw, g.vh);
    for (const u of list) {
      const tone = tones.get(u);
      for (const b of tone?.boxes ?? []) p.rect(b.x, b.y, b.w, b.h, { fill: tone!.paper });
    }
    const fresh = (ready.get(i) ?? []).flatMap((r) => draw(p, r.fit, r.setter, r.size, tones.get(r.fit.unit)?.ink));
    placeForm(page, p.toForm(), { x: 0, y: 0, w: g.vw, h: g.vh });
    if (fresh.length) moveLinks(doc, page, list, fresh);
    ctx.progress(0.3 + (0.6 * ++done) / byPage.size);
  }
  if (o.titles?.length) {
    const nodes = readOutline(doc);
    let n = 0;
    const walk = (l: OutlineNode[]) => l.forEach((x) => { x.title = plainText(o.titles![n++] ?? '').trim() || x.title; walk(x.children); });
    walk(nodes);
    if (nodes.length) writeOutline(doc, nodes);
    if (o.titles[n]) doc.setTitle(plainText(o.titles[n]).trim());
  }
  doc.catalog.set(PDFName.of('Lang'), PDFString.of(o.lang));
  return { bytes: await savePdf(doc), tight: [...tight].sort((a, b) => a - b) };
}

/** Полоса, которую буквы пересекают всегда, а соседние строки — никогда: от запятой до середины строчных. Прочерк лежит ниже. */
const core = (b: Old): Box => {
  const low = b.h < b.size * 0.2 && b.y > b.by - b.size * 0.2;
  return { x: b.x + Math.min(0.4, b.w * 0.05), y: b.by - b.size * (low ? 0.15 : 0.55), w: b.w - Math.min(0.8, b.w * 0.1), h: b.size * (low ? 0.4 : 0.6) };
};

function draw(p: Painter, { unit: u, lines, leading, open }: Fit, setter: Setter, size: number, ink?: string): { box: Box; href: string }[] {
  const links: { box: Box; href: string }[] = [];
  lines.forEach((line, n) => {
    const y = u.y + n * leading;
    const from = u.left + (n ? 0 : u.indent);
    const w = setter.length(line, size);
    const room = u.right - from;
    const stretch = u.align === 'justify' && (open || n < lines.length - 1) && line.length > 1 && w < room ? (room - w) / (line.length - 1) : 0;
    let x = u.align === 'right' ? u.right - w : u.align === 'center' ? (u.left + u.right - w) / 2 : from;
    const space = setter.space(size);
    // Соседние слова одного начертания пишем одной надписью: так их потом проще искать и править
    const runs: { text: string; s: number; x: number; w: number }[] = [];
    line.forEach((c, k) => {
      for (const [m, b] of c.entries()) {
        const width = setter.width([b], size);
        const prev = runs.at(-1);
        const end = m === c.length - 1 && k < line.length - 1;
        if (prev && prev.s === b.s && !stretch) {
          prev.text += b.text + (end ? ' ' : '');
          prev.w = x + width - prev.x;
        } else runs.push({ text: b.text + (end ? ' ' : ''), s: b.s, x, w: width });
        x += width;
      }
      x += space + stretch;
    });
    for (const r of runs) {
      const st = setter.styles[r.s];
      const color = ink ?? st.color;
      p.text(setter.face(r.s), r.text, r.x, y, size * st.k, { color });
    }
    // Черта и ссылка идут одним куском через все слова одного начертания
    for (let i = 0; i < runs.length;) {
      let j = i;
      while (runs[j + 1]?.s === runs[i].s) j++;
      const st = setter.styles[runs[i].s];
      const [x0, x1] = [runs[i].x, runs[j].x + runs[j].w];
      if (st.underline) p.line(x0, y + size * 0.12, x1, y + size * 0.12, { stroke: ink ?? st.color, lineWidth: Math.max(0.5, size * 0.055), cap: 'butt' });
      if (st.href) links.push({ box: { x: x0, y: y - size * 0.9, w: x1 - x0, h: size * 1.15 }, href: st.href });
      i = j + 1;
    }
    if (u.dots && n === lines.length - 1) {
      const { char, to, step } = u.dots;
      const start = Math.max(u.dots.from ?? 0, x - space + size * (char === '_' ? 0.25 : 0.4));
      const one = textWidth(setter.face(0), char, u.size);
      const every = char === '_' ? one : Math.max(one, step);
      const count = Math.floor((to - start + every - one) / every + 0.01);
      if (count > 0) p.text(setter.face(0), char.repeat(count), to - count * every + (every - one), y, u.size, { color: ink ?? setter.styles[0].color, ...(every > one ? { charSpace: every - one } : {}) });
    }
  });
  return links;
}

/** Ссылка переезжает вместе со словами, на которых стояла */
function moveLinks(doc: PDFDocument, page: PDFPage, units: Unit[], fresh: { box: Box; href: string }[]): void {
  const annots = page.node.Annots();
  const boxes = units.flatMap((u) => u.old);
  const old = readLinks({ getPages: () => [page], catalog: doc.catalog, context: doc.context } as unknown as PDFDocument).filter((l) => l.url && boxes.some((b) => l.box.x < b.x + b.w && l.box.x + l.box.w > b.x && l.box.y < b.y + b.h && l.box.y + l.box.h > b.y));
  if (annots instanceof PDFArray) {
    for (let i = annots.size() - 1; i >= 0; i--) {
      const a = annots.lookup(i);
      const act = a instanceof PDFDict ? a.lookup(PDFName.of('A')) : undefined;
      const uri = act instanceof PDFDict ? act.lookup(PDFName.of('URI')) : undefined;
      if ((uri instanceof PDFString || uri instanceof PDFHexString) && old.some((l) => l.url === uri.decodeText())) annots.remove(i);
    }
  }
  for (const f of fresh) linkTo(doc, page, f.box, f.href);
}

interface Tones {
  paper: string;
  ink: string;
  /** Толщина штриха в пунктах: по ней узнаём жирный шрифт */
  stem: number;
  /** Чем закрыть старые строки */
  boxes: Box[];
}
function tonesOf(r: Raster, k: number, lines: Old[]): Tones {
  const full = lines.map(inked);
  const spot = (x: number, y: number) => (Math.min(r.height - 1, Math.max(0, y)) * r.width + Math.min(r.width - 1, Math.max(0, x))) * 4;
  const each = (b: Box, fn: (i: number) => void) => {
    for (let y = Math.round(b.y * k); y < (b.y + b.h) * k; y++) for (let x = Math.round(b.x * k); x < (b.x + b.w) * k; x++) fn(spot(x, y));
  };
  const bins = new Map<number, [number, number, number, number]>();
  let total = 0;
  for (const [n, b] of full.entries()) if (!lines[n].run) each(b, (i) => {
    const [x, y, z] = [r.data[i], r.data[i + 1], r.data[i + 2]];
    const key = ((x >> 4) << 8) | ((y >> 4) << 4) | (z >> 4);
    const bin = bins.get(key);
    if (bin) { bin[0] += x; bin[1] += y; bin[2] += z; bin[3]++; } else bins.set(key, [x, y, z, 1]);
    total++;
  });
  if (!total) return { paper: '#ffffff', ink: '#000000', stem: 0, boxes: [] };
  const mean = ([x, y, z, n]: number[]) => [x / n, y / n, z / n];
  const paper = mean([...bins.values()].sort((a, b) => b[3] - a[3])[0]);
  const off = (x: number, y: number, z: number) => Math.abs(x - paper[0]) + Math.abs(y - paper[1]) + Math.abs(z - paper[2]);
  // Краска — самая далёкая от бумаги сороковая часть: у краёв букв цвет уже смешан с бумагой
  const dark = [0, 0, 0, 0];
  for (const [, bin] of [...bins.values()].map((c) => [off(...(mean(c) as [number, number, number])), c] as const).sort((a, b) => b[0] - a[0])) {
    if (dark[3] > total / 40) break;
    bin.forEach((v, i) => { dark[i] += v; });
  }
  const ink = mean(dark);
  const most = off(ink[0], ink[1], ink[2]) || 1;
  /** Насколько точка закрашена, от 0 до 1 */
  const tint = (i: number) => Math.min(1, off(r.data[i], r.data[i + 1], r.data[i + 2]) / most);
  // Линейку таблицы под строкой не закрашиваем: она темна почти по всей ширине, а хвосты букв редки.
  // Подчёркивание тоже линия, но за пределы строки оно не выходит.
  const ruled = (i: number, y: number) => {
    const b = full[i];
    let n = 0;
    const [from, to] = [Math.round(b.x * k), Math.round((b.x + b.w) * k)];
    for (let x = from; x < to; x++) if (tint(spot(x, y)) > 0.5) n++;
    if (n <= (to - from) * 0.6) return false;
    const row = full.filter((_, j) => Math.abs(lines[j].by - lines[i].by) < lines[i].size * 0.5);
    const reach = (x: number, step: number) => {
      const end = step < 0 ? Math.min(...row.map((a) => a.x)) * k - 4 : Math.max(...row.map((a) => a.x + a.w)) * k + 4;
      let at = y;
      for (; step < 0 ? x > end : x < end; x += step) {
        const next = [at, at - 1, at + 1].find((v) => tint(spot(x, v)) > 0.5);
        if (next === undefined) return false;
        at = next;
      }
      return true;
    };
    return reach(from, -1) || reach(to, 1);
  };
  const strokes: number[] = [];
  const boxes = full.map((b, i) => {
    const { by, size } = lines[i];
    let [top, bottom] = [Math.round(b.y * k), Math.round((b.y + b.h) * k)];
    for (let y = Math.round((by + size * 0.05) * k); y <= bottom; y++) if (ruled(i, y)) bottom = y - 2;
    for (let y = Math.round((by - size * 0.75) * k); y >= top; y--) if (ruled(i, y)) top = y + 2;
    // Посередине строчных букв почти все штрихи прямые, поэтому середина их ширин и есть толщина. Края штриха серые, их считаем долями.
    if (!lines[i].run) for (let y = Math.round((by - size * 0.4) * k); y < (by - size * 0.1) * k; y++) {
      let [run, peak] = [0, 0];
      for (let x = Math.round(b.x * k); x <= (b.x + b.w) * k; x++) {
        const v = tint(spot(x, y));
        if (v > 0.2) [run, peak] = [run + v, Math.max(peak, v)];
        else {
          if (peak > 0.6) strokes.push(run);
          [run, peak] = [0, 0];
        }
      }
    }
    // Промежуток до следующего слова тоже: по нему идёт подчёркивание
    const next = full[i + 1];
    const w = next && Math.abs(lines[i + 1].by - by) < size * 0.3 && next.x > b.x && next.x - b.x - b.w < size * 3 ? Math.max(b.w, next.x - b.x) : b.w;
    return { x: b.x, y: top / k, w, h: (bottom - top) / k };
  });
  const hex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  return { paper: hex(paper), ink: hex(ink), stem: middle(strokes) / k, boxes };
}

const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;

/**
 * На снимке шрифт не подписан, но его выдают сами слова. Семейство: у своего шрифта ширина слов расходится меньше всего.
 * Размер — по той же ширине, жирность — по толщине штрихов.
 */
async function dress(units: Unit[], tones: Map<Unit, Tones>): Promise<void> {
  const book = new FontBook(await newPdf());
  let best = { id: 'arial', off: Infinity };
  const long = (u: Unit) => u.cover!.filter(([text]) => [...text].length > 2);
  for (const id of ['arial', 'times', 'courier']) {
    const face = await book.face(id);
    let [off, count] = [0, 0];
    for (const u of units) {
      const list = long(u).map(([text, w, size]) => [w / textWidth(face, text, size), text.length] as const);
      const total = list.reduce((s, [, n]) => s + n, 0);
      const mean = list.reduce((s, [r, n]) => s + r * n, 0) / total;
      if (list.length > 1) for (const [r, n] of list) [off, count] = [off + Math.abs(r / mean - 1) * n, count + n];
    }
    if (count && off / count < best.off) best = { id, off: off / count };
  }
  const light = await book.face(best.id);
  const heavy = await book.face(best.id, { bold: true });
  // Рамка слова кончается вместе с краской, а ширина в шрифте включает поля крайних букв
  const size = (u: Unit, face: Face) => middle((long(u).length ? long(u) : u.cover!).map(([text, w]) => w / Math.max(0.1, textWidth(face, text, 1) - 0.07)));
  const thick = new Map(units.map((u) => [u, tones.get(u)!.stem / (size(u, light) || u.size)]));
  const usual = middle(units.flatMap((u) => u.cover!.map(() => thick.get(u)!)));
  for (const u of units) {
    const bold = thick.get(u)! > usual * 1.18;
    u.size = size(u, bold ? heavy : light) || u.size;
    for (const s of u.styles) Object.assign(s, { font: best.id, bold, italic: false });
  }
}

/** Развороты: слева страница первого файла, справа та же страница второго */
export async function sideBySide(a: PdfFile, b: PdfFile, o: { name: string; pages?: string }): Promise<OutFile[]> {
  const doc = await newPdf();
  const [left, right] = await Promise.all([a, b].map((f) => openFlat(f)));
  const list = [...pageSet(o.pages, left.getPageCount())].sort((x, y) => x - y);
  const forms = await Promise.all([left, right].map((d) => pagesToForms(doc, list.map((i) => d.getPage(i)))));
  list.forEach((_, i) => {
    const [l, r] = [forms[0][i], forms[1][i]];
    const page = doc.addPage([l.width + r.width, Math.max(l.height, r.height)]);
    placeForm(page, l, { x: 0, y: 0, w: l.width, h: l.height });
    placeForm(page, r, { x: l.width, y: 0, w: r.width, h: r.height });
  });
  return [pdfOut(o.name, await savePdf(doc))];
}
