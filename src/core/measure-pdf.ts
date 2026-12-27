import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFString, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import { digits, MM, perDot, scaleName, type Measure, type Unit } from './measure';
import { visible } from './doc';
import type { Box } from './pdfium';

/** Измерения и масштаб в самом PDF: словари Measure и Viewport из стандарта. Их понимают Acrobat и чертёжные программы. */

const N = (s: string) => PDFName.of(s);
const DOT = 25.4 / 72;

const text = (v: unknown): string => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : '');
const number = (v: unknown): number => (v instanceof PDFNumber ? v.asNumber() : NaN);

/** Единицы словами: у каждой программы свои сокращения */
const NAMES: [RegExp, Unit][] = [
  [/^(?:mm|мм|millim)/i, 'mm'], [/^(?:cm|см|centim|zentim)/i, 'cm'], [/^(?:km|км|kilom)/i, 'km'], [/^(?:m|м|meters?|metres?|метр\p{L}*)$/iu, 'm'],
  [/^(?:in|inch(?:es)?|″|"|дюйм\p{L}*)$/iu, 'in'], [/^(?:ft|foot|feet|′|'|фут\p{L}*)$/iu, 'ft'],
];
const unitOf = (v: unknown): Unit | undefined => {
  const s = text(v).trim().replace(/\.$/, '');
  return NAMES.find(([re]) => re.test(s))?.[1];
};

/** Во сколько раз точка этого листа крупнее обычной */
export const dotOf = (page: PDFPage): number => {
  const v = number(page.node.lookup(N('UserUnit')));
  return v > 0 && Number.isFinite(v) ? v : 1;
};

/** Международные обозначения: по ним считают другие программы */
export function measureDict(m: Measure): Record<string, unknown> {
  const format = (U: string, C: number) => ({ Type: 'NumberFormat', U: PDFHexString.fromText(U), C, F: 'D', D: 10 ** digits(m), FD: true, RT: PDFHexString.fromText('') });
  return { Type: 'Measure', Subtype: 'RL', R: PDFHexString.fromText(scaleName(m.by)), X: [format(m.unit, perDot(m))], D: [format(m.unit, 1)], A: [format(`${m.unit}²`, 1)] };
}

/** Масштаб из словаря. Единиц не узнали или масштаб не прямоугольный — считаем, что его нет. */
export function readMeasure(v: unknown, dot = 1): Pick<Measure, 'by' | 'unit'> | null {
  if (!(v instanceof PDFDict) || String(v.lookup(N('Subtype'))) === '/GEO') return null;
  const first = (k: string): PDFDict | undefined => {
    const list = v.lookup(N(k));
    const x = list instanceof PDFArray && list.size() ? list.lookup(0) : undefined;
    return x instanceof PDFDict ? x : undefined;
  };
  const x = first('X');
  const unit = unitOf(x?.lookup(N('U')));
  const by = unit && (number(x!.lookup(N('C'))) * MM[unit]) / (DOT * dot);
  if (!unit || !by || !(by > 0) || !Number.isFinite(by)) return null;
  // Масштаб мог пройти через чужое округление: 100,00000003 — это 100
  const whole = Math.round(by);
  return { by: Math.abs(by - whole) < whole * 1e-5 ? whole : by, unit: unitOf(first('D')?.lookup(N('U'))) ?? unit };
}

const NUMBER = /^[\s\d.,'’\u00a0\u202f/-]+/;
const SQUARE = /^(?:sq\.?\s*|кв\.?\s*)?\p{L}{1,6}\.?\s*[²2]?$/iu;
/** Первая строка заметки к измерению — сама величина. Её не печатал человек, поэтому в заметку она не попадает. */
export function wordsOnly(said: string): string {
  const [first, ...rest] = said.split('\n');
  const number = NUMBER.exec(first);
  return number && SQUARE.test(first.slice(number[0].length).trim()) ? rest.join('\n').trim() : said;
}

export interface PageScale extends Pick<Measure, 'by' | 'unit'> {
  page: number;
  /** Часть листа, на которой действует масштаб */
  box: Box;
}

/** Масштабы, записанные в самих листах: их оставляют чертёжные программы. Позже в списке — выше на листе. */
export function readScales(doc: PDFDocument): PageScale[] {
  return doc.getPages().flatMap((page, index) => {
    const list = page.node.lookup(N('VP'));
    if (!(list instanceof PDFArray)) return [];
    const at = visible(page);
    return Array.from({ length: list.size() }, (_, i) => list.lookup(i)).flatMap((v) => {
      const box = v instanceof PDFDict && v.lookup(N('BBox'));
      const m = v instanceof PDFDict && readMeasure(v.lookup(N('Measure')), dotOf(page));
      if (!m || !(box instanceof PDFArray) || box.size() < 4) return [];
      const [a, b] = [at(number(box.lookup(0)), number(box.lookup(1))), at(number(box.lookup(2)), number(box.lookup(3)))];
      const [x, y, w, h] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
      return w > 0 && h > 0 ? [{ page: index, box: { x, y, w, h }, ...m }] : [];
    });
  });
}

/** Листы с крупной точкой */
export const readDots = (doc: PDFDocument): Record<number, number> => Object.fromEntries(doc.getPages().flatMap((p, i) => (dotOf(p) === 1 ? [] : [[i, dotOf(p)]])));
