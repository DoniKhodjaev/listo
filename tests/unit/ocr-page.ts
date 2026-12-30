import type { ReadWord } from '@/core/ocr/blend';
import type { Letter } from '@/core/ocr/letters';
import type { TextLine } from '@/core/ocr/lines';
import { stripsOf, type Gray, type Strip } from '@/core/ocr/strips';
import { withPdfium } from '@/core/pdfium';
import { toGray } from '@/core/pixels';
import { makePdf } from './fixtures';

/** Строка нарисованного листа: идёт из точки (x, y) под углом turn. dot — кружок пункта слева от неё, pale — краска бледная, lines — черты: от и до, насколько ниже строки и какой толщины */
export interface Row { text: string; x: number; y: number; turn?: number; dot?: number; pale?: boolean; lines?: [from: number, to: number, off: number, thick: number][] }

export const [HIGH, LOW, WIDE, STEP] = [34, 24, 14, 20];
const way = ({ turn = 0 }: Row) => [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];

/** Лист, на котором буквы нарисованы брусками: заглавные выше строчных, у «р» хвост */
export function drawn(rows: Row[], [width, height] = [1200, 900]): { page: Gray; lines: TextLine[] } {
  const page: Gray = { data: new Uint8Array(width * height).fill(250), width, height };
  const lines = rows.map((row): TextLine => {
    const { text, x, y, dot, pale, lines = [] } = row;
    const [ux, uy] = way(row);
    const paint = (u0: number, u1: number, v0: number, v1: number, hit = (_u: number, _v: number) => true) => {
      for (let u = u0; u < u1; u += 0.5) for (let v = v0; v < v1; v += 0.5) if (hit(u, v)) page.data[Math.floor(y + u * uy + v * ux) * width + Math.floor(x + u * ux - v * uy)] = pale ? 215 : 20;
    };
    [...text].forEach((c, i) => c !== ' ' && paint(i * STEP, i * STEP + WIDE, c === c.toUpperCase() ? -HIGH : -LOW, c === 'р' ? 10 : 0));
    for (const [a, b, off, thick] of lines) paint(a, b, off, off + thick);
    if (dot) paint(-dot, -dot + 16, -26, -10, (u, v) => Math.hypot(u + dot - 8, v + 18) < 8);
    const from = x * ux + y * uy;
    return { ux, uy, from: from - (dot ?? 0) - 6, to: from + text.length * STEP + 2, bend: [y * ux - x * uy - 14], tall: 60 };
  });
  return { page, lines };
}

export function sheet(rows: Row[], size?: [number, number]): { page: Gray; strips: Strip[] } {
  const { page, lines } = drawn(rows, size);
  return { page, strips: stripsOf(page, lines) };
}

/** Чтение без ошибок: каждая буква стоит на своём месте полосы. Полосу, вырезанную с другого конца, прочесть нельзя */
export function read(s: Strip, rows: Row[], p = 0.95): ReadWord[] {
  return s.cells.flatMap((cell) => {
    const row = rows.find((r) => {
      const [ux, uy] = way(r);
      const u = r.x * ux + r.y * uy;
      return Math.abs(cell.line.ux - ux) < 0.01 && Math.abs(cell.line.uy - uy) < 0.01 && Math.abs(r.y * ux - r.x * uy - 14 - cell.line.bend[0]) < 20 && u > cell.from - 5 && u < cell.from + cell.w * cell.k;
    });
    if (!row) return [];
    const start = row.x * cell.line.ux + row.y * cell.line.uy;
    return [...row.text.matchAll(/\S+/g)].map((m): ReadWord => {
      const letters = [...m[0]].map((c, i): Letter => {
        const x0 = cell.x + (start + (m.index + i) * STEP - cell.from) / cell.k;
        return { c, p, x0, x1: x0 + WIDE / cell.k };
      });
      return { text: m[0], letters, trust: p };
    });
  });
}

/** Строка настоящими буквами, которую напечатали и сняли */
export interface Typed {
  font?: string;
  /** Кегль в пунктах и разрешение снимка */
  size?: number;
  dpi?: number;
  /** Черта: под какими буквами, насколько её верх ниже строки и какой она толщины, в долях кегля */
  under?: [from: number, to: number][];
  off?: number;
  thick?: number;
  /** Насколько снимок размыт, в точках */
  blur?: number;
  /** Ксерокопия: всё, что темнее, чёрное, остальное белое */
  copy?: number;
}
const known = new Map<string, Promise<Strip>>();
export function typed(text: string, o: Typed = {}): Promise<Strip> {
  const key = JSON.stringify([text, o]);
  if (!known.has(key)) known.set(key, print(text, o));
  return known.get(key)!;
}
async function print(text: string, { font = 'Serif-Regular', size = 12, dpi = 200, under = [], off = 0.09, thick = 0.05, blur = 0, copy }: Typed): Promise<Strip> {
  let wide = 0;
  const src = await makePdf({
    pages: 1, size: [560, 60], text: () => [],
    draw: async (doc, book) => {
      const face = await book.file(`Liberation${font}.ttf`);
      const at = (i: number) => 20 + face.widthOfTextAtSize(text.slice(0, i), size);
      doc.getPage(0).drawText(text, { x: 20, y: 30, size, font: face });
      for (const [a, b] of under) doc.getPage(0).drawRectangle({ x: at(a), y: 30 - (off + thick) * size, width: at(b) - at(a), height: thick * size });
      wide = at(text.length) - 20;
    },
  });
  const k = dpi / 72;
  const r = await withPdfium(src, (d) => d.render(0, k));
  const { width, height } = r;
  let data = toGray(r);
  // Два прохода по строкам и по столбцам: так расплывается снимок
  for (let pass = 0; pass < Math.ceil(blur) * 2; pass++) {
    const part = Math.min(1, blur - (pass >> 1)) / 4;
    const step = pass % 2 ? width : 1;
    const out = Uint8Array.from(data);
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      out[p] = data[p] * (1 - part * 2) + (data[p - step] + data[p + step]) * part;
    }
    data = out;
  }
  if (copy) data = data.map((v) => (v < copy ? 0 : 255));
  const tall = size * k;
  const page: Gray = { data, width, height };
  return stripsOf(page, [{ ux: 1, uy: 0, from: 20 * k, to: (20 + wide) * k, bend: [30 * k - tall * 0.34], tall }])[0];
}
