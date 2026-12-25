import { PDFDict, PDFHexString, PDFName, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { t } from '@/i18n';
import { flawed, savePdf } from './doc';
import { pairs } from './graph';
import { addLayers } from './layers';
import { inlineNames } from './outline';

/** Вложения и слои записаны на весь документ. Здесь они читаются и переезжают вместе со страницами в другой файл. */

const N = (s: string) => PDFName.of(s);
const words = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : '');

function filesTree(doc: PDFDocument): PDFObject | undefined {
  const names = doc.catalog.lookup(N('Names'));
  return names instanceof PDFDict ? names.get(N('EmbeddedFiles')) : undefined;
}

export interface Attached {
  name: string;
  mime: string;
  data(): Uint8Array;
}

/** Файлы, вложенные в документ целиком, и файлы под скрепками на страницах */
export function attachments(doc: PDFDocument): Attached[] {
  const { context } = doc;
  const found: [string, PDFObject | undefined][] = pairs(context, filesTree(doc)).map(([k, v]) => [words(k), v]);
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const a = annots!.lookup(i);
      if (a instanceof PDFDict && String(a.lookup(N('Subtype'))) === '/FileAttachment') found.push([words(a.lookup(N('Contents'))), a.get(N('FS'))]);
    }
  }
  const seen = new Set<PDFObject>();
  return found.flatMap(([key, value]) => {
    const spec = context.lookup(value);
    const ef = spec instanceof PDFDict ? spec.lookup(N('EF')) : undefined;
    const stream = ef instanceof PDFDict ? ef.lookup(N('F')) ?? ef.lookup(N('UF')) : undefined;
    if (!(spec instanceof PDFDict) || !(stream instanceof PDFStream) || seen.has(stream)) return [];
    seen.add(stream);
    const type = stream.dict.lookup(N('Subtype'));
    return [{
      name: words(spec.lookup(N('UF'))) || words(spec.lookup(N('F'))) || key || t('вложение'),
      mime: type instanceof PDFName ? type.decodeText() : 'application/octet-stream',
      data: () => new Uint8Array(stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents()),
    }];
  });
}

/** Убрать вложения документа. Скрепки на страницах принадлежат страницам и остаются. */
export function dropFiles(doc: PDFDocument): boolean {
  const { catalog } = doc;
  const names = catalog.lookup(N('Names'));
  const had = !!filesTree(doc) || catalog.has(N('AF')) || catalog.has(N('Collection'));
  if (names instanceof PDFDict) names.delete(N('EmbeddedFiles'));
  for (const k of ['AF', 'Collection']) catalog.delete(N(k));
  if (String(catalog.lookup(N('PageMode'))) === '/UseAttachments') catalog.delete(N('PageMode'));
  return had;
}

/** Убрать вложения вместе со скрепками на страницах. Возвращает, сколько их было. */
export function dropAllFiles(doc: PDFDocument): number {
  const { length } = attachments(doc);
  dropFiles(doc);
  dropAnnots(doc, (type) => type === '/FileAttachment');
  return length;
}

/** Снять со страниц пометки этих видов */
export function dropAnnots(doc: PDFDocument, test: (type: string) => boolean): number {
  let n = 0;
  for (const p of doc.getPages()) {
    const annots = p.node.Annots();
    for (let i = (annots?.size() ?? 0) - 1; annots && i >= 0; i--) {
      const a = annots.lookup(i);
      if (a instanceof PDFDict && test(String(a.lookup(N('Subtype'))))) {
        annots.remove(i);
        n++;
      }
    }
  }
  return n;
}

/** Привести список вложений в порядок и добавить к нему чужой. Два «акт.xml» остаются оба, второй становится «акт (2).xml». */
export function sortFiles(doc: PDFDocument, more?: PDFObject): void {
  const { context, catalog } = doc;
  const all: { key: string; value: PDFObject }[] = [];
  const taken = new Set<string>();
  for (const [k, value] of [...pairs(context, filesTree(doc)), ...pairs(context, more)]) {
    const spec = context.lookup(value);
    const name = (spec instanceof PDFDict && (words(spec.lookup(N('UF'))) || words(spec.lookup(N('F'))))) || words(k) || t('вложение');
    let key = name;
    for (let n = 2; taken.has(key); n++) key = name.replace(/(\.[^.]*)?$/, (ext) => ` (${n})${ext}`);
    taken.add(key);
    if (key !== name && spec instanceof PDFDict) for (const f of ['F', 'UF']) spec.set(N(f), PDFHexString.fromText(key));
    all.push({ key, value });
  }
  if (!all.length) return;
  // Программы ищут в этом списке делением пополам, поэтому он обязан быть по алфавиту
  all.sort((a, b) => (a.key < b.key ? -1 : 1));
  let names = catalog.lookup(N('Names'));
  if (!(names instanceof PDFDict)) catalog.set(N('Names'), (names = context.obj({})));
  (names as PDFDict).set(N('EmbeddedFiles'), context.register(context.obj({ Names: all.flatMap((x) => [PDFHexString.fromText(x.key), x.value]) as never })));
}

const BAG = N('OttiskBag');

/** Подготовить файл к сборке с другими. qpdf берёт каталог только у первого файла, поэтому слои и вложения остальных едут на странице carrier. */
export async function settle(doc: PDFDocument, bytes: Uint8Array, carrier: number | null): Promise<Uint8Array> {
  const { context, catalog } = doc;
  let changed = inlineNames(doc);
  const load = Object.entries({ Files: filesTree(doc), Layers: catalog.get(N('OCProperties')) }).filter(([, v]) => v);
  if (carrier !== null && load.length) {
    doc.getPage(carrier).node.set(BAG, context.register(context.obj(Object.fromEntries(load) as never)));
    changed = true;
  }
  return changed || flawed(doc) ? savePdf(doc) : bytes;
}

/** Разложить по местам то, что приехало на страницах */
export function unload(doc: PDFDocument): boolean {
  const seen = new Set<PDFObject>();
  for (const { node } of doc.getPages()) {
    const ref = node.get(BAG);
    if (!ref) continue;
    node.delete(BAG);
    // Лист могли повторить несколько раз, а слои и вложения нужны один
    if (ref instanceof PDFRef && seen.has(ref)) continue;
    seen.add(ref);
    const bag = doc.context.lookup(ref);
    if (!(bag instanceof PDFDict)) continue;
    const layers = bag.lookup(N('Layers'));
    if (layers instanceof PDFDict) addLayers(doc, layers);
    const files = bag.get(N('Files'));
    if (files) sortFiles(doc, files);
  }
  return seen.size > 0;
}
