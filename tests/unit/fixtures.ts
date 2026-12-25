import { PDFName, PDFString, degrees, rgb, type PDFDocument } from '@cantoo/pdf-lib';
import { FontBook, newPdf, savePdf } from '@/core/doc';
import { writeOutline, type OutlineNode } from '@/core/outline';
import { checkPdf } from '@/core/qpdf';
import { withPdfium } from '@/core/pdfium';
import type { PdfFile } from '@/core/env';
import { encodePng } from './node-env';

export interface Spec {
  name?: string;
  pages?: number;
  size?: [number, number];
  rotate?: number;
  /** Номера пустых страниц */
  blank?: number[];
  text?: (page: number) => string[];
  outline?: OutlineNode[];
  draw?: (doc: PDFDocument, book: FontBook) => Promise<void> | void;
}

export async function makePdf(s: Spec = {}): Promise<PdfFile> {
  const doc = await newPdf();
  const book = new FontBook(doc);
  const font = await book.file('LiberationSerif-Regular.ttf');
  const n = s.pages ?? 3;
  for (let i = 0; i < n; i++) {
    const page = doc.addPage(s.size ?? [595.28, 841.89]);
    if (s.rotate) page.setRotation(degrees(s.rotate));
    if (s.blank?.includes(i)) continue;
    const lines = s.text?.(i) ?? [`Страница ${i + 1}`, 'Настоящий договор составлен в двух экземплярах,', 'имеющих одинаковую юридическую силу.'];
    lines.forEach((t, k) => page.drawText(t, { x: 60, y: page.getHeight() - 80 - k * 24, size: k ? 13 : 20, font, color: rgb(0.1, 0.1, 0.15) }));
  }
  if (s.outline) writeOutline(doc, s.outline);
  await s.draw?.(doc, book);
  return { name: s.name ?? 'тест.pdf', bytes: await savePdf(doc) };
}

/** Картинка с цветным узором: годится и для PNG, и для сжатия */
export function samplePng(w = 400, h = 300): Uint8Array {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      data[p] = (x * 255) / w;
      data[p + 1] = (y * 255) / h;
      data[p + 2] = ((x ^ y) & 31) * 8;
      data[p + 3] = 255;
    }
  }
  return encodePng({ width: w, height: h, data });
}

/** Файл цел по мнению qpdf, и страниц ровно столько, сколько ждём */
export async function inspect(bytes: Uint8Array, password?: string) {
  const file = { name: 'out.pdf', bytes, password };
  const info = await withPdfium(file, (d) => ({
    pages: d.pageCount,
    sizes: d.pages().map((p) => [Math.round(p.width), Math.round(p.height)]),
    text: Array.from({ length: d.pageCount }, (_, i) => d.text(i).trim()),
  }));
  const check = password ? { ok: true, log: '' } : await checkPdf(bytes);
  return { ...info, ...check };
}

/** Доля тёмных точек в прямоугольнике страницы (доли 0..1) */
export async function darkness(bytes: Uint8Array, page: number, x: number, y: number, w: number, h: number, level = 128): Promise<number> {
  return withPdfium({ name: 'x', bytes }, (d) => {
    const r = d.render(page, 1);
    let dark = 0;
    let n = 0;
    for (let yy = Math.floor(y * r.height); yy < Math.floor((y + h) * r.height); yy++) {
      for (let xx = Math.floor(x * r.width); xx < Math.floor((x + w) * r.width); xx++) {
        const p = (yy * r.width + xx) * 4;
        if (r.data[p] * 0.3 + r.data[p + 1] * 0.59 + r.data[p + 2] * 0.11 < level) dark++;
        n++;
      }
    }
    return dark / n;
  });
}

export async function pixel(bytes: Uint8Array, page: number, x: number, y: number): Promise<[number, number, number]> {
  return withPdfium({ name: 'x', bytes }, (d) => {
    const r = d.render(page, 1);
    const p = (Math.floor(y) * r.width + Math.floor(x)) * 4;
    return [r.data[p], r.data[p + 1], r.data[p + 2]];
  });
}

export function addTextField(doc: PDFDocument, name: string, page = 0) {
  const f = doc.getForm().createTextField(name);
  f.addToPage(doc.getPage(page), { x: 60, y: 500, width: 200, height: 22 });
  return f;
}

export function addLink(doc: PDFDocument, page: number, url: string, rect = [60, 700, 200, 720]) {
  const { context } = doc;
  const a = context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) } } as never));
  doc.getPage(page).node.addAnnot(a);
  return PDFName.of('Annots');
}
