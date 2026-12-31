import { PDFArray, PDFDict, PDFName, PDFRef, PDFStream, type PDFDocument, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';
import { calls, contentOf, decode, type Call } from './content';
import { reachable } from './graph';
import type { Veil } from './pdfium';
import { dotsIn } from './scan/split';
import { PARKED } from './scrub';

/**
 * Что показывают листы. По спискам картинок этого не узнать: многие программы пишут один список на весь документ, и в нём стоят
 * снимки всех листов. Поэтому идём за командами: какие рисунки, узоры и маски они берут.
 */

const N = (s: string) => PDFName.of(s);
const dictOf = (o: PDFObject | undefined): PDFDict | undefined => (o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : undefined);
export const items = (o: PDFObject | undefined): PDFObject[] => (o instanceof PDFArray ? o.asArray() : []);

/** Откуда лист берёт пометки. Второе — те, что отложены, пока с ним работают. */
export const NOTES = ['Annots', PARKED[0]];
/** Где искать то, что взяла команда */
const LISTS = { Do: 'XObject', scn: 'Pattern', gs: 'ExtGState' } as const;
/** С какого числа точек картинка внутри узора уже снимок, а не зернистый фон */
const SCAN = 10_000;

export interface Sight {
  /** Снимки и рисунки */
  refs: Set<PDFRef>;
  /** Сквозь что видны снимки, которые движок сам не закрасит */
  veils: Set<Veil>;
}

/** Рисунки, которыми показана пометка */
export function* faces(note: PDFDict | undefined): Generator<PDFObject> {
  const list = dictOf(note?.lookup(N('AP')));
  for (const at of list?.values() ?? []) {
    const x = list!.context.lookup(at);
    if (x instanceof PDFStream) yield at;
    else if (x instanceof PDFDict) yield* x.values();
  }
}

/** Вернёт функцию, которая смотрит на лист. notes — какие его пометки считать, sheet — считать ли сам лист. */
export function sight({ context }: PDFDocument): (page: PDFPage, notes?: string[], sheet?: boolean) => Sight {
  /** Бланк у всех листов один, и его команды достаточно прочитать один раз. null — прочитать их не удалось. */
  const known = new Map<PDFStream, Call[] | null>();
  const read = (code: () => Uint8Array): Call[] | null => {
    try {
      return calls(code());
    } catch {
      return null;
    }
  };

  return (page, notes = NOTES, sheet = true) => {
    const { node } = page;
    const refs = new Set<PDFRef>();
    const veils = new Set<Veil>();
    const queue: { taken: Call[] | null; res: PDFDict | undefined; veil?: Veil }[] = [];
    const passed = new Map<PDFStream, [PDFDict | undefined, Veil | undefined][]>();
    const open = (x: PDFObject | undefined, outer: PDFDict | undefined, veil?: Veil) => {
      if (!(x instanceof PDFStream)) return;
      const res = dictOf(x.dict.lookup(N('Resources'))) ?? outer;
      const was = passed.get(x) ?? passed.set(x, []).get(x)!;
      if (was.some(([r, v]) => r === res && v === veil)) return;
      was.push([res, veil]);
      if (!known.has(x)) known.set(x, read(() => decode(x)));
      queue.push({ taken: known.get(x)!, res, veil });
    };
    const enter = (ref: PDFObject | undefined, outer?: PDFDict, veil?: Veil) => {
      const x = context.lookup(ref);
      if (!(ref instanceof PDFRef) || !(x instanceof PDFStream)) return;
      refs.add(ref);
      if (x.dict.lookup(N('Subtype')) === N('Form')) open(x, outer, veil);
      else if (veil && dotsIn(x) > SCAN) veils.add(veil);
    };

    if (sheet) queue.push({ taken: read(() => contentOf(page)), res: node.Resources() });
    for (const key of notes) for (const a of items(node.lookup(N(key)))) for (const ref of faces(dictOf(context.lookup(a)))) enter(ref);
    while (queue.length) {
      const { taken, res, veil } = queue.pop()!;
      const part = (key: string) => dictOf(res?.lookup(N(key)));
      for (const by of ['Do', 'scn', 'gs'] as const) {
        const list = part(LISTS[by]);
        if (!list) continue;
        for (const name of taken ? new Set(taken.flatMap(([n, how]) => (how === by ? [N(n)] : []))) : list.keys()) {
          const at = list.get(name);
          const x = context.lookup(at);
          if (by === 'Do') enter(at, res, veil);
          else if (by === 'scn') open(x, res, veil ?? (String(dictOf(x)?.lookup(N('PaintType'))) === '2' ? 'tint' : 'pattern'));
          else open(dictOf(dictOf(x)?.lookup(N('SMask')))?.lookup(N('G')), res, veil ?? 'mask');
        }
      }
      // Буквы, которые сами нарисованы картинками. Какие из них стоят на листе, не разбираем.
      for (const at of part('Font')?.values() ?? []) {
        const font = dictOf(context.lookup(at));
        for (const x of dictOf(font?.lookup(N('CharProcs')))?.values() ?? []) open(context.lookup(x), dictOf(font!.lookup(N('Resources'))) ?? res, veil);
      }
    }
    return { refs, veils };
  };
}

/**
 * Запомнить, что показывают листы. Когда их закрасят, функция выбросит из файла то, чего больше не показывает никто:
 * в общем списке закрашенный снимок остался бы целым.
 */
export function watch(doc: PDFDocument, pages: Iterable<number>): (now?: PDFDocument) => void {
  const list = [...pages];
  const look = sight(doc);
  const before = new Set(list.flatMap((i) => [...look(doc.getPage(i)).refs]));
  return (now = doc) => {
    const live = reachable(now);
    const left = new Set([...before].filter((ref) => live.has(ref)));
    const again = sight(now);
    for (const i of new Set([...list, ...now.getPageIndices()])) {
      if (!left.size) return;
      for (const ref of again(now.getPage(i)).refs) left.delete(ref);
    }
    for (const ref of left) now.context.delete(ref);
  };
}
