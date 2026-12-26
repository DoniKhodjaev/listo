import type { PdfFile } from '../env';
import { loadPdf } from '../doc';
import { readNotes, type FileNote } from '../notes';
import { readLinks, readOutline, type OutlineNode, type PageLink } from '../outline';
import { plain } from './organize';

export interface Extras {
  outline: OutlineNode[];
  links: PageLink[];
  notes: FileNote[];
}

/** Что нужно просмотру кроме самих страниц: оглавление, ссылки и пометки, которые уже есть в файле */
export async function readExtras(file: PdfFile): Promise<Extras> {
  const doc = await loadPdf({ name: file.name, bytes: await plain(file) });
  return { outline: readOutline(doc), links: readLinks(doc), notes: readNotes(doc) };
}
