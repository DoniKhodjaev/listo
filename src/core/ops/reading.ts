import type { PdfFile } from '../env';
import { loadPdf } from '../doc';
import { readDots, readScales, type PageScale } from '../measure-pdf';
import { readNotes, type FileNote } from '../notes';
import { readLinks, readOutline, type OutlineNode, type PageLink } from '../outline';
import { plain } from './organize';

export interface Extras {
  outline: OutlineNode[];
  links: PageLink[];
  notes: FileNote[];
  /** Масштабы, которые записала в листы чертёжная программа */
  scales: PageScale[];
  /** Листы, где точка крупнее обычной, и во сколько раз */
  dots: Record<number, number>;
}

/** Что нужно просмотру кроме самих страниц: оглавление, ссылки, пометки, которые уже есть в файле, и масштаб чертежа */
export async function readExtras(file: PdfFile): Promise<Extras> {
  const doc = await loadPdf({ name: file.name, bytes: await plain(file) });
  return { outline: readOutline(doc), links: readLinks(doc), notes: readNotes(doc), scales: readScales(doc), dots: readDots(doc) };
}
