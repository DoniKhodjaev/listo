import { PDFArray, PDFDict, PDFInvalidObject, PDFName, PDFPageLeaf, PDFPageTree, PDFRef, PDFStream, type PDFContext, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';

/** Ссылки внутри документа: до чего можно дойти, сколько это весит и что уже никому не нужно */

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

/** Выбросить объекты, до которых не дойти от каталога: убранные страницы, прошлые версии, следы правок */
export function sweep(doc: PDFDocument): void {
  const { context } = doc;
  const all = context.enumerateIndirectObjects();
  // Часть файла не разобрана, и на что она ссылается, неизвестно
  if (all.some(([, o]) => o instanceof PDFInvalidObject)) return;
  const live = new Set<PDFRef>();
  const { Root, Info, Encrypt, ID } = context.trailerInfo;
  walk(context, [Root, Info, Encrypt, ID], (ref) => !live.has(ref) && !!live.add(ref));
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
