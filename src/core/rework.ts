import { PDFArray, PDFContext, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, PDFWriter, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { loadPdf } from './doc';
import { isPage, walk } from './graph';
import { withPdfium, type PdfiumDoc } from './pdfium';

const N = (s: string) => PDFName.of(s);
/** Сколько листов PDFium получает за раз */
const PORTION = 32;
/** Эти свойства лист может получить от папки, в которой лежит */
const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
const OWN = ['Contents', 'Group', 'UserUnit'];

/** Все ссылки внутри объекта, без перехода по ним */
function links(o: PDFObject | undefined, see: (ref: PDFRef) => void): void {
  const queue = [o];
  while (queue.length) {
    const x = queue.pop();
    if (x instanceof PDFRef) see(x);
    else if (x instanceof PDFStream) queue.push(x.dict);
    else if (x instanceof PDFArray) queue.push(...x.asArray());
    else if (x instanceof PDFDict) queue.push(...x.values());
  }
}

const bytesOf = (o: PDFObject) => (o instanceof PDFString || o instanceof PDFHexString ? o.asBytes() : undefined);
const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Тот же ли это объект. PDFium переставляет ключи и округляет числа, но содержание от этого не меняется. */
function same(a: PDFObject | undefined, b: PDFObject | undefined): boolean {
  if (a instanceof PDFStream && b instanceof PDFStream) return same(a.dict, b.dict) && equal(a.getContents(), b.getContents());
  if (a instanceof PDFDict && b instanceof PDFDict) {
    const keys = (d: PDFDict) => d.keys().filter((k) => k !== N('Length'));
    return keys(a).length === keys(b).length && keys(a).every((k) => same(a.get(k), b.get(k)));
  }
  if (a instanceof PDFArray && b instanceof PDFArray) return a.size() === b.size() && a.asArray().every((x, i) => same(x, b.get(i)));
  if (a instanceof PDFRef && b instanceof PDFRef) return a.objectNumber === b.objectNumber;
  if (a instanceof PDFNumber && b instanceof PDFNumber) return Math.abs(a.asNumber() - b.asNumber()) <= 1e-4 * Math.max(1, Math.abs(a.asNumber()));
  const [x, y] = [a && bytesOf(a), b && bytesOf(b)];
  return x && y ? equal(x, y) : a === b;
}

/**
 * Поправить страницы движком PDFium. Записывая страницу, он обходит весь документ, и на тысяче страниц это минуты.
 * Поэтому он получает листы порциями, без соседей, закладок и ссылок, а готовое возвращается на прежние места.
 * Всё, что к содержимому страниц не относится, при этом остаётся нетронутым.
 *
 * edit получает номер листа в порции и номер страницы в документе и говорит, изменил ли он её.
 */
export async function rework(
  doc: PDFDocument, pages: Iterable<number>,
  edit: (d: PdfiumDoc, at: number, page: number) => boolean | Promise<boolean>,
  o: { annots?: boolean } = {},
): Promise<void> {
  await doc.flush();
  const { context, catalog } = doc;
  const list = [...pages];
  const [root, tree, note] = [context.nextRef(), context.nextRef(), context.nextRef()];
  // Кто на что ссылается. Общее для нескольких листов PDFium обязан копировать, а не править на месте.
  const users = new Map<PDFRef, number>();
  for (const [, x] of context.enumerateIndirectObjects()) links(x, (ref) => users.set(ref, (users.get(ref) ?? 0) + 1));

  for (let from = 0; from < list.length; from += PORTION) {
    const part = list.slice(from, from + PORTION).map((i) => doc.getPage(i));
    const light = PDFContext.create();
    light.largestObjectNumber = context.largestObjectNumber;
    const inside = new Map<PDFRef, number>();
    const seen = (ref: PDFRef) => inside.set(ref, (inside.get(ref) ?? 0) + 1);
    const start: PDFObject[] = [];
    const add = (to: PDFDict, key: string, value: PDFObject | undefined) => {
      if (!value) return;
      to.set(N(key), value);
      start.push(value);
    };
    let fields = false;
    for (const { node, ref } of part) {
      const sheet = PDFDict.withContext(light);
      sheet.set(N('Type'), N('Page'));
      sheet.set(N('Parent'), tree);
      for (const k of INHERITED) add(sheet, k, node.getInheritableAttribute(N(k)));
      for (const k of OWN) add(sheet, k, node.get(N(k)));
      if (o.annots && node.Annots()?.size()) {
        add(sheet, 'Annots', node.get(N('Annots')));
        fields = true;
      }
      for (const k of [...INHERITED, ...OWN]) links(node.get(N(k)), seen);
      light.assign(ref, sheet);
    }
    const top = PDFDict.withContext(light);
    top.set(N('Type'), N('Catalog'));
    top.set(N('Pages'), tree);
    for (const k of fields ? ['OCProperties', 'AcroForm'] : ['OCProperties']) add(top, k, catalog.get(N(k)));

    const sent = new Map<number, { ref: PDFRef; was: PDFObject }>();
    walk(context, start, (ref, was) => {
      if (isPage(was) || sent.has(ref.objectNumber)) return false;
      sent.set(ref.objectNumber, { ref, was });
      light.assign(ref, was);
      links(was, seen);
      return true;
    });
    // На эти объекты смотрят и другие листы документа. Лишние ссылки скажут об этом PDFium,
    // но только из отдельного объекта: те, что лежат прямо в каталоге, он не считает.
    const shared = [...sent.values()].map((x) => x.ref).filter((ref) => (users.get(ref) ?? 0) > (inside.get(ref) ?? 0));
    light.assign(note, light.obj([...shared, ...shared] as never));
    top.set(N('OttiskShared'), note);
    light.assign(tree, light.obj({ Type: 'Pages', Kids: part.map((p) => p.ref), Count: part.length } as never));
    light.assign(root, top);
    light.trailerInfo.Root = root;

    const touched: number[] = [];
    const bytes = await withPdfium({ name: 'x', bytes: await PDFWriter.forContext(light, Infinity).serializeToBuffer() }, async (d) => {
      for (const at of part.keys()) if (await edit(d, at, list[from + at])) touched.push(at);
      return touched.length ? d.save() : null;
    });
    if (!bytes) continue;

    const out = await loadPdf({ name: 'x', bytes });
    const fresh = new Map<number, PDFRef>();
    const done = new Set<number>();
    const queue: PDFRef[] = [];
    /** Прежние объекты возвращаются под своими номерами, новые получают свободные */
    const place = (ref: PDFRef): PDFRef => {
      const n = ref.objectNumber;
      if (!done.has(n)) {
        done.add(n);
        queue.push(ref);
        if (!sent.has(n)) fresh.set(n, context.nextRef());
      }
      return sent.get(n)?.ref ?? fresh.get(n)!;
    };
    const bring = (x: PDFObject): PDFObject => {
      if (x instanceof PDFRef) return place(x);
      if (x instanceof PDFStream) return PDFRawStream.of(bring(x.dict) as PDFDict, x.getContents().slice());
      if (x instanceof PDFArray) {
        const next = PDFArray.withContext(context);
        for (const v of x.asArray()) next.push(bring(v));
        return next;
      }
      if (!(x instanceof PDFDict)) return x;
      const next = PDFDict.withContext(context);
      for (const [k, v] of x.entries()) next.set(k, bring(v));
      return next;
    };
    for (const at of touched) {
      const now = out.getPage(at).node;
      for (const k of ['Contents', 'Resources']) {
        const v = now.get(N(k));
        if (v) part[at].node.set(N(k), bring(v));
        else part[at].node.delete(N(k));
      }
    }
    while (queue.length) {
      const ref = queue.pop()!;
      const now = out.context.lookup(ref);
      if (!now) continue;
      const old = sent.get(ref.objectNumber);
      if (old && same(old.was, now)) links(now, place);
      else context.assign(old?.ref ?? fresh.get(ref.objectNumber)!, bring(now));
    }
  }
}
