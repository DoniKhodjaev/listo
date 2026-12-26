import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRef, PDFString, type PDFDocument } from '@cantoo/pdf-lib';
import { t } from '@/i18n';
import { visible } from './doc';
import { isPage, pairs, walk } from './graph';
import type { Box } from './pdfium';

export interface OutlineNode {
  title: string;
  /** Номер страницы с нуля */
  page: number;
  /** Место на странице, на которое показывает закладка: сколько от верха */
  y?: number;
  children: OutlineNode[];
}

const N = (s: string) => PDFName.of(s);

function nameTree(doc: PDFDocument): Map<string, unknown> {
  const map = new Map<string, unknown>();
  const old = doc.catalog.lookup(N('Dests'));
  if (old instanceof PDFDict) for (const [k, v] of old.entries()) map.set(k.decodeText(), doc.context.lookup(v));
  const names = doc.catalog.lookup(N('Names'));
  if (names instanceof PDFDict) for (const [k, v] of pairs(doc.context, names.get(N('Dests')))) if (k instanceof PDFString || k instanceof PDFHexString) map.set(k.decodeText(), doc.context.lookup(v));
  return map;
}

/**
 * Записать в ссылки и закладки сами страницы вместо имён. Имена вроде section.1 есть в каждой второй книге,
 * и после склейки ссылка из второго файла ушла бы в первый. Возвращает, были ли в документе имена.
 */
export function inlineNames(doc: PDFDocument): boolean {
  const { context, catalog } = doc;
  const tree = catalog.lookup(N('Names'));
  if (!catalog.has(N('Dests')) && !(tree instanceof PDFDict && tree.has(N('Dests')))) return false;
  const names = nameTree(doc);
  const fix = (d: PDFDict, key: string) => {
    const v = d.lookup(N(key));
    if (!(v instanceof PDFString || v instanceof PDFHexString || v instanceof PDFName)) return;
    let to = names.get(v.decodeText());
    if (to instanceof PDFDict) to = to.lookup(N('D'));
    if (to instanceof PDFArray) d.set(N(key), context.obj(to.asArray() as never));
  };
  const seen = new Set<unknown>();
  const action = (a: unknown): void => {
    if (seen.has(a)) return;
    seen.add(a);
    if (a instanceof PDFArray) for (let i = 0; i < a.size(); i++) action(a.lookup(i));
    if (!(a instanceof PDFDict)) return;
    if (String(a.lookup(N('S'))) === '/GoTo') fix(a, 'D');
    action(a.lookup(N('Next')));
  };
  const both = (d: PDFDict) => {
    fix(d, 'Dest');
    action(d.lookup(N('A')));
  };
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const a = annots!.lookup(i);
      if (a instanceof PDFDict) both(a);
    }
  }
  walk(context, [catalog.get(N('Outlines'))], (_, o) => {
    if (seen.has(o) || isPage(o)) return false;
    seen.add(o);
    if (o instanceof PDFDict) both(o);
    return true;
  }, [N('SE'), N('A')]);
  action(catalog.lookup(N('OpenAction')));
  catalog.delete(N('Dests'));
  if (tree instanceof PDFDict) tree.delete(N('Dests'));
  return true;
}

/** Где на странице верх нужного места. В записи стоит точка листа, а человеку нужно расстояние сверху. */
function topOf(doc: PDFDocument, dest: PDFArray, page: number): { y?: number } {
  const how = String(dest.lookup(1)).slice(1);
  const [left, top] = ({ XYZ: [2, 3], FitH: [0, 2], FitBH: [0, 2], FitR: [2, 5] } as Record<string, number[]>)[how] ?? [];
  const v = (i: number | undefined) => { const x = i && dest.lookup(i); return x instanceof PDFNumber ? x.asNumber() : undefined; };
  const y = v(top);
  if (y === undefined || page < 0 || page >= doc.getPageCount()) return {};
  return { y: Math.max(0, visible(doc.getPage(page))(v(left) ?? 0, y)[1]) };
}

/** Куда ведёт назначение: номер страницы с нуля или −1 и место на ней */
function destinations(doc: PDFDocument): (dest: unknown) => { page: number; y?: number } {
  const pageIndex = new Map(doc.getPages().map((p, i) => [p.ref.toString(), i]));
  let names: Map<string, unknown> | null = null;
  return (dest) => {
    if (dest instanceof PDFDict) dest = dest.lookup(N('D'));
    if (dest instanceof PDFString || dest instanceof PDFHexString || dest instanceof PDFName) {
      names ??= nameTree(doc);
      let v = names.get(dest.decodeText());
      if (v instanceof PDFDict) v = v.lookup(N('D'));
      dest = v;
    }
    if (dest instanceof PDFArray && dest.size()) {
      const target = dest.get(0);
      const page = target instanceof PDFRef ? pageIndex.get(target.toString()) ?? -1 : target instanceof PDFNumber ? target.asNumber() : -1;
      return { page, ...topOf(doc, dest, page) };
    }
    return { page: -1 };
  };
}

export interface PageLink {
  page: number;
  box: Box;
  /** Ведёт на сайт, почту или в файл */
  url?: string;
  /** Ведёт на страницу этого же документа, с нуля */
  target?: number;
  /** Сколько там от верха страницы до нужного места */
  y?: number;
}

/** Все ссылки документа по порядку страниц */
export function readLinks(doc: PDFDocument): PageLink[] {
  const resolve = destinations(doc);
  const out: PageLink[] = [];
  doc.getPages().forEach((page, i) => {
    const annots = page.node.Annots();
    if (!annots) return;
    const pt = visible(page);
    const here: PageLink[] = [];
    for (let k = 0; k < annots.size(); k++) {
      const a = annots.lookup(k);
      if (!(a instanceof PDFDict) || String(a.lookup(N('Subtype'))) !== '/Link') continue;
      const rect = a.lookup(N('Rect'));
      if (!(rect instanceof PDFArray) || rect.size() < 4) continue;
      const v = [0, 1, 2, 3].map((n) => (rect.lookup(n) as PDFNumber).asNumber());
      const [ax, ay] = pt(v[0], v[1]);
      const [bx, by] = pt(v[2], v[3]);
      const box = { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx), h: Math.abs(ay - by) };
      const act = a.lookup(N('A'));
      const uri = act instanceof PDFDict ? act.lookup(N('URI')) : undefined;
      if (uri instanceof PDFString || uri instanceof PDFHexString) here.push({ page: i, box, url: uri.decodeText() });
      else {
        const to = resolve(a.lookup(N('Dest')) ?? (act instanceof PDFDict ? act.lookup(N('D')) : undefined));
        if (to.page >= 0) here.push({ page: i, box, target: to.page, ...(to.y !== undefined && { y: to.y }) });
      }
    }
    // Ссылки одной строки бывают чуть разной высоты: сравниваем с запасом
    const row = (x: PageLink, y: PageLink) => (Math.abs(x.box.y - y.box.y) < Math.min(x.box.h, y.box.h) / 2 ? 0 : x.box.y - y.box.y);
    out.push(...here.sort((x, y) => row(x, y) || x.box.x - y.box.x));
  });
  return out;
}

export function readOutline(doc: PDFDocument): OutlineNode[] {
  const root = doc.catalog.lookup(N('Outlines'));
  if (!(root instanceof PDFDict)) return [];
  const resolve = destinations(doc);

  const seen = new Set<string>();
  const walk = (first: unknown, depth: number): OutlineNode[] => {
    const out: OutlineNode[] = [];
    let ref = first;
    while (ref instanceof PDFRef && !seen.has(ref.toString()) && depth < 12) {
      seen.add(ref.toString());
      const item = doc.context.lookup(ref);
      if (!(item instanceof PDFDict)) break;
      const t = item.lookup(N('Title'));
      const title = t instanceof PDFString || t instanceof PDFHexString ? t.decodeText() : '';
      let to = resolve(item.lookup(N('Dest')));
      if (to.page < 0) {
        const a = item.lookup(N('A'));
        if (a instanceof PDFDict && String(a.lookup(N('S'))) === '/GoTo') to = resolve(a.lookup(N('D')));
      }
      out.push({ title: title.replace(/[\u0000-\u001f]/g, ' ').trim(), ...to, children: walk(item.get(N('First')), depth + 1) });
      ref = item.get(N('Next'));
    }
    return out;
  };
  return walk(root.get(N('First')), 0);
}

export function writeOutline(doc: PDFDocument, nodes: OutlineNode[]): void {
  const pages = doc.getPages();
  const usable = prune(nodes, pages.length);
  if (!usable.length) {
    doc.catalog.delete(N('Outlines'));
    return;
  }
  const { context } = doc;
  const rootRef = context.nextRef();

  const build = (list: OutlineNode[], parent: PDFRef): { first: PDFRef; last: PDFRef; count: number } => {
    const refs = list.map(() => context.nextRef());
    let count = list.length;
    list.forEach((node, i) => {
      const d = context.obj({});
      d.set(N('Title'), PDFHexString.fromText(node.title || t`Страница ${node.page + 1}`));
      d.set(N('Parent'), parent);
      d.set(N('Dest'), context.obj([pages[node.page].ref, 'XYZ', PDFNull, PDFNull, PDFNull] as never));
      if (i > 0) d.set(N('Prev'), refs[i - 1]);
      if (i < refs.length - 1) d.set(N('Next'), refs[i + 1]);
      if (node.children.length) {
        const kids = build(node.children, refs[i]);
        d.set(N('First'), kids.first);
        d.set(N('Last'), kids.last);
        d.set(N('Count'), PDFNumber.of(kids.count));
        count += kids.count;
      }
      context.assign(refs[i], d);
    });
    return { first: refs[0], last: refs[refs.length - 1], count };
  };

  const top = build(usable, rootRef);
  const root = context.obj({ Type: 'Outlines' });
  root.set(N('First'), top.first);
  root.set(N('Last'), top.last);
  root.set(N('Count'), PDFNumber.of(top.count));
  context.assign(rootRef, root);
  doc.catalog.set(N('Outlines'), rootRef);
  doc.catalog.set(N('PageMode'), N('UseOutlines'));
}

/** Закладку на несуществующую страницу выбрасываем, а её вложенные поднимаем на уровень выше */
function prune(nodes: OutlineNode[], count: number): OutlineNode[] {
  const out: OutlineNode[] = [];
  for (const n of nodes) {
    const children = prune(n.children, count);
    if (n.page >= 0 && n.page < count) out.push({ ...n, children });
    else if (children.length) out.push(n.title ? { title: n.title, page: children[0].page, children } : children[0]);
  }
  return out;
}

export function mapOutline(nodes: OutlineNode[], fn: (page: number) => number): OutlineNode[] {
  return nodes.map((n) => ({ ...n, page: n.page < 0 ? -1 : fn(n.page), children: mapOutline(n.children, fn) }));
}

/** «Глава 1 … 3» построчно, вложенность — отступом. Удобно править руками. */
export function outlineToText(nodes: OutlineNode[], depth = 0): string {
  return nodes.map((n) => `${'  '.repeat(depth)}${n.title} … ${n.page + 1}\n${outlineToText(n.children, depth + 1)}`).join('');
}

export function textToOutline(text: string): OutlineNode[] {
  const root: OutlineNode[] = [];
  const stack: { depth: number; list: OutlineNode[] }[] = [{ depth: -1, list: root }];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const m = /^(\s*)(.*?)(?:\s*(?:…|\.{2,}|\t|\||—)\s*|\s+)(\d+)\s*$/.exec(line);
    if (!m) continue;
    const depth = Math.floor(m[1].replace(/\t/g, '  ').length / 2);
    const node: OutlineNode = { title: m[2].trim(), page: +m[3] - 1, children: [] };
    while (stack.length > 1 && stack.at(-1)!.depth >= depth) stack.pop();
    stack.at(-1)!.list.push(node);
    stack.push({ depth, list: node.children });
  }
  return root;
}
