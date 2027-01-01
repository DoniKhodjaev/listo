import { decodePDFRawStream, PDFArray, PDFContext, PDFDict, PDFName, PDFRawStream, PDFRef, PDFStream, PDFWriter, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { contentOf, decode, prefixed, refilled } from './content';
import { loadPdf } from './doc';
import { equal, isPage, links, same, walk } from './graph';
import { axes, levelled, matrixOf } from './masks';
import { IDENTITY, inverse } from './matrix';
import { withPdfium, type PdfiumDoc } from './pdfium';
import { ownPictures } from './scan/own';
import { anew, dotsIn, joined, split, splitFrom, veilOf } from './scan/split';
import { sight } from './shown';

const N = (s: string) => PDFName.of(s);
/** Сколько листов PDFium получает за раз */
const PORTION = 32;
/** А если он будет закрашивать снимки, то и сколько точек в них: закрашенный снимок лежит в памяти несжатым */
const HEAVY = 40_000_000;
/** Эти свойства лист может получить от папки, в которой лежит */
const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
const OWN = ['Contents', 'Group', 'UserUnit'];

const kindOf = (x: PDFStream) => x.dict.lookup(N('Subtype'));

/** Команды рисунка прежние, изменилось только описание. Несжатое движок по дороге сжимает. */
const kept = (a: PDFObject, b: PDFObject) => a instanceof PDFStream && b instanceof PDFStream && (equal(a.getContents(), b.getContents()) || (kindOf(b) === N('Form') && equal(decode(a), decode(b))));

/** Есть ли у снимка прозрачные места: новых букв на них не было бы видно. Маску пишут и там, где она ничего не прячет. */
function holed({ dict }: PDFStream): boolean {
  if (dict.lookup(N('Mask'))) return true;
  const soft = dict.lookup(N('SMask'));
  if (!soft) return false;
  try {
    return !decodePDFRawStream(soft as PDFRawStream).decode().every((v) => v === 255);
  } catch {
    return true;
  }
}

/**
 * Где на листе лежит снимок с такими байтами: его имя, а если он внутри форм, то перед ним и их имена.
 * Дорога к нему должна быть одна: формы берут снимки из общих списков и бывают вложены в самих себя,
 * и тогда неизвестно, какой из дорог он попал на лист.
 */
function pathTo(top: PDFDict | undefined, raw: Uint8Array): PDFName[] | null {
  if (!top) return null;
  type Place = { res: PDFDict; name: PDFName };
  /** Через какую форму впервые пришли к этому описанию */
  const from = new Map<PDFDict, Place | null>([[top, null]]);
  const again = new Set<PDFDict>();
  const found: Place[] = [];
  for (const res of from.keys()) {
    const list = res.lookup(N('XObject'));
    if (!(list instanceof PDFDict)) continue;
    for (const name of list.keys()) {
      const x = list.lookup(name);
      if (!(x instanceof PDFStream)) continue;
      if (kindOf(x) === N('Image') && equal(x.getContents(), raw) && !holed(x)) found.push({ res, name });
      const inner = kindOf(x) === N('Form') ? x.dict.lookup(N('Resources')) : undefined;
      if (!(inner instanceof PDFDict)) continue;
      if (from.has(inner)) again.add(inner);
      else from.set(inner, { res, name });
    }
  }
  if (found.length !== 1) return null;
  const path: PDFName[] = [];
  for (let at: Place | null = found[0]; at; at = from.get(at.res)!) {
    if (again.has(at.res)) return null;
    path.unshift(at.name);
  }
  return path;
}

/** Описание листа, в котором вместо снимка стоит другой. Прежнее не трогаем: на него могут смотреть и другие листы. */
function swapped(context: PDFContext, res: PDFDict, [name, ...rest]: PDFName[], make: (old: PDFStream) => PDFStream): PDFDict {
  const list = res.lookup(N('XObject'), PDFDict);
  const old = list.lookup(name, PDFStream);
  let now: PDFStream;
  if (rest.length) {
    const dict = old.dict.clone(context);
    dict.set(N('Resources'), swapped(context, dict.lookup(N('Resources'), PDFDict), rest, make));
    now = PDFRawStream.of(dict, old.getContents());
  } else now = make(old);
  const [next, out] = [list.clone(context), res.clone(context)];
  next.set(name, context.register(now));
  out.set(N('XObject'), next);
  return out;
}

/**
 * Записывая форму заново, движок переводит её содержимое в меры, которые даёт её матрица, а саму матрицу оставляет в описании.
 * Форма повернулась бы и сжалась дважды, поэтому возвращаем содержимое в прежние меры.
 */
function upright(context: PDFContext, x: PDFObject): PDFObject {
  if (!(x instanceof PDFStream) || kindOf(x) !== N('Form')) return x;
  const back = inverse(matrixOf(x));
  return back.every((v, i) => v === IDENTITY[i]) ? x : prefixed(context, x, `${axes(back)}\n`);
}

/**
 * Поправить страницы движком PDFium. Записывая страницу, он обходит весь документ, и на тысяче страниц это минуты.
 * Поэтому он получает листы порциями, без соседей, закладок и ссылок, а готовое возвращается на прежние места.
 * Всё, что к содержимому страниц не относится, при этом остаётся нетронутым.
 *
 * edit получает номер листа в порции и номер страницы в документе и говорит, изменил ли он её.
 * paint — он будет закрашивать снимки.
 */
export async function rework(
  doc: PDFDocument, pages: Iterable<number>,
  edit: (d: PdfiumDoc, at: number, page: number) => boolean | Promise<boolean>,
  o: { annots?: boolean; paint?: boolean } = {},
): Promise<void> {
  await doc.flush();
  const { context, catalog } = doc;
  const list = [...pages];
  const notes = o.annots ? ['Annots'] : [];
  const look = sight(doc);
  /** Сколько точек в картинках листа. Считаем те, что он показывает: в списке могут стоять снимки всего документа. */
  const weigh = (i: number): number => {
    let sum = 0;
    for (const ref of look(doc.getPage(i), notes).refs) {
      const x = context.lookup(ref, PDFStream);
      for (const y of [x, x.dict.lookup(N('SMask')), x.dict.lookup(N('Mask'))]) if (y) sum += dotsIn(y);
    }
    return sum;
  };
  /** Где кончается порция, которая начинается с этого листа */
  const reach = (from: number): number => {
    let to = from + 1;
    if (!o.paint) return from + PORTION;
    for (let sum = weigh(list[from]); to < Math.min(list.length, from + PORTION); to++) if ((sum += weigh(list[to])) > HEAVY) break;
    return to;
  };
  const unite = o.paint ? ownPictures(doc, list, notes) : null;
  const [root, tree, note] = [context.nextRef(), context.nextRef(), context.nextRef()];
  // Кто на что ссылается. Общее для нескольких листов PDFium обязан копировать, а не править на месте.
  const users = new Map<PDFRef, number>();
  for (const [, x] of context.enumerateIndirectObjects()) links(x, (ref) => users.set(ref, (users.get(ref) ?? 0) + 1));

  for (let from = 0, to = 0; from < list.length; from = to) {
    to = reach(from);
    const part = list.slice(from, to).map((i) => doc.getPage(i));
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
    /** was — объект документа, given — каким его получит движок */
    const sent = new Map<number, { ref: PDFRef; was: PDFObject; given: PDFObject }>();
    const put = (x: PDFObject): PDFRef => {
      const ref = context.nextRef();
      sent.set(ref.objectNumber, { ref, was: x, given: x });
      light.assign(ref, x);
      return ref;
    };
    let fields = false;
    for (const page of part) {
      const { node, ref } = page;
      const sheet = PDFDict.withContext(light);
      sheet.set(N('Type'), N('Page'));
      sheet.set(N('Parent'), tree);
      for (const k of INHERITED) add(sheet, k, node.getInheritableAttribute(N(k)));
      for (const k of OWN) add(sheet, k, node.get(N(k)));
      const level = levelled(context, node.Resources(), () => contentOf(page), IDENTITY, put);
      if (level) {
        sheet.set(N('Contents'), put(context.flateStream(level.content)));
        sheet.set(N('Resources'), level.res);
      }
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

    walk(context, start, (ref, was) => {
      if (isPage(was) || sent.has(ref.objectNumber)) return false;
      let given = was;
      if (was instanceof PDFStream && kindOf(was) === N('Form')) {
        const res = was.dict.lookup(N('Resources'));
        const level = levelled(context, res instanceof PDFDict ? res : undefined, () => decode(was), matrixOf(was), put);
        if (level) {
          given = refilled(context, was, level.content);
          (given as PDFStream).dict.set(N('Resources'), level.res);
        }
      }
      sent.set(ref.objectNumber, { ref, was, given });
      light.assign(ref, given);
      links(was, seen);
      return true;
    });
    // На эти объекты смотрят и другие листы документа. Лишние ссылки скажут об этом PDFium,
    // но только из отдельного объекта: те, что лежат прямо в каталоге, он не считает.
    const shared = [...sent.values()].map((x) => x.ref).filter((ref) => (users.get(ref) ?? 0) > (inside.get(ref) ?? 0));
    if (o.paint) for (const { ref, was } of sent.values()) {
      const veil = veilOf(was);
      if (veil) shared.push(ref, ...split(light, ref, was as PDFStream, veil, () => context.nextRef()));
    }
    light.assign(note, light.obj([...shared, ...shared] as never));
    top.set(N('ListoShared'), note);
    light.assign(tree, light.obj({ Type: 'Pages', Kids: part.map((p) => p.ref), Count: part.length } as never));
    light.assign(root, top);
    light.trailerInfo.Root = root;

    const given = await PDFWriter.forContext(light, Infinity).serializeToBuffer();
    /** inside — слова снимков меняются в самих снимках, иначе поверх них */
    const work = (inside: boolean) => withPdfium({ name: 'x', bytes: given }, async (d) => {
      const touched: number[] = [];
      if (inside) d.renewed = [];
      for (const at of part.keys()) if (await edit(d, at, list[from + at])) touched.push(at);
      return { touched, bytes: touched.length ? d.save() : null, renewed: d.renewed ?? [], slots: d.slots };
    });
    const opened = ({ bytes }: { bytes: Uint8Array | null }) => (bytes ? loadPdf({ name: 'x', bytes }) : null);
    let done = await work(true);
    let out = await opened(done);
    // Снимок записан прямо среди команд листа или изменился ещё раз, и заменить его негде
    if (out && done.renewed.some(({ page, raw }) => [part[page], out!.getPage(page)].some(({ node }) => !pathTo(node.Resources(), raw)))) out = await opened((done = await work(false)));
    const { touched, renewed, slots } = done;
    if (!out) continue;
    if (slots.length) {
      const { fillLayer } = await import('./ops/text');
      await fillLayer(out, slots);
    }
    const fresh = new Map<number, PDFRef>();
    const placed = new Set<number>();
    const queue: PDFRef[] = [];
    /** Прежние объекты возвращаются под своими номерами, новые получают свободные */
    const place = (ref: PDFRef): PDFRef => {
      const n = ref.objectNumber;
      if (!placed.has(n)) {
        placed.add(n);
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
      const home = old?.ref ?? fresh.get(ref.objectNumber)!;
      const whole = sent.get(splitFrom(now) ?? -1);
      if (whole) context.assign(home, joined(doc, now as PDFStream, whole.was as PDFStream) ?? context.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1] } as never));
      else if (old && same(old.given, now)) {
        // Маски в осях листа документ ещё не видел
        context.assign(home, old.was);
        links(old.was, place);
      } else context.assign(home, bring(old && kept(old.given, now) ? now : upright(out.context, now)));
    }
    for (const { page, raw, ...now } of renewed) {
      const { node } = part[page];
      const [res, path] = [node.Resources()!, pathTo(node.Resources(), raw)!];
      node.set(N('Resources'), swapped(context, res, path, (old) => anew(context, old, now)));
    }
  }
  unite?.();
}
