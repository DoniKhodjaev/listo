import { PDFDict, PDFName, PDFRawStream, PDFRef, PDFStream, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { links, same } from '../graph';
import { veilOf } from './split';

const N = (s: string) => PDFName.of(s);

/**
 * Закрашивая снимок, движок меняет его на месте. Бланк или логотип у всех листов общий, и закраска одного листа вышла бы на каждом.
 * Поэтому на время работы у листа свои экземпляры таких снимков. Функция, которую вернём, сводит обратно те, что остались прежними
 * или изменились одинаково: файлу лишние копии ни к чему.
 */
export function ownPictures(doc: PDFDocument, pages: number[]): () => void {
  const { context } = doc;
  const users = new Map<PDFRef, number>();
  for (const [, x] of context.enumerateIndirectObjects()) links(x, (ref) => users.set(ref, (users.get(ref) ?? 0) + 1));
  const many = (x: PDFObject | undefined) => x instanceof PDFRef && (users.get(x) ?? 0) > 1;
  const kindOf = (x: PDFObject | undefined) => (x instanceof PDFStream ? x.dict.lookup(N('Subtype')) : undefined);

  /** Нетронутый экземпляр и номер, с которого он снят */
  const first = new Map<PDFObject, PDFRef>();
  /** Номера самих экземпляров */
  const copies = new Set<PDFRef>();
  const copy = (ref: PDFRef, x: PDFStream, change: [string, PDFObject] | null): PDFRef => {
    let own = x;
    if (change) {
      const dict = x.dict.clone(context);
      dict.set(N(change[0]), change[1]);
      own = PDFRawStream.of(dict, x.getContents());
    }
    first.set(own, ref);
    const mine = context.register(own);
    copies.add(mine);
    return mine;
  };
  /**
   * То же описание со своими снимками. null — общих снимков в нём нет.
   * done — описания, которые у этого листа уже пройдены: рисунки бывают вложены в самих себя, и один список бывает у многих.
   */
  const own = (from: PDFObject | undefined, common: boolean, done: Map<PDFDict, PDFDict | null>): PDFDict | null => {
    const res = context.lookup(from);
    if (!(res instanceof PDFDict)) return null;
    const ready = done.get(res);
    if (ready !== undefined) return ready;
    done.set(res, null);
    const [at, list] = [res.get(N('XObject')), res.lookup(N('XObject'))];
    if (!(list instanceof PDFDict)) return null;
    let next: PDFDict | null = null;
    for (const [name, ref] of list.entries()) {
      const x = context.lookup(ref);
      if (!(ref instanceof PDFRef) || !(x instanceof PDFStream)) continue;
      const shared = common || many(from) || many(at) || many(ref);
      let mine: PDFRef | null = null;
      if (kindOf(x) === N('Image') && shared) {
        // Маску того же размера движок закрашивает вместе со снимком
        const soft = veilOf(x) ? undefined : x.dict.get(N('SMask'));
        const mask = context.lookup(soft);
        mine = copy(ref, x, soft instanceof PDFRef && mask instanceof PDFStream ? ['SMask', copy(soft, mask, null)] : null);
      } else if (kindOf(x) === N('Form')) {
        const inner = own(x.dict.get(N('Resources')), shared, done);
        if (inner) mine = copy(ref, x, ['Resources', inner]);
      }
      if (mine) (next ??= list.clone(context)).set(name, mine);
    }
    if (!next) return null;
    const out = res.clone(context);
    out.set(N('XObject'), next);
    done.set(res, out);
    return out;
  };

  const given = pages.flatMap((i) => {
    const { node } = doc.getPage(i);
    const had = node.get(N('Resources'));
    const mine = own(had ?? node.Resources(), !had, new Map());
    if (!mine) return [];
    node.set(N('Resources'), mine);
    return [{ node, had, mine }];
  });

  return () => {
    const fresh = new Map<string, { ref: PDFRef; x: PDFStream }[]>();
    const settled = new Map<PDFRef, PDFRef>();
    /** На что сослаться вместо этого номера */
    const settle = (ref: PDFRef): PDFRef => {
      const ready = settled.get(ref);
      if (ready) return ready;
      settled.set(ref, ref);
      const x = context.lookup(ref);
      if (!(x instanceof PDFStream)) return ref;
      let whole = true;
      const inner = (dict: PDFDict, name: PDFName) => {
        const at = dict.get(name);
        if (!(at instanceof PDFRef)) return;
        const to = settle(at);
        if (to !== at) dict.set(name, to);
        // Внутри осталось то, чего в прежнем нет
        if (copies.has(to)) whole = false;
      };
      if (kindOf(x) === N('Form')) {
        const list = x.dict.lookup(N('Resources'));
        const names = list instanceof PDFDict ? list.lookup(N('XObject')) : undefined;
        if (names instanceof PDFDict) for (const name of names.keys()) inner(names, name);
      } else for (const k of ['SMask', 'Mask']) inner(x.dict, N(k));
      const was = first.get(x);
      let to = ref;
      if (was) to = whole ? was : ref;
      else if (kindOf(x) === N('Image')) {
        const key = `${x.dict.lookup(N('Width'))} ${x.dict.lookup(N('Height'))} ${x.getContents().length}`;
        const like = fresh.get(key) ?? fresh.set(key, []).get(key)!;
        const twin = like.find((y) => same(y.x, x));
        if (twin) to = twin.ref;
        else like.push({ ref, x });
      }
      settled.set(ref, to);
      return to;
    };
    for (const { node, had, mine } of given) {
      const now = node.get(N('Resources'));
      if (now === mine) {
        // Лист не изменился
        if (had) node.set(N('Resources'), had);
        else node.delete(N('Resources'));
        continue;
      }
      const list = node.Resources()?.lookup(N('XObject'));
      if (list instanceof PDFDict) for (const [name, ref] of list.entries()) if (ref instanceof PDFRef) list.set(name, settle(ref));
    }
  };
}
