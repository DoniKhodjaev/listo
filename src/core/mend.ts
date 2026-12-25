import {
  PDFArray, PDFBool, PDFCatalog, PDFDict, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, PDFPageLeaf, PDFPageTree, PDFRawStream, PDFRef, PDFStream, PDFString,
  type PDFDocument, type PDFObject,
} from '@cantoo/pdf-lib';

const N = (s: string) => PDFName.of(s);

/* Каким должно быть значение. Пустота и ссылка в никуда не подходят никуда, как и велит стандарт */
type Want = (v: PDFObject | undefined) => boolean;
const dict: Want = (v) => v instanceof PDFDict;
const list: Want = (v) => v instanceof PDFArray;
const name: Want = (v) => v instanceof PDFName;
const number: Want = (v) => v instanceof PDFNumber;
const text: Want = (v) => v instanceof PDFString || v instanceof PDFHexString;
const stream: Want = (v) => v instanceof PDFStream;
const flag: Want = (v) => v instanceof PDFBool;
const or = (...w: Want[]): Want => (v) => w.some((f) => f(v));
const listOf = (want: Want, sizes?: number[]): Want => (v) => v instanceof PDFArray && (!sizes || sizes.includes(v.size())) && v.asArray().every((_, i) => want(v.lookup(i)));
const share: Want = (v) => v instanceof PDFNumber && v.asNumber() >= 0 && v.asNumber() <= 1;
const box = listOf(number, [4]);
const color = listOf(share, [0, 1, 3, 4]);

type Shape = Record<string, Want>;
const all = (keys: string, want: Want): Shape => Object.fromEntries(keys.split(' ').map((k) => [k, want]));

const CATALOG: Shape = {
  ...all('Names Outlines AcroForm OCProperties PageLabels StructTreeRoot MarkInfo ViewerPreferences Dests Extensions Collection', dict),
  ...all('AF OutputIntents Threads', list), ...all('PageMode PageLayout', name), Lang: text, Metadata: stream,
};
const RESOURCES = all('Font XObject ExtGState ColorSpace Pattern Shading Properties', dict);
const INHERITED: Shape = { Resources: dict, Rotate: number };
const PAGE: Shape = { ...INHERITED, ...all('BleedBox TrimBox ArtBox', box), Contents: or(stream, list), Annots: list, Group: dict, UserUnit: number, AF: list };
const ANNOT: Shape = {
  ...all('AP MK BS A AA OC', dict), ...all('Border QuadPoints InkList Vertices', list), ...all('Subtype AS H', name), ...all('F CA', number), ...all('Contents NM', text), C: color,
};
const DRAWN = all('N D R', or(dict, stream));
const LOOK: Shape = { ...all('BC BG', color), ...all('CA RC AC', text), ...all('R TP', number), ...all('I RI IX', stream) };
const FIELD: Shape = {
  FT: name, ...all('T TU TM DA', text), ...all('Ff MaxLen Q TI', number), ...all('Kids I', list), ...all('AA Lock SV', dict),
  Opt: listOf(or(text, listOf(text, [2]))),
};
const FORM: Shape = { Fields: list, DR: dict, DA: text, Q: number, CO: list, SigFlags: number, XFA: or(stream, list), NeedAppearances: flag };
const STREAM: Shape = { DecodeParms: or(dict, list), Resources: dict, Matrix: listOf(number, [6]), BBox: box, Group: dict };
/** Способы сжатия, которые знает стандарт, и их короткие имена */
const FILTERS: Record<string, string> = {
  FlateDecode: 'Fl', LZWDecode: 'LZW', ASCII85Decode: 'A85', ASCIIHexDecode: 'AHx', RunLengthDecode: 'RL', DCTDecode: 'DCT', CCITTFaxDecode: 'CCF', JBIG2Decode: '', JPXDecode: '', Crypt: '',
};
const zlib = (a: number, b: number) => (a & 15) === 8 && a >> 4 < 8 && ((a << 8) | b) % 31 === 0 && !(b & 32);
const INFO = all('Title Author Subject Keywords Creator Producer CreationDate ModDate', text);

export interface Mended {
  /** Сколько ошибок исправлено */
  fixed: number;
  /** Сколько листов потеряно: на их месте пустые */
  lost: number;
  /** Все ли объекты файла прочитаны */
  clear: boolean;
}

/**
 * Привести открытый документ в порядок. pdf-lib ждёт на каждом месте значения строго своего вида и на повреждённом файле
 * остановился бы посреди работы. Другие программы такое значение просто не замечают, поэтому убираем его и мы.
 * У здорового документа ничего не меняется.
 */
export function mend(doc: PDFDocument): Mended {
  const { context } = doc;
  let fixed = 0;
  let clear = true;

  /** Оставить только значения нужного вида */
  const fit = (d: PDFDict, shape: Shape) => {
    for (const key in shape) {
      const k = N(key);
      if (d.has(k) && !shape[key](d.lookup(k))) {
        // Пустое значение и отсутствие значения одно и то же, это не ошибка
        if (d.get(k)) fixed++;
        d.delete(k);
      }
    }
  };
  const sift = (l: PDFArray, want: Want) => {
    for (let i = l.size() - 1; i >= 0; i--) {
      if (want(l.lookup(i))) continue;
      l.remove(i);
      fixed++;
    }
  };
  const put = (d: PDFDict, key: string, v: PDFObject) => {
    d.set(N(key), v);
    fixed++;
  };

  /* ---------------- Каталог ---------------- */

  const tree = (o: PDFObject | undefined): o is PDFDict => o instanceof PDFDict && o.lookup(N('Kids')) instanceof PDFArray;
  let { catalog } = doc;
  if (!(catalog instanceof PDFCatalog)) {
    // Каталог потерян или не подписан. Без него документ не открыть, поэтому собираем заново из того, что осталось
    const was = context.lookup(context.trailerInfo.Root);
    catalog = PDFCatalog.fromMapWithContext(new Map(was instanceof PDFDict && !(was instanceof PDFPageLeaf) ? was.entries() : []), context);
    put(catalog, 'Type', N('Catalog'));
    context.trailerInfo.Root = context.register(catalog);
    (doc as { catalog: PDFCatalog }).catalog = catalog;
  }
  /** Номер первого листа ветки: листы почти всегда записаны по порядку, а ветки как придётся */
  const first = (ref: PDFObject | undefined, deep = 0): number => {
    const o = context.lookup(ref);
    return deep < 40 && tree(o) && o.lookup(N('Kids'), PDFArray).size() ? first(o.lookup(N('Kids'), PDFArray).get(0), deep + 1) : ref instanceof PDFRef ? ref.objectNumber : 0;
  };
  /** Дерево страниц потеряно: собираем листы и ветки, оставшиеся без родителя */
  const gather = (all: boolean) => {
    const loose = context.enumerateIndirectObjects().filter(([, o]) => (o instanceof PDFPageLeaf && (all || !tree(o.lookup(N('Parent'))))) || (!all && o instanceof PDFPageTree && tree(o) && !tree(o.lookup(N('Parent')))));
    if (loose.length === 1 && loose[0][1] instanceof PDFPageTree) return put(catalog, 'Pages', loose[0][0]);
    const top = PDFPageTree.withContext(context);
    for (const [ref] of loose.sort(([a], [b]) => first(a) - first(b))) top.Kids().push(ref);
    put(catalog, 'Pages', context.register(top));
  };
  if (!tree(catalog.lookup(N('Pages')))) gather(false);
  fit(catalog, CATALOG);
  const names = catalog.lookup(N('Names'));
  if (names instanceof PDFDict) {
    fit(names, all('EmbeddedFiles Dests JavaScript', dict));
    const files = names.lookup(N('EmbeddedFiles'));
    if (files instanceof PDFDict) fit(files, all('Names Kids', list));
  }
  const info = context.lookup(context.trailerInfo.Info);
  if (info instanceof PDFDict) fit(info, INFO);

  /* ---------------- Страницы ---------------- */

  const pageLike = (d: PDFDict) => !(d instanceof PDFCatalog) && (d instanceof PDFPageLeaf || d instanceof PDFPageTree || ['Kids', 'Contents', 'MediaBox', 'Resources'].some((k) => d.has(N(k))));
  const branchy = (d: PDFDict) => {
    const type = String(d.lookup(N('Type')));
    return type === '/Pages' || (type !== '/Page' && d.has(N('Kids')));
  };
  const lost: PDFPageLeaf[] = [];
  const met = new Set<PDFObject>();
  /** Один и тот же лист записан в дереве дважды. Второй делаем отдельным, иначе правка одного изменит оба. */
  const twin = (d: PDFDict): PDFDict => {
    const copy = d.clone(context);
    for (const k of ['Kids', 'Annots', 'Contents']) {
      const l = d.lookup(N(k));
      if (l instanceof PDFArray) copy.set(N(k), l.clone(context));
    }
    fixed++;
    return copy;
  };
  /** Пройти ветку: у каждого узла свой вид, верный родитель и верный счёт листов */
  const grow = (node: PDFDict, ref: PDFRef, above: PDFObject[]): number => {
    fit(node, INHERITED);
    const kids = node.lookup(N('Kids'));
    if (!(kids instanceof PDFArray)) {
      put(node, 'Kids', context.obj([]));
      put(node, 'Count', context.obj(0));
      return 0;
    }
    let count = 0;
    for (let i = 0; i < kids.size(); i++) {
      const at = kids.get(i);
      let kid = kids.lookup(i);
      if (kid && ([node, ...above].includes(kid) || met.size > 1e6)) {
        kids.remove(i--);
        fixed++;
        continue;
      }
      // Номер, какого не бывает, — тоже порча
      let own = at instanceof PDFRef && at.objectNumber < 8e6 ? at : context.nextRef();
      if (!(kid instanceof PDFDict) || !pageLike(kid)) {
        // Ветку восстанавливаем по листам, которые на неё ссылаются. Иначе ставим пустой лист: остальные сохранят свои номера
        const gone = !kid || kid instanceof PDFInvalidObject;
        const orphans = gone ? context.enumerateIndirectObjects().filter(([, o]) => (o instanceof PDFPageLeaf || o instanceof PDFPageTree) && o.get(N('Parent')) === at) : [];
        if (!gone) own = context.nextRef();
        if (orphans.length) {
          kid = PDFPageTree.withContext(context, ref);
          for (const [r] of orphans) (kid as PDFPageTree).Kids().push(r);
        } else {
          kid = PDFPageLeaf.fromMapWithContext(new Map([[N('Type'), N('Page')]]), context);
          lost.push(kid as PDFPageLeaf);
        }
        fixed++;
      }
      if (met.has(kid as PDFDict)) {
        kid = twin(kid as PDFDict);
        own = context.nextRef();
      }
      const d = kid as PDFDict;
      const branch = branchy(d);
      if (!(branch ? d instanceof PDFPageTree : d instanceof PDFPageLeaf)) {
        kid = (branch ? PDFPageTree : PDFPageLeaf).fromMapWithContext(new Map(d.entries()), context);
        put(kid as PDFDict, 'Type', N(branch ? 'Pages' : 'Page'));
      }
      met.add(kid!);
      if (context.lookup(own) !== kid) context.assign(own, kid!);
      if (own !== at) kids.set(i, own);
      if ((kid as PDFDict).get(N('Parent')) !== ref) put(kid as PDFDict, 'Parent', ref);
      count += branch ? grow(kid as PDFDict, own, [node, ...above]) : 1;
    }
    const said = node.lookup(N('Count'));
    if (!(said instanceof PDFNumber) || said.asNumber() !== count) put(node, 'Count', context.obj(count));
    return count;
  };
  const count = () => {
    lost.length = 0;
    met.clear();
    let root = catalog.get(N('Pages'))!;
    let top = catalog.lookup(N('Pages')) as PDFDict;
    if (!(top instanceof PDFPageTree)) {
      top = PDFPageTree.fromMapWithContext(new Map(top.entries()), context);
      put(top, 'Type', N('Pages'));
      if (root instanceof PDFRef) context.assign(root, top);
    }
    if (!(root instanceof PDFRef)) put(catalog, 'Pages', (root = context.register(top)));
    if (top.has(N('Parent'))) {
      top.delete(N('Parent'));
      fixed++;
    }
    return grow(top, root as PDFRef, []) - lost.length;
  };
  // Дерево есть, но ни одного целого листа в нём не осталось
  if (!count()) {
    gather(true);
    count();
  }

  const pages = doc.getPages();
  const like = pages.find((p) => !lost.includes(p.node))?.node;
  for (const node of lost) {
    for (const k of ['MediaBox', 'Rotate']) {
      const v = like?.getInheritableAttribute(N(k));
      if (v) node.set(N(k), v);
    }
  }

  /* ---------------- Содержимое ---------------- */

  const done = new Set<PDFObject>();
  const once = (o: PDFObject | undefined): o is PDFObject => !!o && !done.has(o) && !!done.add(o);
  const resources = (d: PDFObject | undefined) => {
    if (once(d) && d instanceof PDFDict) fit(d, RESOURCES);
  };
  for (const [ref, o] of context.enumerateIndirectObjects()) {
    if (o instanceof PDFInvalidObject) clear = false;
    if (!(o instanceof PDFStream)) continue;
    fit(o.dict, STREAM);
    resources(o.dict.lookup(N('Resources')));
    if (!(o instanceof PDFRawStream) || !o.dict.has(N('Filter'))) continue;
    const way = o.dict.lookup(N('Filter'));
    const ways = (way instanceof PDFArray ? way.asArray().map((_, i) => way.lookup(i)) : [way]).map((f) => (f instanceof PDFName ? f.decodeText() : ''));
    const full = ways.map((f) => (f in FILTERS ? f : Object.keys(FILTERS).find((k) => f && FILTERS[k] === f)));
    const [a, b] = o.contents;
    if (full.some((f) => !f)) {
      // Способ сжатия испорчен, но узнаётся по первым байтам
      const guess = zlib(a, b) ? 'FlateDecode' : a === 0xff && b === 0xd8 ? 'DCTDecode' : '';
      if (guess) put(o.dict, 'Filter', N(guess));
      else fit(o.dict, { Filter: () => false });
    } else if (full.some((f, i) => f !== ways[i])) o.dict.set(N('Filter'), context.obj((full.length > 1 ? full : full[0]) as never));
    if (full[0] === 'FlateDecode' && !zlib(a, b) && o.contents.length > 6) {
      // Испорчены только два первых байта: они у всех одинаковы
      const data = o.contents.slice();
      data.set([0x78, 0x9c]);
      context.assign(ref, PDFRawStream.of(o.dict, data));
      fixed++;
    }
  }

  /** Какие рамки на страницах говорят, что принадлежат полю */
  const frames = new Map<PDFObject, PDFRef[]>();
  const annotation = (a: PDFDict, ref: PDFObject | undefined) => {
    fit(a, ANNOT);
    const up = a.get(N('Parent'));
    if (up && ref instanceof PDFRef && String(a.lookup(N('Subtype'))) === '/Widget') frames.set(up, [...(frames.get(up) ?? []), ref]);
    const drawn = a.lookup(N('AP'));
    if (drawn instanceof PDFDict) {
      fit(drawn, DRAWN);
      // Без обычного вида остальные не нужны
      if (!drawn.has(N('N'))) fit(a, { AP: () => false });
    }
    const look = a.lookup(N('MK'));
    if (look instanceof PDFDict) fit(look, LOOK);
    const r = a.lookup(N('Rect'));
    if (box(r)) return;
    const v = r instanceof PDFArray && r.size() === 4 ? r.asArray().map((x) => context.lookup(x)).map((x) => (x instanceof PDFNumber ? x.asNumber() : 0)) : [0, 0, 0, 0];
    put(a, 'Rect', context.obj(v));
  };
  const mark: Want = (v) => v instanceof PDFDict && !(v instanceof PDFPageLeaf || v instanceof PDFPageTree || v instanceof PDFCatalog);
  for (const { node } of pages) {
    fit(node, PAGE);
    resources(node.Resources());
    const parts = node.lookup(N('Contents'));
    if (once(parts) && parts instanceof PDFArray) sift(parts, stream);
    const marks = node.Annots();
    if (!once(marks)) continue;
    sift(marks as PDFArray, mark);
    for (let i = 0; i < (marks as PDFArray).size(); i++) annotation((marks as PDFArray).lookup(i) as PDFDict, (marks as PDFArray).get(i));
  }

  /* ---------------- Анкета ---------------- */

  const form = catalog.lookup(N('AcroForm'));
  if (form instanceof PDFDict) {
    fit(form, FORM);
    /** Поле без вида показать нечем: из анкеты оно уходит, а на странице остаётся */
    const field = (l: PDFArray, parent: PDFRef | null, type: PDFObject | undefined, above: PDFObject[]) => {
      sift(l, mark);
      for (let i = l.size() - 1; i >= 0; i--) {
        const f = l.lookup(i) as PDFDict;
        if (above.includes(f)) {
          l.remove(i);
          fixed++;
          continue;
        }
        const at = l.get(i);
        const ref = at instanceof PDFRef ? at : context.register(f);
        if (ref !== at) l.set(i, ref);
        fit(f, FIELD);
        if (parent && f.get(N('Parent')) !== parent) put(f, 'Parent', parent);
        if (!parent && f.has(N('Parent'))) {
          f.delete(N('Parent'));
          fixed++;
        }
        const own = f.lookup(N('FT')) ?? type;
        const single = !f.has(N('Kids')) && !(f.lookup(N('Rect')) instanceof PDFArray);
        // Рамка без размера и без имени: показать нечего
        if (parent && single && !f.has(N('T'))) {
          l.remove(i);
          fixed++;
          continue;
        }
        const back = () => put(f, 'Kids', context.obj((frames.get(ref) ?? []) as never));
        if (own && single) back();
        const kids = f.lookup(N('Kids'));
        if (kids instanceof PDFArray) field(kids, ref, own, [f, ...above]);
        // Поле потеряло свои рамки, но они его помнят
        if (kids instanceof PDFArray && !kids.size() && frames.has(ref)) back();
        const group = kids instanceof PDFArray && kids.asArray().some((_, k) => (kids.lookup(k) as PDFDict).has(N('T')));
        if (own || group || (parent && !f.has(N('T')))) continue;
        l.remove(i);
        fixed++;
      }
    };
    const top = form.lookup(N('Fields'));
    if (top instanceof PDFArray) field(top, null, undefined, []);
    else put(form, 'Fields', context.obj([]));
  }

  return { fixed, clear, lost: lost.length };
}

/**
 * Лист без размера PDFium считает листом 612 на 792 пункта, а при обрезке мимо листа показывает пустоту.
 * Записываем настоящую рамку явно, чтобы все инструменты и программы видели одно и то же.
 */
export function frame(doc: PDFDocument): void {
  const { context } = doc;
  for (const { node } of doc.getPages()) {
    const box = (key: string): [number, number, number, number] | null => {
      const a = context.lookup(node.getInheritableAttribute(N(key)));
      if (!(a instanceof PDFArray) || a.size() !== 4) return null;
      const [x0, y0, x1, y1] = a.asArray().map((v) => context.lookup(v)).map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN));
      const r: [number, number, number, number] = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
      return r[2] - r[0] > 0 && r[3] - r[1] > 0 ? r : null;
    };
    let media = box('MediaBox');
    if (!media) node.set(N('MediaBox'), context.obj((media = [0, 0, 612, 792])));
    if (!node.getInheritableAttribute(N('CropBox'))) continue;
    const crop = box('CropBox');
    const seen = crop && Math.min(crop[2], media[2]) - Math.max(crop[0], media[0]) > 0.5 && Math.min(crop[3], media[3]) - Math.max(crop[1], media[1]) > 0.5;
    if (!seen) node.set(N('CropBox'), context.obj(media));
  }
}
