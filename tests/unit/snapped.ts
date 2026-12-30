import { degrees, rgb, type PDFDocument, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';
import { env, type PdfFile, type Raster } from '@/core/env';
import { newPdf, savePdf } from '@/core/doc';
import { pageWords } from '@/core/layout';
import { withPdfium, type Box } from '@/core/pdfium';
import { findReplace } from '@/core/ops/decorate';
import { addWordsLayer, wordsFromGlyphs, type LayerWord } from '@/core/ops/text';
import { sheet } from './scan-page';
import { makePdf } from './fixtures';

/** Лист, который напечатали, сняли и распознали: на таких проверяем правку сканов */

export const [W, H] = [420, 300];
export const DPI = 200;
/**
 * right — x это правый край, full — строка растянута до этого места, angle — повёрнута против часовой стрелки,
 * kern — буквы в парах вроде «РА» и «Ус» сдвинуты друг к другу, как их ставят браузеры и LibreOffice
 */
export type Line = [text: string, x: number, y: number, size?: number, font?: string, o?: { right?: true; middle?: true; full?: number; angle?: number; color?: [number, number, number]; kern?: boolean }];

/** Сколько места в долях кегля занимает каждая буква, когда пары сдвинуты */
const steps = (font: PDFFont, text: string): number[] => {
  const kit = (font as unknown as { embedder: { font: { unitsPerEm: number; layout(t: string, f: Record<string, boolean>): { positions: { xAdvance: number }[] } } } }).embedder.font;
  return kit.layout(text, { kern: true, liga: false }).positions.map((p) => p.xAdvance / kit.unitsPerEm);
};

/** Лист с напечатанными строками */
const printed = (lines: Line[], { draw, skew = 0 }: Shot) => makePdf({
  pages: 1, size: [W, H],
  text: () => [],
  draw: async (doc, book) => {
    for (const [text, x, y, size = 11, name = 'Serif-Regular', o = {}] of lines) {
      const font = await book.file(name.endsWith('.ttf') ? name : `Liberation${name}.ttf`);
      const width = (t: string) => (o.kern ? steps(font, t).reduce((n, v) => n + v * size, 0) : font.widthOfTextAtSize(t, size));
      const words = o.full ? text.split(' ') : [text];
      const gap = o.full ? (o.full - x - words.reduce((n, w) => n + width(w), 0)) / (words.length - 1) : 0;
      let at = o.right ? x - width(text) : o.middle ? x - width(text) / 2 : x;
      for (const w of words) {
        const put = (t: string, x: number) => doc.getPage(0).drawText(t, { x, y: H - y, size, font, rotate: degrees(o.angle ?? 0), ySkew: degrees(skew), ...(o.color && { color: rgb(...o.color) }) });
        if (o.kern) steps(font, w).reduce((x, v, i) => (put([...w][i], x), x + v * size), at);
        else put(w, at);
        at += width(w) + gap;
      }
    }
    draw?.(doc.getPage(0));
  },
});

export interface Shot {
  tilt?: number;
  /** Насколько буквы завалены вправо, в градусах: так бывает, если снимать лист сбоку */
  skew?: number;
  /** Лист изогнут, как у корешка книги: на сколько пунктов ниже обычного лежит точка в столбце x */
  bent?: (x: number) => number;
  /** Чистый белый лист: без тени и зерна */
  plain?: boolean;
  /** Что распознаватель прочитал иначе. Пустая строка — не заметил вовсе. */
  rename?: Record<string, string>;
  /** Какую долю слова захватила его рамка */
  cut?: Record<string, number>;
  /** Во сколько раз рамки в слое выше самих букв */
  tall?: number;
  /** Угол, под которым слова записаны в слое, как это делают другие программы */
  slant?: boolean;
  /** На листе есть цветное: печать, подпись ручкой */
  colored?: boolean;
  draw?: (page: PDFPage) => void;
  /** Чем отличается этот draw от такого же с другими цветами: снимки запоминаем */
  seed?: string;
  /** Каким снимок попадает в файл. Обычно это JPEG во весь лист. */
  put?: (doc: PDFDocument, page: PDFPage, r: Raster) => Promise<void>;
}

const asJpeg: NonNullable<Shot['put']> = async (doc, page, r) => page.drawImage(await doc.embedJpg(await env().encodeImage(r, 'image/jpeg', 0.95)), { x: 0, y: 0, width: W, height: H });

/** Снять лист: наклон в градусах, тень и зерно бумаги, мягкие буквы */
async function taken(lines: Line[], o: Shot): Promise<{ r: Raster; words: LayerWord[] }> {
  const src = await printed(lines, o);
  const k = DPI / 72;
  const { big, words } = await withPdfium(src, (d) => ({ big: d.render(0, k * 2), words: wordsFromGlyphs(d.glyphs(0)) }));
  const [w, h] = [Math.round(W * k), Math.round(H * k)];
  const paper = o.plain ? null : sheet(w, h);
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const rad = ((o.tilt ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
  /** Яркость точки большого рисунка с плавным переходом между соседними */
  const light = (x: number, y: number, c: number) => {
    const [u, v] = [Math.max(0, Math.min(big.width - 2, x - 0.5)), Math.max(0, Math.min(big.height - 2, y - 0.5))];
    const [a, b] = [Math.floor(u), Math.floor(v)];
    const at = (i: number, j: number) => big.data[((b + j) * big.width + a + i) * 4 + c] / 255;
    return (at(0, 0) * (1 - u + a) + at(1, 0) * (u - a)) * (1 - v + b) + (at(0, 1) * (1 - u + a) + at(1, 1) * (u - a)) * (v - b);
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    const low = o.bent ? o.bent((x + 0.5) / k) * k : 0;
    for (let c = 0, sum = 0; c < 3; c++) {
      if (!c || o.colored) {
        sum = 0;
        for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
          const [u, v] = [(x + 0.5 + (i - 1) * 0.6 - w / 2) * 2, (y + 0.5 - low + (j - 1) * 0.6 - h / 2) * 2];
          sum += light(u * cos + v * sin + w, -u * sin + v * cos + h, c) * [1, 2, 1][i] * [1, 2, 1][j];
        }
      }
      data[p + c] = (paper ? paper.data[p + c] : 255) * (0.14 + 0.86 * (sum / 16));
    }
  }
  return { r: { width: w, height: h, data }, words };
}

/** Одни и те же листы нужны многим проверкам, а снимать их долго */
const known = new Map<string, ReturnType<typeof taken>>();

/** Лист, который сняли и распознали без ошибок */
export async function snap(lines: Line[], o: Shot = {}): Promise<PdfFile> {
  const key = JSON.stringify([lines, o.tilt, o.skew, o.plain, o.colored, o.seed, String(o.draw)]);
  if (!known.has(key)) known.set(key, taken(lines, o));
  const { r, words } = await known.get(key)!;
  const rad = ((o.tilt ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
  const doc = await newPdf();
  const page = doc.addPage([W, H]);
  await (o.put ?? asJpeg)(doc, page, r);
  await addWordsLayer(doc, page, words.map((v): LayerWord => {
    const turned = (px: number, py: number) => [(px - W / 2) * cos - (py - H / 2) * sin + W / 2, (px - W / 2) * sin + (py - H / 2) * cos + H / 2];
    const w = v.w * (o.cut?.[v.text] ?? 1);
    const text = o.rename?.[v.text] ?? v.text;
    if (o.slant && !v.angle) {
      const [x, y] = turned(v.x, v.by!);
      return { ...v, text, w, x, bx: x, y: y - v.h, by: y, angle: (o.tilt! + 360) % 360 };
    }
    const [x, y] = v.angle ? [v.x, v.by!] : [v.x + v.w / 2, v.by!];
    const [dx, lift] = turned(x, y).map((c, i) => c - [x, y][i]);
    const dy = lift + (o.bent?.(x + dx) ?? 0);
    return { ...v, text, w, x: v.x + dx, y: v.y + dy, by: v.by! + dy, ...(v.bx !== undefined && { bx: v.bx + dx }), size: v.size! * 1.12 * (o.tall ?? 1) };
  }));
  return { name: 'снимок.pdf', bytes: await savePdf(doc) };
}

export const swap = async (file: PdfFile, find: string, replace: string) => (await findReplace(file, { find, replace, matchCase: true, wholeWord: true }))[0].bytes;
export const shoot = (bytes: Uint8Array, scale = DPI / 72, page = 0) => withPdfium({ name: 'x', bytes }, (d) => d.render(page, scale));
export const words = (bytes: Uint8Array) => withPdfium({ name: 'x', bytes }, (d) => pageWords(d.glyphs(0)));
export const text = async (bytes: Uint8Array) => (await words(bytes)).sort((a, b) => Math.round(a.by - b.by) || a.x - b.x);
/** Насколько в среднем отличаются два снимка внутри рамки, в ступенях яркости */
export function apart(a: Raster, b: Raster, box: Box, k = DPI / 72): number {
  let [sum, n] = [0, 0];
  for (let y = Math.round(box.y * k); y < Math.min(a.height, (box.y + box.h) * k); y++) for (let x = Math.round(box.x * k); x < Math.min(a.width, (box.x + box.w) * k); x++) {
    const i = (y * a.width + x) * 4;
    sum += Math.abs(a.data[i] - b.data[i]);
    n++;
  }
  return sum / n;
}
