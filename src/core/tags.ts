import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { isPage, pairs, walk } from './graph';

/**
 * Разметка для чтения с экрана: дерево заголовков, абзацев и таблиц на весь документ. Word и браузеры пишут её всегда.
 * Когда страниц становится меньше, лишнее дерево тянется за каждым куском и весит больше самих страниц.
 */

const N = (s: string) => PDFName.of(s);
const items = (o: PDFObject | undefined): PDFObject[] => (o instanceof PDFArray ? o.asArray() : o ? [o] : []);

/** Убрать разметку целиком. Возвращает, было ли что убирать. */
export function dropTags(doc: PDFDocument): boolean {
  const { context, catalog } = doc;
  if (!catalog.has(N('StructTreeRoot'))) return false;
  for (const k of ['StructTreeRoot', 'MarkInfo']) catalog.delete(N(k));
  // Закладки тоже ссылаются на элементы разметки и держали бы её в файле
  const seen = new Set<PDFRef>();
  walk(context, [catalog.get(N('Outlines'))], (ref, o) => {
    if (seen.has(ref) || isPage(o)) return false;
    seen.add(ref);
    if (o instanceof PDFDict) o.delete(N('SE'));
    return true;
  }, [N('SE')]);
  return true;
}

/** Оставить разметку только тех страниц, что есть в документе и не стёрты. Возвращает, пришлось ли что-то убрать. */
export function pruneTags(doc: PDFDocument, wiped?: Set<PDFRef>): boolean {
  const { context, catalog } = doc;
  const root = catalog.lookup(N('StructTreeRoot'));
  if (!(root instanceof PDFDict)) return false;
  const pages = new Set(doc.getPages().map((p) => p.ref).filter((r) => !wiped?.has(r)));
  const seen = new Set<PDFRef>();
  let dropped = 0;

  /** true — про живую страницу, false — про убранную, null — пустой элемент, решают соседи */
  const live = (o: PDFObject, page: PDFRef | undefined): boolean | null => {
    if (o instanceof PDFRef) {
      if (seen.has(o)) return null;
      seen.add(o);
    }
    const e = o instanceof PDFRef ? context.lookup(o) : o;
    if (e instanceof PDFNumber) return !!page && pages.has(page);
    if (!(e instanceof PDFDict)) return false;
    const own = e.get(N('Pg'));
    const here = own instanceof PDFRef ? own : page;
    const type = String(e.lookup(N('Type')));
    if (type === '/MCR' || type === '/OBJR') return !!here && pages.has(here);
    const value = e.lookup(N('K'));
    const kids = value instanceof PDFArray ? value.asArray() : items(e.get(N('K')));
    if (!kids.length) return own instanceof PDFRef ? pages.has(own) : null;
    const state = kids.map((k) => live(k, here));
    const some = state.includes(true);
    if (!some && !state.includes(false)) return null;
    const left = kids.filter((_, i) => some && state[i] !== false);
    if (left.length < kids.length) {
      dropped++;
      for (const k of kids) if (k instanceof PDFRef && !left.includes(k)) context.delete(k);
      if (left.length) e.set(N('K'), left.length === 1 ? left[0] : context.obj(left as never));
    }
    return some;
  };

  if (live(catalog.get(N('StructTreeRoot'))!, undefined) !== true) return dropTags(doc);
  if (!dropped) return false;

  // Указатели «номер на странице → элемент» и «имя → элемент»: от убранных остались пустые ссылки
  const whole = (v: PDFObject): boolean => {
    const x = context.lookup(v);
    return x instanceof PDFArray ? x.asArray().some((r) => r instanceof PDFRef && !!context.lookup(r)) : !!x;
  };
  for (const [key, leaf] of [['ParentTree', 'Nums'], ['IDTree', 'Names']] as const) {
    const left = pairs(context, root.get(N(key)), leaf).filter(([, v]) => whole(v)).flat();
    if (left.length) root.set(N(key), context.register(context.obj({ [leaf]: left as never })));
    else root.delete(N(key));
  }
  return true;
}

/** Привести разметку в порядок после сборки. Из нескольких файлов её не сложить: номера элементов у них совпадают. */
export const tidyTags = (doc: PDFDocument, sources: number): boolean => (sources > 1 ? dropTags(doc) : pruneTags(doc));
