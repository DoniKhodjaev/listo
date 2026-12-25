import { PDFArray, PDFDict, PDFHexString, PDFName, PDFRef, PDFStream, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { t } from '@/i18n';
import { fixForms, fixPage, markLists, rewrite } from './content';

/** Слои документа: оси и размеры на чертеже, печатные метки, переводы. Что из них видно, записано в каталоге, а не на страницах. */

const N = (s: string) => PDFName.of(s);
const list = (o: PDFObject | undefined): PDFObject[] => (o instanceof PDFArray ? o.asArray() : []);
const refs = (o: PDFObject | undefined): PDFRef[] => list(o).filter((r): r is PDFRef => r instanceof PDFRef);

/** Какие слои описаны и какие из них видны сразу после открытия */
function read(props: PDFDict): { all: PDFRef[]; visible: (r: PDFRef) => boolean } {
  const d = props.lookup(N('D'));
  const set = (k: string) => new Set<PDFObject>(d instanceof PDFDict ? list(d.lookup(N(k))) : []);
  const [on, off] = [set('ON'), set('OFF')];
  const base = !(d instanceof PDFDict && String(d.lookup(N('BaseState'))) === '/OFF');
  return { all: refs(props.lookup(N('OCGs'))), visible: (r) => !off.has(r) && (base || on.has(r)) };
}

/** Присоединить слои другого файла. Их описание уже лежит в этом документе, осталось вписать его в каталог. */
export function addLayers(doc: PDFDocument, props: PDFDict): void {
  const { context, catalog } = doc;
  const { all, visible } = read(props);
  if (!all.length) return;
  let own = catalog.lookup(N('OCProperties'));
  if (!(own instanceof PDFDict)) catalog.set(N('OCProperties'), context.register((own = context.obj({}))));
  const into = own as PDFDict;
  let d = into.lookup(N('D'));
  if (!(d instanceof PDFDict)) into.set(N('D'), (d = context.obj({})));
  const push = (dict: PDFDict, key: string, items: PDFObject[]) => {
    if (items.length || (key === 'OCGs' && !dict.has(N(key)))) dict.set(N(key), context.obj([...list(dict.lookup(N(key))), ...items] as never));
  };
  push(into, 'OCGs', all);
  push(d as PDFDict, 'ON', all.filter(visible));
  push(d as PDFDict, 'OFF', all.filter((r) => !visible(r)));
  const from = props.lookup(N('D'));
  if (from instanceof PDFDict) for (const key of ['Order', 'AS', 'Locked', 'RBGroups']) push(d as PDFDict, key, list(from.lookup(N(key))));
}

export interface Layer {
  name: string;
  on: boolean;
}

const title = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText().trim() : '') || t('Без названия');

function named(doc: PDFDocument): { ref: PDFRef; dict: PDFDict; name: string; on: boolean }[] {
  const props = doc.catalog.lookup(N('OCProperties'));
  if (!(props instanceof PDFDict)) return [];
  const { all, visible } = read(props);
  return all.flatMap((ref) => {
    const dict = doc.context.lookup(ref);
    return dict instanceof PDFDict ? [{ ref, dict, name: title(dict.lookup(N('Name'))), on: visible(ref) }] : [];
  });
}

/** Слои по порядку. Одноимённые переключаются вместе: в чертежах каждый лист заводит их заново. */
export function readLayers(doc: PDFDocument): Layer[] {
  const out = new Map<string, Layer>();
  for (const { name, on } of named(doc)) {
    const known = out.get(name);
    if (known) known.on ||= on;
    else out.set(name, { name, on });
  }
  return [...out.values()];
}

/** Показать одни слои и спрятать другие. Переключить их обратно можно в любой программе. */
export function switchLayers(doc: PDFDocument, state: Record<string, boolean>): number {
  const { context } = doc;
  const layers = named(doc);
  const want = (l: { name: string; on: boolean }) => state[l.name] ?? l.on;
  const changed = layers.filter((l) => want(l) !== l.on);
  if (!changed.length) return 0;
  const props = doc.catalog.lookup(N('OCProperties'), PDFDict);
  let d = props.lookup(N('D'));
  if (!(d instanceof PDFDict)) props.set(N('D'), (d = context.obj({})));
  const main = d as PDFDict;
  main.delete(N('BaseState'));
  main.set(N('ON'), context.obj(layers.filter(want).map((l) => l.ref) as never));
  main.set(N('OFF'), context.obj(layers.filter((l) => !want(l)).map((l) => l.ref) as never));
  // У слоя бывает своё правило «на экране видно, на бумаге нет». Оно сильнее общего списка, поэтому меняем и его
  for (const l of changed) {
    const usage = l.dict.lookup(N('Usage'));
    if (!(usage instanceof PDFDict)) continue;
    for (const [key, field] of [['View', 'ViewState'], ['Print', 'PrintState'], ['Export', 'ExportState']]) {
      const rule = usage.lookup(N(key));
      if (rule instanceof PDFDict && rule.has(N(field))) rule.set(N(field), N(want(l) ? 'ON' : 'OFF'));
    }
  }
  return changed.length;
}

/** Виден ли рисунок с такой меткой: она называет один слой, несколько или условие */
export function visibility(doc: PDFDocument): (mark: PDFObject | undefined) => boolean {
  const on = new Map(named(doc).map((l) => [l.ref as PDFObject, l.on]));
  const group = (o: PDFObject | undefined): boolean => (o && on.get(o)) ?? true;
  const formula = (o: PDFObject | undefined, depth = 0): boolean => {
    const e = o instanceof PDFRef ? doc.context.lookup(o) : o;
    if (!(e instanceof PDFArray)) return group(o);
    const [op, ...rest] = e.asArray();
    if (depth > 20) return true;
    if (String(op) === '/Not') return !formula(rest[0], depth + 1);
    return String(op) === '/Or' ? rest.some((x) => formula(x, depth + 1)) : rest.every((x) => formula(x, depth + 1));
  };
  return (mark) => {
    const m = mark instanceof PDFRef ? doc.context.lookup(mark) : mark;
    if (!(m instanceof PDFDict) || String(m.lookup(N('Type'))) !== '/OCMD') return group(mark);
    const rule = m.get(N('VE'));
    if (rule) return formula(rule);
    const one = m.get(N('OCGs'));
    const many = m.lookup(N('OCGs'));
    const states = (many instanceof PDFArray ? many.asArray() : one ? [one] : []).map(group);
    if (!states.length) return true;
    switch (String(m.lookup(N('P')))) {
      case '/AllOn': return states.every(Boolean);
      case '/AnyOff': return states.some((s) => !s);
      case '/AllOff': return !states.some(Boolean);
      default: return states.some(Boolean);
    }
  };
}

const PAINT = new Set(['f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 's', 'S']);

/** Убрать из содержимого то, что рисуют скрытые слои. Цвета, шрифты и сдвиги внутри них действуют дальше, поэтому остаются. */
function trim(src: Uint8Array, resources: PDFDict | undefined, seen: (mark: PDFObject | undefined) => boolean): Uint8Array | null {
  const at = (kind: string, name: string): PDFObject | undefined => {
    const d = resources?.lookup(N(kind));
    return d instanceof PDFDict ? d.get(N(name.slice(1))) : undefined;
  };
  const marks: { layer: boolean; hidden: boolean }[] = [];
  let hidden = 0;
  return rewrite(src, ({ name }, arg) => {
    if (name === 'BMC' || name === 'BDC') {
      const layer = name === 'BDC' && arg(-2) === '/OC';
      const off = layer && arg(-1).startsWith('/') && !seen(at('Properties', arg(-1)));
      marks.push({ layer, hidden: off });
      if (off) hidden++;
      return layer ? '' : null;
    }
    if (name === 'EMC') {
      const m = marks.pop();
      if (m?.hidden) hidden--;
      return m?.layer ? '' : null;
    }
    if (name === 'Do') {
      const x = resources?.context.lookup(at('XObject', arg(-1)));
      return hidden || (x instanceof PDFStream && x.dict.has(N('OC')) && !seen(x.dict.get(N('OC')))) ? '' : null;
    }
    if (!hidden) return null;
    if (PAINT.has(name)) return 'n';
    if (name === 'Tj' || name === 'TJ' || name === 'sh' || name === 'BI') return '';
    if (name === "'") return 'T*';
    return name === '"' ? `${arg(0)} Tw ${arg(1)} Tc T*` : null;
  });
}

/** Удалить скрытые слои насовсем, а видимые сделать обычным рисунком. Возвращает, сколько слоёв было скрыто. */
export function burnLayers(doc: PDFDocument): number {
  const { context, catalog } = doc;
  const all = readLayers(doc);
  if (!catalog.has(N('OCProperties'))) return 0;
  const seen = visibility(doc);
  for (const page of doc.getPages()) {
    fixPage(page, (c, resources) => trim(c, resources, seen));
    const annots = page.node.Annots();
    for (let i = (annots?.size() ?? 0) - 1; i >= 0; i--) {
      const a = annots!.lookup(i);
      if (!(a instanceof PDFDict) || !a.has(N('OC'))) continue;
      if (seen(a.get(N('OC')))) a.delete(N('OC'));
      else annots!.remove(i);
    }
  }
  fixForms(doc, (c, resources) => trim(c, resources, seen));
  // Метки видимых слоёв больше ни на что не указывают
  for (const marks of markLists(doc)) for (const [k] of marks.entries()) {
    const mark = marks.lookup(k);
    if (mark instanceof PDFDict && /^\/OC(G|MD)$/.test(String(mark.lookup(N('Type'))))) marks.delete(k);
  }
  for (const [, o] of context.enumerateIndirectObjects()) (o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : undefined)?.delete(N('OC'));
  catalog.delete(N('OCProperties'));
  return all.filter((l) => !l.on).length;
}
