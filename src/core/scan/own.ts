import { PDFDict, PDFName, PDFRawStream, PDFRef, PDFStream, type PDFDocument, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';
import { links, same } from '../graph';
import { items, NOTES, sight } from '../shown';
import { veilOf } from './split';

const N = (s: string) => PDFName.of(s);

/**
 * Закрашивая снимок, движок меняет его на месте. Бланк или логотип у всех листов общий, и закраска одного листа вышла бы на каждом.
 * Поэтому на время работы у листа свои экземпляры таких снимков. Функция, которую вернём, сводит обратно те, что остались прежними
 * или изменились одинаково: файлу лишние копии ни к чему.
 *
 * Общий снимок тот, который показывает кто-то ещё. Просто стоять в списках других листов он может и без этого, и тогда его надо
 * закрасить на месте: копия оставила бы в списке целый. notes — пометки, которые закрасят вместе с листом.
 */
export function ownPictures(doc: PDFDocument, pages: number[], notes: string[] = []): () => void {
  const { context } = doc;
  const users = new Map<PDFRef, number>();
  for (const [, x] of context.enumerateIndirectObjects()) links(x, (ref) => users.set(ref, (users.get(ref) ?? 0) + 1));
  const many = (x: PDFObject | undefined) => x instanceof PDFRef && (users.get(x) ?? 0) > 1;
  const kindOf = (x: PDFObject | undefined) => (x instanceof PDFStream ? x.dict.lookup(N('Subtype')) : undefined);
  const insideOf = (x: PDFStream) => (kindOf(x) === N('Form') ? x.dict.get(N('Resources')) : undefined);

  const look = sight(doc);
  /** На каких листах стоит снимок. Больше двух не запоминаем: хватит, чтобы знать, что он не на одном. */
  const on = new Map<PDFRef, Set<PDFPage>>();
  const rest = doc.getPages().values();
  const elsewhere = (ref: PDFRef, page: PDFPage): boolean => {
    for (;;) {
      if ([...(on.get(ref) ?? [])].some((p) => p !== page)) return true;
      const { value: next, done } = rest.next();
      if (done) return false;
      for (const x of look(next).refs) {
        const at = on.get(x) ?? on.set(x, new Set()).get(x)!;
        if (at.size < 2) at.add(next);
      }
    }
  };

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

  const given = pages.flatMap((i) => {
    const page = doc.getPage(i);
    const { node } = page;
    const { refs: shown } = look(page, notes);
    /** На пометках, которые останутся на листе */
    const { refs: kept } = look(page, NOTES.filter((k) => !notes.includes(k)), false);
    /** Каким снимкам нужен свой экземпляр и в каких описаниях они стоят */
    const taken = new Set<PDFRef>();
    const need = new Set<PDFDict>();
    const above = new Map<PDFDict, Set<PDFDict>>();
    const passed = new Map<PDFDict, boolean>();
    const queue: { from: PDFObject | undefined; common: boolean; by?: PDFDict }[] = [];
    const had = node.get(N('Resources'));
    const top = had ?? node.Resources();
    queue.push({ from: top, common: !had });
    const faces = notes.flatMap((key) => items(node.lookup(N(key)))).flatMap((ref) => {
      const note = context.lookup(ref);
      const face = note instanceof PDFDict ? note.lookup(N('AP')) : undefined;
      return note instanceof PDFDict && face instanceof PDFDict ? [{ note, face }] : [];
    });
    for (const { face } of faces) for (const at of face.values()) {
      const x = context.lookup(at);
      for (const y of x instanceof PDFDict ? x.values().map((v) => context.lookup(v)) : [x]) if (y instanceof PDFStream) queue.push({ from: insideOf(y), common: true });
    }
    while (queue.length) {
      const { from, by, ...now } = queue.pop()!;
      const res = context.lookup(from);
      if (!(res instanceof PDFDict)) continue;
      if (by) (above.get(res) ?? above.set(res, new Set()).get(res)!).add(by);
      const common = now.common || many(from);
      if (passed.get(res) || passed.get(res) === common) continue;
      passed.set(res, common);
      const at = res.get(N('XObject'));
      const list = context.lookup(at);
      if (!(list instanceof PDFDict)) continue;
      for (const ref of list.values()) {
        const x = context.lookup(ref);
        if (!(ref instanceof PDFRef) || !(x instanceof PDFStream) || !shown.has(ref)) continue;
        const shared = common || many(at) || many(ref);
        if (kindOf(x) === N('Form')) queue.push({ from: insideOf(x), common: shared, by: res });
        else if (shared && (taken.has(ref) || kept.has(ref) || elsewhere(ref, page))) {
          taken.add(ref);
          need.add(res);
        }
      }
    }
    if (!need.size) return [];
    // Рисунок, внутри которого есть такой снимок, тоже нужен свой. Рисунки бывают вложены в самих себя.
    for (const res of need) for (const by of above.get(res) ?? []) need.add(by);

    const made = new Map<PDFDict, PDFDict>();
    /** То же описание со своими снимками */
    const own = (res: PDFDict): PDFDict => {
      const ready = made.get(res);
      if (ready) return ready;
      const [out, list] = [res.clone(context), res.lookup(N('XObject'), PDFDict).clone(context)];
      out.set(N('XObject'), list);
      made.set(res, out);
      for (const [name, ref] of list.entries()) list.set(name, mineOf(ref));
      return out;
    };
    /** Свой экземпляр, если он нужен */
    const mineOf = (ref: PDFObject): PDFObject => {
      const x = context.lookup(ref);
      if (!(ref instanceof PDFRef) || !(x instanceof PDFStream)) return ref;
      if (taken.has(ref)) {
        // Маску того же размера движок закрашивает вместе со снимком
        const soft = veilOf(x) ? undefined : x.dict.get(N('SMask'));
        const mask = context.lookup(soft);
        return copy(ref, x, soft instanceof PDFRef && mask instanceof PDFStream ? ['SMask', copy(soft, mask, null)] : null);
      }
      const inside = context.lookup(insideOf(x));
      return inside instanceof PDFDict && need.has(inside) ? copy(ref, x, ['Resources', own(inside)]) : ref;
    };
    for (const { note, face } of faces) {
      const next = face.clone(context);
      for (const [key, at] of face.entries()) {
        const x = context.lookup(at);
        if (!(x instanceof PDFDict)) next.set(key, mineOf(at));
        else {
          const states = x.clone(context);
          for (const [state, ref] of x.entries()) states.set(state, mineOf(ref));
          next.set(key, states);
        }
      }
      note.set(N('AP'), next);
    }
    const res = context.lookup(top);
    // Бывает, что свои снимки понадобились одним пометкам
    if (res instanceof PDFDict && need.has(res)) node.set(N('Resources'), own(res));
    return [{ node, had, mine: node.get(N('Resources')) }];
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
