import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFPageTree, PDFStream, PDFString, type PDFDocument, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';
import { fixForms, fixPage, markLists, rewrite, withoutKeys } from './content';
import { geometry, visualRect } from './doc';
import { visibility } from './layers';
import type { Box } from './pdfium';

/** Текст, который убрали со страницы, повторяется в других местах файла. Здесь его вычищают и оттуда. */

const N = (s: string) => PDFName.of(s);
const items = (o: PDFObject | undefined): PDFObject[] => (o instanceof PDFArray ? o.asArray() : []);
const dictOf = (o: PDFObject | undefined): PDFDict | undefined => (o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : undefined);

/* ---------------------------- Строки документа ---------------------------- */

/** Служебные строки: шрифты, контрольные суммы, подписи. Это не текст, и правка их сломает. */
const TECH = new Set(['CheckSum', 'DA', 'Lang', 'CharSet', 'FontFamily', 'Style', 'ID', 'CreationDate', 'ModDate', 'M']);

/** Заменить совпадения многоточием в названии, закладках, полях, адресах ссылок. Возвращает, сколько строк исправлено. */
export function scrubStrings(doc: PDFDocument, res: RegExp[]): number {
  const { context } = doc;
  let n = 0;
  const clean = (o: PDFObject): PDFObject | null => {
    if (!(o instanceof PDFString || o instanceof PDFHexString)) return null;
    const text = o.decodeText();
    const next = res.reduce((s, re) => s.replace(re, '…'), text);
    if (next === text) return null;
    n++;
    return PDFHexString.fromText(next);
  };
  const visit = (o: PDFObject | undefined): void => {
    if (o instanceof PDFArray) {
      if (String(o.get(0)) === '/Indexed') return; // палитра картинки
      o.asArray().forEach((x, i) => {
        const next = clean(x);
        if (next) o.set(i, next);
        else visit(x);
      });
    }
    const d = dictOf(o);
    if (!d || d.has(N('ByteRange')) || d.has(N('Registry'))) return;
    for (const [k, x] of d.entries()) {
      if (TECH.has(k.decodeText())) continue;
      const next = clean(x);
      if (next) d.set(k, next);
      else visit(x);
    }
  };
  for (const [ref, o] of context.enumerateIndirectObjects()) {
    const next = clean(o);
    if (next) context.assign(ref, next);
    else visit(o);
  }
  return n;
}

/** Черновики, миниатюры и копии страниц, которые программы прячут в файле рядом с настоящими */
export function dropCopies(doc: PDFDocument): void {
  const { context, catalog } = doc;
  for (const [, o] of context.enumerateIndirectObjects()) for (const k of ['Metadata', 'PieceInfo', 'Thumb', 'SpiderInfo']) dictOf(o)?.delete(N(k));
  const names = catalog.lookup(N('Names'));
  if (names instanceof PDFDict) for (const k of ['Templates', 'AlternatePresentations']) names.delete(N(k));
  const form = catalog.lookup(N('AcroForm'));
  if (form instanceof PDFDict) form.delete(N('XFA'));
}

/* ------------------------ Подсказки для чтения с экрана ------------------------ */

const HINTS = ['ActualText', 'Alt', 'E', 'T'];

/** Подсказки повторяют текст страницы другими словами. На листах, где что-то скрыто, их быть не должно. */
export function dropHints(doc: PDFDocument, pages: Iterable<number>): void {
  const { context } = doc;
  const hidden = new Set<PDFObject>();
  const cut = (content: Uint8Array) => rewrite(content, ({ name }, arg) => {
    const next = name === 'BDC' && arg(-1).startsWith('<<') ? withoutKeys(arg(-1), HINTS) : null;
    return next && `${arg(-2)} ${next} BDC`;
  });
  for (const i of pages) {
    const page = doc.getPage(i);
    hidden.add(page.ref);
    fixPage(page, cut);
  }
  fixForms(doc, cut);
  for (const marks of markLists(doc)) for (const [k] of marks.entries()) {
    const mark = marks.lookup(k);
    if (mark instanceof PDFDict && !mark.has(N('Type'))) for (const h of HINTS) mark.delete(N(h));
  }

  const seen = new Set<PDFObject>();
  /** Относится ли элемент разметки к листу, где что-то скрыто */
  const touches = (o: PDFObject | undefined, page: PDFObject | undefined): boolean => {
    const e = context.lookup(o);
    if (e instanceof PDFNumber) return !!page && hidden.has(page);
    if (!(e instanceof PDFDict) || seen.has(e)) return false;
    seen.add(e);
    const here = e.get(N('Pg')) ?? page;
    const kids = e.lookup(N('K'));
    const below = (kids instanceof PDFArray ? kids.asArray() : [e.get(N('K'))]).map((k) => touches(k, here)).some(Boolean);
    if (!below && !(here && hidden.has(here))) return false;
    for (const h of HINTS) e.delete(N(h));
    return true;
  };
  touches(doc.catalog.get(N('StructTreeRoot')), undefined);
}

/* ------------------------------ Пометки и поля ------------------------------ */

const ASIDE = 'ListoAside';
const GONE = 'ListoGone';
/** Под этими ключами лист хранит отложенное, пока с ним работают */
export const PARKED = [ASIDE, GONE];

/** Что остаётся от ссылки под скрытым местом: рамка и страница, на которую она ведёт. Подпись к ней могла повторять текст. */
const LINK = ['Type', 'Subtype', 'Rect', 'QuadPoints', 'Border', 'BS', 'C', 'H', 'F', 'P', 'A', 'Dest', 'StructParent'];

/** Ссылка внутри документа ничего не выдаёт, и оглавлению она нужна. Адрес сайта выдать может. */
function inner(a: PDFDict): boolean {
  const act = a.lookup(N('A'));
  return act instanceof PDFDict ? String(act.lookup(N('S'))) === '/GoTo' && !act.has(N('Next')) : a.has(N('Dest'));
}

export const kind = (a: PDFDict) => String(a.lookup(N('Subtype')));

/** Скрыта сама по себе или не показывается на экране: тогда впечатывать её нельзя, проступило бы лишнее */
const unseen = (a: PDFDict) => {
  const flags = a.lookup(N('F'));
  return flags instanceof PDFNumber && (flags.asNumber() & (2 | 32)) !== 0;
};

/** Отложить пометки листа. Те, что в gone, будут впечатаны и исчезнут, остальные вернёт putBack. */
export function park(page: PDFPage, gone: Set<PDFObject>, seen: (mark: PDFObject | undefined) => boolean): void {
  const { context } = page.doc;
  const all = items(page.node.Annots());
  // Ответы на пометку и её всплывающее окно уходят вместе с ней
  for (let before = -1; before !== gone.size; ) {
    before = gone.size;
    for (const ref of all) {
      const a = context.lookup(ref);
      const main = a instanceof PDFDict ? a.get(N('IRT')) ?? (kind(a) === '/Popup' ? a.get(N('Parent')) : undefined) : undefined;
      if (main && gone.has(main)) gone.add(ref);
    }
  }
  page.node.set(N(ASIDE), context.obj(all.filter((r) => !gone.has(r)) as never));
  page.node.set(N(GONE), context.obj([...gone] as never));
  // Ссылку впечатать нельзя, рисунка у неё нет: она просто исчезает
  page.node.set(N('Annots'), context.obj([...gone].filter((r) => {
    const a = context.lookup(r);
    return a instanceof PDFDict && !['/Link', '/Popup'].includes(kind(a)) && !unseen(a) && seen(a.get(N('OC')));
  }) as never));
}

/**
 * Поля и пометки под скрытым местом надо впечатать в лист, чтобы стереть вместе с ним.
 * Остальные на это время откладываем: анкета должна остаться анкетой, а ссылки ссылками.
 */
export function setAside(doc: PDFDocument, hidden: Map<number, Box[]>): void {
  const { context } = doc;
  const seen = visibility(doc);
  for (const [i, boxes] of hidden) {
    const page = doc.getPage(i);
    const all = items(page.node.Annots());
    if (!all.length) continue;
    const g = geometry(page);
    const areas = boxes.map((b) => visualRect(g, b.x, b.y, b.w, b.h));
    const gone = new Set<PDFObject>();
    for (const ref of all) {
      const a = context.lookup(ref);
      const r = a instanceof PDFDict ? items(a.lookup(N('Rect'))).map((v) => context.lookup(v)).map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN)) : [];
      const [x0, x1, y0, y1] = [Math.min(r[0], r[2]), Math.max(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[1], r[3])];
      // У пометки без места на листе не проверить, задета ли она
      const hit = r.length !== 4 || r.some(Number.isNaN) || areas.some((b) => x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]);
      if (hit && a instanceof PDFDict && kind(a) === '/Link' && inner(a)) {
        for (const k of a.keys()) if (!LINK.includes(k.decodeText())) a.delete(k);
      } else if (hit) gone.add(ref);
    }
    park(page, gone, seen);
  }
}

/** Вернуть отложенное, а от впечатанного не оставить и записи: на неё могла ссылаться разметка */
export function putBack(doc: PDFDocument): void {
  for (const { node } of doc.getPages()) {
    if (!node.has(N(GONE))) continue;
    for (const ref of items(node.lookup(N(GONE)))) {
      const a = doc.context.lookup(ref);
      if (a instanceof PDFDict) for (const [k] of a.entries()) a.delete(k);
    }
    const kept = items(node.lookup(N(ASIDE)));
    for (const k of PARKED) node.delete(N(k));
    if (kept.length) node.set(N('Annots'), doc.context.obj(kept as never));
    else node.delete(N('Annots'));
  }
}

/** Выбросить из анкеты поля, которых больше нет ни на одном листе */
export function tidyForm(doc: PDFDocument): void {
  const { context, catalog } = doc;
  const form = catalog.lookup(N('AcroForm'));
  if (!(form instanceof PDFDict)) return;
  const shown = new Set(doc.getPages().flatMap((p) => items(p.node.Annots()).map((r) => context.lookup(r))));
  const live = (ref: PDFObject, depth = 0): boolean => {
    const f = context.lookup(ref);
    if (!(f instanceof PDFDict) || depth > 40) return false;
    const kids = items(f.lookup(N('Kids')));
    if (!kids.length) return shown.has(f);
    const left = kids.filter((k) => live(k, depth + 1));
    if (left.length < kids.length) f.set(N('Kids'), context.obj(left as never));
    return left.length > 0;
  };
  // CO — порядок вычислений: он тоже держал бы убранные поля в файле
  for (const key of ['Fields', 'CO']) {
    const list = items(form.lookup(N(key)));
    const left = list.filter((f) => live(f));
    if (!left.length && key === 'Fields') {
      catalog.delete(N('AcroForm'));
      return;
    }
    if (left.length < list.length) form.set(N(key), context.obj(left as never));
  }
}

/** Оставить от документа одни страницы: ни свойств, ни закладок, ни вложений. Шрифты и снимки у каждой свои, и общие для папки не нужны. */
export function bare(doc: PDFDocument): void {
  const keep = ['Type', 'Pages', 'PageLayout', 'ViewerPreferences', 'Lang'];
  for (const [k] of doc.catalog.entries()) if (!keep.includes(k.decodeText())) doc.catalog.delete(k);
  for (const [, x] of doc.context.enumerateIndirectObjects()) if (x instanceof PDFPageTree) x.delete(N('Resources'));
  doc.context.trailerInfo.Info = undefined;
}

