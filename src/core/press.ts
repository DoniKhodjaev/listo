import { PDFArray, PDFDict, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { visibility } from './layers';
import { rework } from './rework';
import { kind, park, putBack, tidyForm } from './scrub';

/**
 * Впечатать поля и пометки в листы: на бумаге останется ровно то, что было видно на экране.
 * Ссылки не трогаем. Рисовать в них нечего, а без них оглавление перестало бы работать.
 * pick оставляет часть пометок живыми. Возвращает, было ли что впечатывать.
 */
export async function press(doc: PDFDocument, only: Iterable<number> = doc.getPageIndices(), pick: (a: PDFDict) => boolean = (a) => kind(a) !== '/Link'): Promise<boolean> {
  const seen = visibility(doc);
  const pages: number[] = [];
  for (const i of only) {
    const page = doc.getPage(i);
    const annots = page.node.Annots();
    const gone = (annots instanceof PDFArray ? annots.asArray() : []).filter((r: PDFObject) => {
      const a = doc.context.lookup(r);
      return !(a instanceof PDFDict) || pick(a);
    });
    if (!gone.length) continue;
    park(page, new Set(gone), seen);
    pages.push(i);
  }
  if (!pages.length) return false;
  await rework(doc, pages.filter((i) => doc.getPage(i).node.Annots()?.size()), (d, at) => d.flatten(at), { annots: true });
  putBack(doc);
  tidyForm(doc);
  return true;
}
