import type { Box } from '@/core/pdfium';
import { boxOf, type Point } from '@/editor/geometry';
import type { Row } from '@/editor/Stage';

/** Как листы стоят на экране и как их поворачивают. Файл от этого не меняется. */

/** Один лист в ряд, разворот или разворот с отдельной обложкой, как в книге */
export type Spread = 'one' | 'two' | 'cover';
/** На сколько повёрнут показ, по часовой стрелке */
export type Turn = 0 | 90 | 180 | 270;

interface Size {
  width: number;
  height: number;
}

export const turned = (p: Size, turn: Turn) => (turn % 180 ? { w: p.height, h: p.width } : { w: p.width, h: p.height });

/** Точка листа → место на повёрнутом показе */
export function toShown([x, y]: Point, { width, height }: Size, turn: Turn): Point {
  return turn === 90 ? [height - y, x] : turn === 180 ? [width - x, height - y] : turn === 270 ? [y, width - x] : [x, y];
}

/** Место на показе → точка листа */
export function toSheet([a, b]: Point, { width, height }: Size, turn: Turn): Point {
  return turn === 90 ? [b, height - a] : turn === 180 ? [width - a, height - b] : turn === 270 ? [width - b, a] : [a, b];
}

export const shownBox = (b: Box, page: Size, turn: Turn): Box => boxOf(toShown([b.x, b.y], page, turn), toShown([b.x + b.w, b.y + b.h], page, turn));

export function rowsOf(pages: Size[], spread: Spread, turn: Turn): Row[] {
  const size = (i: number) => turned(pages[i], turn);
  if (spread === 'one') return pages.map((_, i) => ({ pages: [i], ...size(i) }));
  const rows: Row[] = [];
  for (let i = 0; i < pages.length;) {
    const alone = (spread === 'cover' && !i) || i + 1 === pages.length;
    const [a, b] = [size(i), size(alone ? i : i + 1)];
    // Обложка стоит справа, последний лист без пары — слева: вторая половина разворота пустая
    const empty = alone ? (spread === 'cover' && !i ? { before: a.w } : { after: a.w }) : {};
    rows.push({ pages: alone ? [i] : [i, i + 1], w: a.w + b.w, h: Math.max(a.h, b.h), ...empty });
    i += alone ? 1 : 2;
  }
  return rows;
}
