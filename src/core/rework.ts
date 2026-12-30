import { decodePDFRawStream, PDFArray, PDFContext, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, PDFWriter, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { prefixed } from './content';
import { loadPdf } from './doc';
import { isPage, walk } from './graph';
import { IDENTITY, inverse, type Mat } from './matrix';
import { withPdfium, type PdfiumDoc } from './pdfium';
import { lossless, type Renewed } from './scan/mend';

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

/** Содержимое прежнее, изменилось только описание */
const kept = (a: PDFObject, b: PDFObject) => a instanceof PDFStream && b instanceof PDFStream && equal(a.getContents(), b.getContents());

const kindOf = (x: PDFStream) => x.dict.lookup(N('Subtype'));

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

/** Где на листе лежит снимок с такими байтами: его имя, а если он внутри форм, то перед ним и их имена */
function pathTo(res: PDFDict | undefined, raw: Uint8Array, depth = 0): PDFName[] | null {
  const list = res?.lookup(N('XObject'));
  if (!(list instanceof PDFDict)) return null;
  for (const name of list.keys()) {
    const x = list.lookup(name);
    if (!(x instanceof PDFStream)) continue;
    if (kindOf(x) === N('Image') && equal(x.getContents(), raw) && !holed(x)) return [name];
    const inner = kindOf(x) === N('Form') && depth < 8 && x.dict.lookup(N('Resources'));
    const rest = inner instanceof PDFDict && pathTo(inner, raw, depth + 1);
    if (rest) return [name, ...rest];
  }
  return null;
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

/** Тот же снимок с правкой: меняются байты и то, как они сжаты, а профиль цвета, маска и прочее остаются */
function anew(context: PDFContext, old: PDFStream, { jpeg, dots }: Renewed): PDFStream {
  const dict = old.dict.clone(context);
  // Другие варианты того же снимка показали бы прежние слова
  for (const k of ['Length', 'Alternates', 'OPI']) dict.delete(N(k));
  if (jpeg) {
    const [filter, params] = ['Filter', 'DecodeParms'].map((k) => dict.lookup(N(k)));
    if (filter instanceof PDFArray) {
      dict.set(N('Filter'), N('DCTDecode'));
      const last = params instanceof PDFArray ? params.lookup(filter.size() - 1) : undefined;
      if (last instanceof PDFDict) dict.set(N('DecodeParms'), last);
      else dict.delete(N('DecodeParms'));
    }
    return PDFRawStream.of(dict, jpeg);
  }
  const { bytes, bits, colors, two } = lossless(dots!);
  dict.set(N('Filter'), N('FlateDecode'));
  dict.set(N('DecodeParms'), context.obj({ Predictor: 15, Colors: colors, BitsPerComponent: bits, Columns: dots!.width }));
  dict.set(N('BitsPerComponent'), PDFNumber.of(bits));
  if (!dots!.same) {
    dict.delete(N('Decode'));
    const plain = !two || (two[0].every((v) => v === 0) && two[1].every((v) => v === 255));
    const hex = (list: number[]) => list.map((v) => v.toString(16).padStart(2, '0')).join('');
    dict.set(N('ColorSpace'), plain ? N(colors === 3 ? 'DeviceRGB' : 'DeviceGray') : context.obj([N('Indexed'), N('DeviceRGB'), 1, PDFHexString.of(hex(two.flat()))]));
  }
  return PDFRawStream.of(dict, bytes);
}

/**
 * Записывая форму заново, движок переводит её содержимое в меры, которые даёт её матрица, а саму матрицу оставляет в описании.
 * Форма повернулась бы и сжалась дважды, поэтому возвращаем содержимое в прежние меры.
 */
function upright(context: PDFContext, x: PDFObject): PDFObject {
  if (!(x instanceof PDFStream) || kindOf(x) !== N('Form')) return x;
  const mat = x.dict.lookup(N('Matrix'));
  if (!(mat instanceof PDFArray) || mat.size() !== 6) return x;
  const back = inverse(mat.asArray().map((_, i) => mat.lookup(i)).map((v) => (v instanceof PDFNumber ? v.asNumber() : 0)) as Mat);
  return back.every((v, i) => v === IDENTITY[i]) ? x : prefixed(context, x, `${back.map((v) => PDFNumber.of(v)).join(' ')} cm\n`);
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
      if (old && same(old.was, now)) links(now, place);
      else context.assign(old?.ref ?? fresh.get(ref.objectNumber)!, bring(old && kept(old.was, now) ? now : upright(out.context, now)));
    }
    for (const { page, raw, ...now } of renewed) {
      const { node } = part[page];
      const [res, path] = [node.Resources()!, pathTo(node.Resources(), raw)!];
      node.set(N('Resources'), swapped(context, res, path, (old) => anew(context, old, now)));
    }
  }
}
