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
/** Команды, которые пишут буквы */
const WORDS = ['Tj', 'TJ'].map((word) => Array.from(word, (c) => c.charCodeAt(0)));

export interface Sight {
  /** Снимки и рисунки */
  refs: Set<PDFRef>;
  /** То же и всё остальное, из чего складывается вид листа: узоры, маски, прозрачность снимков */
  deep: Set<PDFRef>;
  /** Сквозь что видны снимки и буквы, которые движок сам не закрасит */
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
  const known = new Map<PDFStream, { taken: Call[] | null; words: boolean }>();
  const read = (code: () => Uint8Array): { taken: Call[] | null; words: boolean } => {
    try {
      const s = code();
      return { taken: calls(s), words: WORDS.some(([a, b]) => s.some((c, i) => c === a && s[i + 1] === b)) };
    } catch {
      return { taken: null, words: true };
    }
  };

  return (page, notes = NOTES, sheet = true) => {
    const { node } = page;
    const refs = new Set<PDFRef>();
    const deep = new Set<PDFRef>();
    const veils = new Set<Veil>();
    const queue: { taken: Call[] | null; res: PDFDict | undefined; veil?: Veil }[] = [];
    const passed = new Map<PDFStream, [PDFDict | undefined, Veil | undefined][]>();
    const keep = (...list: (PDFObject | undefined)[]) => list.forEach((at) => at instanceof PDFRef && deep.add(at));
    const open = (at: PDFObject | undefined, outer: PDFDict | undefined, veil?: Veil) => {
      const x = context.lookup(at);
      if (!(x instanceof PDFStream)) return;
      keep(at);
      const res = dictOf(x.dict.lookup(N('Resources'))) ?? outer;
      const was = passed.get(x) ?? passed.set(x, []).get(x)!;
      if (was.some(([r, v]) => r === res && v === veil)) return;
      was.push([res, veil]);
      const { taken, words } = known.get(x) ?? known.set(x, read(() => decode(x))).get(x)!;
      if (veil && words) veils.add(veil);
      queue.push({ taken, res, veil });
    };
    const enter = (ref: PDFObject | undefined, outer?: PDFDict, veil?: Veil) => {
      const x = context.lookup(ref);
      if (!(ref instanceof PDFRef) || !(x instanceof PDFStream)) return;
      refs.add(ref);
      if (x.dict.lookup(N('Subtype')) === N('Form')) return open(ref, outer, veil);
      keep(ref, x.dict.get(N('SMask')), x.dict.get(N('Mask')), ...items(x.dict.lookup(N('Alternates'))).map((a) => dictOf(context.lookup(a))?.get(N('Image'))));
      if (veil && dotsIn(x) > SCAN) veils.add(veil);
    };

    if (sheet) queue.push({ taken: read(() => contentOf(page)).taken, res: node.Resources() });
    for (const key of notes) for (const a of items(node.lookup(N(key)))) for (const ref of faces(dictOf(context.lookup(a)))) enter(ref);
    while (queue.length) {
      const { taken, res, veil } = queue.pop()!;
      const part = (key: string) => dictOf(res?.lookup(N(key)));
      for (const by of ['Do', 'scn', 'gs'] as const) {
        const list = part(LISTS[by]);
        if (!list) continue;
        for (const name of taken ? new Set(taken.flatMap(([n, how]) => (how === by ? [N(n)] : []))) : list.keys()) {
          const at = list.get(name);
          const x = dictOf(context.lookup(at));
          if (by === 'Do') enter(at, res, veil);
          else if (by === 'scn') open(at, res, veil ?? (String(x?.lookup(N('PaintType'))) === '2' ? 'tint' : 'pattern'));
          else {
            const soft = dictOf(x?.lookup(N('SMask')))?.get(N('G'));
            if (!soft) continue;
            // Маска бывает и самой тенью слова, и мягким краем карточки. Что в ней, видно только на рисунке.
            veils.add(veil ?? 'mask');
            open(soft, res, veil ?? 'mask');
          }
        }
      }
      // Буквы, которые сами нарисованы картинками. Какие из них стоят на листе, не разбираем.
      for (const at of part('Font')?.values() ?? []) {
        const font = dictOf(context.lookup(at));
        for (const x of dictOf(font?.lookup(N('CharProcs')))?.values() ?? []) open(x, dictOf(font!.lookup(N('Resources'))) ?? res, veil);
      }
    }
    return { refs, deep, veils };
  };
}

/**
 * Запомнить, что показывают листы. Когда их закрасят, функция выбросит из файла то, чего больше не показывает никто:
 * в общем списке закрашенный снимок остался бы целым.
 */
export function watch(doc: PDFDocument, pages: Iterable<number>): (now?: PDFDocument) => void {
  const list = [...pages];
  const look = sight(doc);
  const before = new Set(list.flatMap((i) => [...look(doc.getPage(i)).deep]));
  return (now = doc) => {
    const live = reachable(now);
    const left = new Set([...before].filter((ref) => live.has(ref)));
    const again = sight(now);
    for (const i of new Set([...list, ...now.getPageIndices()])) {
      if (!left.size) return;
      for (const ref of again(now.getPage(i)).deep) left.delete(ref);
    }
    for (const ref of left) now.context.delete(ref);
  };
}
