import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import { visible } from './doc';
import type { Measure } from './measure';
import { dotOf, readMeasure, wordsOnly } from './measure-pdf';
import type { Box } from './pdfium';

/** Пометки, которые уже есть в файле: их оставили в другой программе или в нашей, но раньше */

export type NoteKind = 'highlight' | 'underline' | 'strike' | 'squiggly' | 'note' | 'ink' | 'text' | 'stamp' | 'shape' | 'file' | Measure['what'];

export interface Reply {
  author?: string;
  /** Миллисекунды, как у Date */
  date?: number;
  text: string;
}

export interface FileNote extends Reply {
  /** Страница с нуля */
  page: number;
  /** Место в списке пометок страницы: по нему её прячут и удаляют */
  at: number;
  kind: NoteKind;
  box: Box;
  /** Куски выделенного текста, а у остальных пометок сама рамка */
  boxes: Box[];
  color?: string;
  opacity?: number;
  /** Рисунок от руки: точки подряд x, y в координатах листа */
  strokes?: number[][];
  width?: number;
  /** Измерение: точки подряд x, y, его масштаб и кегль подписи */
  points?: number[];
  measure?: Measure;
  size?: number;
  replies: Reply[];
}

const N = (s: string) => PDFName.of(s);

const KINDS: Record<string, NoteKind> = {
  Highlight: 'highlight', Underline: 'underline', StrikeOut: 'strike', Squiggly: 'squiggly', Text: 'note', Ink: 'ink', FreeText: 'text', Stamp: 'stamp',
  Square: 'shape', Circle: 'shape', Line: 'shape', Polygon: 'shape', PolyLine: 'shape', Caret: 'note', FileAttachment: 'file',
};

const words = (v: unknown): string => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText().replace(/\r\n?/g, '\n').trim() : '');
const numbers = (v: unknown): number[] => (v instanceof PDFArray ? Array.from({ length: v.size() }, (_, i) => v.lookup(i)).map((x) => (x instanceof PDFNumber ? x.asNumber() : NaN)) : []);

function dateOf(v: unknown): number | undefined {
  if (!(v instanceof PDFString || v instanceof PDFHexString)) return undefined;
  const m = /(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:(Z)|([+-])(\d\d)'?(\d\d)?)?/.exec(v.decodeText());
  if (!m) return undefined;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map((x) => +(x ?? 0));
  const day = [y, (mo || 1) - 1, d || 1, h] as const;
  // Пояс не указан: считаем время здешним
  const at = m[7] || m[8] ? Date.UTC(...day, mi - (m[8] ? (m[8] === '-' ? -1 : 1) * (+m[9] * 60 + +(m[10] ?? 0)) : 0), s) : new Date(...day, mi, s).getTime();
  return Number.isFinite(at) && y > 1980 ? at : undefined;
}

/** Цвет записан серым, тремя красками экрана или четырьмя печатными */
function colorOf(c: number[]): string | undefined {
  if (![1, 3, 4].includes(c.length) || c.some((v) => !Number.isFinite(v))) return undefined;
  const rgb = c.length === 1 ? [c[0], c[0], c[0]] : c.length === 3 ? c : [0, 1, 2].map((i) => (1 - Math.min(1, c[i])) * (1 - Math.min(1, c[3])));
  return `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

const boxAround = (pts: [number, number][]): Box => {
  const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

const pairs = (list: number[], at: (x: number, y: number) => [number, number]) => Array.from({ length: Math.floor(list.length / 2) }, (_, i) => at(list[i * 2], list[i * 2 + 1]));

const RULERS: Record<string, Measure['what']> = { Line: 'length', PolyLine: 'path', Polygon: 'area' };

/** Отрезок или контур, у которого записан масштаб. Без масштаба это просто фигура. */
function ruler(a: PDFDict, what: Measure['what'] | undefined, dot: number, at: (x: number, y: number) => [number, number]): Pick<FileNote, 'points' | 'measure' | 'size'> | null {
  const scale = what && readMeasure(a.lookup(N('Measure')), dot);
  if (!scale) return null;
  const spots = pairs(numbers(a.lookup(N(what === 'length' ? 'L' : 'Vertices'))), at);
  // Контур бывает замкнут повтором первой точки
  if (what === 'area' && spots.length > 3 && Math.hypot(spots[0][0] - spots.at(-1)![0], spots[0][1] - spots.at(-1)![1]) < 0.01) spots.pop();
  if (spots.length < (what === 'area' ? 3 : 2) || spots.flat().some(Number.isNaN)) return null;
  const size = /([\d.]+)\s+Tf/.exec(words(a.lookup(N('DA'))));
  return { points: spots.flat(), measure: { what, ...scale, ...(dot !== 1 && { dot }) }, ...(size && +size[1] > 0 && { size: +size[1] }) };
}

export function readNotes(doc: PDFDocument): FileNote[] {
  return doc.getPages().flatMap((page, index) => {
    const annots = page.node.Annots();
    if (!annots?.size()) return [];
    const at = visible(page);
    const list: FileNote[] = [];
    const byRef = new Map<string, FileNote>();
    const answers: { to: string; reply: Reply }[] = [];
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      const sort = String(a.lookup(N('Subtype'))).slice(1);
      const measured = ruler(a, RULERS[sort], dotOf(page), at);
      const kind = measured?.measure!.what ?? KINDS[sort];
      if (!kind) continue;
      const said: Reply = { author: words(a.lookup(N('T'))) || undefined, date: dateOf(a.lookup(N('M'))) ?? dateOf(a.lookup(N('CreationDate'))), text: words(a.lookup(N('Contents'))) };
      const parent = a.get(N('IRT'));
      if (parent instanceof PDFRef) {
        // «Принято» и «Отклонено» тоже записаны ответами, но сказать им нечего
        if (said.text && !a.has(N('State'))) answers.push({ to: parent.toString(), reply: said });
        if (String(a.lookup(N('RT'))) !== '/Group') continue;
      }
      // Спрятанное автором не показываем. Ответы прячет и сам Acrobat: на листе им рисовать нечего.
      const flags = a.lookup(N('F'));
      if (flags instanceof PDFNumber && flags.asNumber() & 2) continue;
      const rect = numbers(a.lookup(N('Rect')));
      if (rect.length < 4 || rect.some((v) => !Number.isFinite(v))) continue;
      const box = boxAround(pairs(rect.slice(0, 4), at));
      const quads = numbers(a.lookup(N('QuadPoints')));
      const boxes = quads.length >= 8 && !quads.some(Number.isNaN) ? Array.from({ length: Math.floor(quads.length / 8) }, (_, k) => boxAround(pairs(quads.slice(k * 8, k * 8 + 8), at))) : [box];
      const ink = a.lookup(N('InkList'));
      const strokes = kind === 'ink' && ink instanceof PDFArray ? Array.from({ length: ink.size() }, (_, k) => pairs(numbers(ink.lookup(k)), at).flat()).filter((s) => s.length > 1 && !s.some(Number.isNaN)) : undefined;
      const border = a.lookup(N('BS'));
      const width = border instanceof PDFDict ? border.lookup(N('W')) : undefined;
      const opacity = a.lookup(N('CA'));
      const thick = width instanceof PDFNumber ? width.asNumber() : 1;
      const note: FileNote = {
        ...said, ...(measured && { ...measured, text: wordsOnly(said.text), width: thick }), page: index, at: i, kind, box, boxes, replies: [], color: colorOf(numbers(a.lookup(N('C')))),
        ...(opacity instanceof PDFNumber && opacity.asNumber() < 1 && { opacity: opacity.asNumber() }),
        ...(strokes && { strokes, width: thick }),
      };
      list.push(note);
      const ref = annots.get(i);
      if (ref instanceof PDFRef) byRef.set(ref.toString(), note);
    }
    for (const { to, reply } of answers) byRef.get(to)?.replies.push(reply);
    // Сверху вниз, как читают
    return list.sort((a, b) => (Math.abs(a.box.y - b.box.y) < 6 ? a.box.x - b.box.x : a.box.y - b.box.y));
  });
}

/** Удалить пометки по их местам в списке страницы: вместе с окошками комментариев и ответами */
export function dropNotes(page: PDFPage, places: number[]): void {
  const annots = page.node.Annots();
  if (!annots) return;
  const gone = new Set(places.map((i) => annots.get(i)).filter((x): x is PDFRef => x instanceof PDFRef).map(String));
  const ours = new Set(places);
  // Ответ на ответ тоже уходит: круг повторяем, пока есть что убирать
  for (let more = true; more;) {
    more = false;
    for (let i = 0; i < annots.size(); i++) {
      const [ref, a] = [annots.get(i), annots.lookup(i)];
      if (ours.has(i) || !(a instanceof PDFDict)) continue;
      const own = [a.get(N('IRT')), a.get(N('Parent'))];
      if (!own.some((x) => x instanceof PDFRef && gone.has(String(x))) || String(a.lookup(N('Subtype'))) === '/Widget') continue;
      ours.add(i);
      if (ref instanceof PDFRef) gone.add(String(ref));
      more = true;
    }
  }
  for (const i of [...ours].filter((x) => x < annots.size()).sort((a, b) => b - a)) annots.remove(i);
}
