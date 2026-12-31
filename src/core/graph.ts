import { PDFArray, PDFDict, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, PDFPageLeaf, PDFPageTree, PDFRef, PDFStream, PDFString, type PDFContext, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';

/** Ссылки внутри документа: до чего можно дойти, сколько это весит и что уже никому не нужно */

/** Все ссылки внутри объекта, без перехода по ним */
export function links(o: PDFObject | undefined, see: (ref: PDFRef) => void): void {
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
export const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Тот же ли это объект. PDFium переставляет ключи и округляет числа, но содержание от этого не меняется. */
export function same(a: PDFObject | undefined, b: PDFObject | undefined): boolean {
  if (a instanceof PDFStream && b instanceof PDFStream) return same(a.dict, b.dict) && equal(a.getContents(), b.getContents());
  if (a instanceof PDFDict && b instanceof PDFDict) {
    const keys = (d: PDFDict) => d.keys().filter((k) => k !== PDFName.of('Length'));
    return keys(a).length === keys(b).length && keys(a).every((k) => same(a.get(k), b.get(k)));
  }
  if (a instanceof PDFArray && b instanceof PDFArray) return a.size() === b.size() && a.asArray().every((x, i) => same(x, b.get(i)));
  if (a instanceof PDFRef && b instanceof PDFRef) return a.objectNumber === b.objectNumber;
  if (a instanceof PDFNumber && b instanceof PDFNumber) return Math.abs(a.asNumber() - b.asNumber()) <= 1e-4 * Math.max(1, Math.abs(a.asNumber()));
  const [x, y] = [a && bytesOf(a), b && bytesOf(b)];
  return x && y ? equal(x, y) : a === b;
}

/** Пройти по всему, на что ведут ссылки. Очередь вместо рекурсии: цепочки закладок и полей бывают в тысячи звеньев. */
export function walk(context: PDFContext, from: (PDFObject | undefined)[], enter: (ref: PDFRef, o: PDFObject) => boolean, skip: PDFName[] = []): void {
  const queue = [...from];
  while (queue.length) {
    const o = queue.pop();
    if (o instanceof PDFRef) {
      const target = context.lookup(o);
      if (target && enter(o, target)) queue.push(target);
    } else if (o instanceof PDFStream) queue.push(o.dict);
    else if (o instanceof PDFArray) for (const x of o.asArray()) queue.push(x);
    else if (o instanceof PDFDict) for (const [k, x] of o.entries()) if (!skip.includes(k)) queue.push(x);
  }
}

export const isPage = (o: PDFObject): boolean => o instanceof PDFPageLeaf || o instanceof PDFPageTree;

/** Пары из дерева имён или номеров. У маленьких документов оно плоское, у больших в несколько этажей. */
export function pairs(context: PDFContext, tree: PDFObject | undefined, leaf: 'Names' | 'Nums' = 'Names'): [PDFObject, PDFObject][] {
  const out: [PDFObject, PDFObject][] = [];
  const queue = [tree];
  const seen = new Set<PDFObject>();
  while (queue.length) {
    const node = context.lookup(queue.shift());
    if (!(node instanceof PDFDict) || seen.has(node)) continue;
    seen.add(node);
    const list = node.lookup(PDFName.of(leaf));
    if (list instanceof PDFArray) for (let i = 0; i + 1 < list.size(); i += 2) out.push([list.lookup(i)!, list.get(i + 1)]);
    const kids = node.lookup(PDFName.of('Kids'));
    if (kids instanceof PDFArray) queue.push(...kids.asArray());
  }
  return out;
}

/** До каких объектов можно дойти от каталога */
export function reachable({ context }: PDFDocument): Set<PDFRef> {
  const live = new Set<PDFRef>();
  const { Root, Info, Encrypt, ID } = context.trailerInfo;
  walk(context, [Root, Info, Encrypt, ID], (ref) => !live.has(ref) && !!live.add(ref));
  return live;
}

/** Выбросить объекты, до которых не дойти от каталога: убранные страницы, прошлые версии, следы правок */
export function sweep(doc: PDFDocument): void {
  const { context } = doc;
  const all = context.enumerateIndirectObjects();
  // Часть файла не разобрана, и на что она ссылается, неизвестно
  if (all.some(([, o]) => o instanceof PDFInvalidObject)) return;
  const live = reachable(doc);
  for (const [ref] of all) if (!live.has(ref)) context.delete(ref);
}

const UP = ['Parent', 'P'].map((k) => PDFName.of(k));

/** Сколько байтов добавят объекты к файлу, где уже лежит всё из seen. Общий шрифт или подложка считаются один раз. */
function weigh(doc: PDFDocument, from: (PDFObject | undefined)[], seen: Set<PDFRef>): number {
  let size = 0;
  walk(doc.context, from, (ref, o) => {
    // Ссылка на другую страницу её за собой не тянет
    if (seen.has(ref) || isPage(o)) return false;
    seen.add(ref);
    size += o.sizeInBytes() + 20;
    return true;
  }, UP);
  return size;
}

/**
 * Весы для разрезания по размеру. add говорит, сколько страница добавит к начатому куску, start начинает новый.
 * Всё, что относится к документу целиком (вложения, описание), попадёт в каждый кусок.
 */
export function scales(doc: PDFDocument): { start(): number; add(page: number): number } {
  const common = new Set<PDFRef>();
  // Шрифт анкеты достаётся только кускам, где есть её поля
  const apart = ['Pages', 'AcroForm'].map((k) => PDFName.of(k));
  const base = weigh(doc, doc.catalog.entries().filter(([k]) => !apart.includes(k)).map(([, v]) => v), common) + 1000;
  let seen = new Set(common);
  return {
    start() {
      seen = new Set(common);
      return base;
    },
    add(page) {
      const { node } = doc.getPage(page);
      // Шрифты и картинки страница может получить от папки, в которой лежит
      return node.sizeInBytes() + 20 + weigh(doc, [node, node.Resources()], seen);
    },
  };
}
