import { PDFArray, PDFDict, PDFName, PDFStream, type PDFDocument, type PDFPage, type PDFRef } from '@cantoo/pdf-lib';
import { diffArrays } from 'diff';
import { dayStamp, quoted, t } from '@/i18n';
import { env, UserError, type OpCtx, type OutFile, type PdfFile } from '../env';
import { fixForms, fixPage, rewrite } from '../content';
import { ownPage, FontBook, geometry, loadPdf, newPdf, num, pagesToForms, placeForm, savePdf, textWidth, visualToUser } from '../doc';
import { fontBytes } from '../fonts';
import { chain, IDENTITY, inverse, type Mat } from '../matrix';
import { BACKWARDS, inOrder, lengthOf, pageWords, wordsToLines, type Word } from '../layout';
import { Painter } from '../painter';
import { PLACE, withPdfium, type Box, type Glyph, type Slot } from '../pdfium';
import { baseName, humanSize, pageSet, plural } from '../pages';
import { compact, looksEncrypted } from '../qpdf';
import { rework } from '../rework';
import { toGray } from '../pixels';
import { attachments } from '../carry';
import { readOutline } from '../outline';
import { openFlat, pdfOut, plain } from './organize';

/* ---------------------------- Невидимый текст ---------------------------- */

export interface LayerWord {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Базовая линия; если неизвестна, считаем от рамки */
  by?: number;
  size?: number;
  angle?: number;
  /** Где начинается первая буква, если слово стоит боком: рамка тогда начинается не там */
  bx?: number;
  /** Длина вдоль строки, если она известна точнее, чем по рамке */
  length?: number;
}

const glyphless = new WeakMap<PDFDocument, Promise<PDFRef>>();

/**
 * Шрифт без рисунка букв, как у Tesseract. Подходит для любого языка и весит меньше килобайта:
 * код символа — это сразу Юникод, поэтому поиск и копирование работают везде.
 */
function glyphlessFont(doc: PDFDocument): Promise<PDFRef> {
  let p = glyphless.get(doc);
  if (!p) {
    p = (async () => {
      const { context } = doc;
      const ttf = await fontBytes('glyphless.ttf');
      const file = context.register(context.flateStream(ttf, { Length1: ttf.length }));
      const map = new Uint8Array(131072);
      for (let i = 1; i < map.length; i += 2) map[i] = 1;
      const gids = context.register(context.flateStream(map));
      const cmap = context.register(
        context.flateStream(
          '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identify-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n',
        ),
      );
      const descriptor = context.register(
        context.obj({ Type: 'FontDescriptor', FontName: 'GlyphLessFont', Ascent: 1000, CapHeight: 1000, Descent: -1, Flags: 5, FontBBox: [0, 0, 500, 1000], ItalicAngle: 0, StemV: 80, FontFile2: file } as never),
      );
      const { PDFString } = await import('@cantoo/pdf-lib');
      const cid = context.register(
        context.obj({
          Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'GlyphLessFont', DW: 500, FontDescriptor: descriptor, CIDToGIDMap: gids,
          CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
        } as never),
      );
      return context.register(context.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'GlyphLessFont', Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: cmap } as never));
    })();
    glyphless.set(doc, p);
  }
  return p;
}

const utf16 = (s: string) => {
  let out = '';
  for (let i = 0; i < s.length; i++) out += s.charCodeAt(i).toString(16).padStart(4, '0');
  return out;
};

const MIRRORED: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«' };
/** Буквы в файле стоят слева направо, как их видно: в слова справа налево их складывает уже тот, кто читает. Числа и латиница внутри слова идут как обычно */
const asSeen = (text: string) => (BACKWARDS.test(text) ? text.match(/[\p{Nd}\p{Script=Latin}]+(?:[.,:/٫٬-][\p{Nd}\p{Script=Latin}]+)*|./gsu)!.reverse().map((c) => MIRRORED[c] ?? c).join('') : text);

/** Команды, которыми пишутся невидимые слова. fonts — шрифты того места, где они стоят, outer — как лежит на листе форма вокруг него. */
function lettering(page: PDFPage, words: LayerWord[], font: PDFRef, fonts: PDFDict, outer = IDENTITY): string {
  const g = geometry(page);
  let key = PDFName.of('OtOcr');
  for (let i = 0; fonts.has(key) && fonts.get(key) !== font; i++) key = PDFName.of(`OtOcr${i}`);
  fonts.set(key, font);
  const user = chain(visualToUser(g), inverse(outer));
  const out = ['q BT 3 Tr'];
  for (const w of words) {
    const size = Math.max(1, w.size ?? w.h);
    const length = w.length ?? lengthOf({ ...w, size });
    const tz = (length / (0.5 * size * w.text.length)) * 100;
    const base = w.by ?? w.y + w.h * 0.8;
    const rad = -((w.angle ?? 0) * Math.PI) / 180;
    const local: Mat = [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), w.bx ?? w.x, g.vh - base];
    out.push(`${key} ${num(size)} Tf ${num(tz)} Tz ${chain(local, user).map(num).join(' ')} Tm <${utf16(asSeen(w.text) + ' ')}> Tj`);
  }
  out.push('ET Q');
  return out.join('\n');
}

/** Положить невидимые слова поверх страницы. Координаты видимые, y вниз. */
export async function addWordsLayer(doc: PDFDocument, page: PDFPage, words: LayerWord[]): Promise<void> {
  const list = words.filter((w) => w.text.trim() && w.w > 0.1);
  if (!list.length) return;
  const font = await glyphlessFont(doc);
  ownPage(page);
  const { Font, Contents } = page.node.normalizedEntries();
  (Contents as PDFArray).push(doc.context.register(doc.context.flateStream(lettering(page, list, font, Font))));
}

/** Вписать слова туда, где движок оставил для них место: порядок чтения остаётся прежним */
export async function fillLayer(doc: PDFDocument, slots: Slot[]): Promise<void> {
  const font = await glyphlessFont(doc);
  const left = new Set(slots);
  const fix = (content: Uint8Array, res?: PDFDict) => {
    let inside = false;
    return rewrite(content, ({ name }, arg) => {
      if (inside) {
        inside = name !== 'Q';
        return inside ? '' : null;
      }
      const slot = name === 'w' ? slots[+arg(0) - PLACE] : undefined;
      if (!slot) return null;
      inside = true;
      left.delete(slot);
      const fonts = res!.lookupMaybe(PDFName.of('Font'), PDFDict) ?? doc.context.obj({});
      res!.set(PDFName.of('Font'), fonts);
      return lettering(doc.getPage(slot.page), slot.words, font, fonts, slot.outer);
    });
  };
  for (const at of new Set(slots.map((s) => s.page))) {
    ownPage(doc.getPage(at));
    fixPage(doc.getPage(at), fix);
  }
  if (left.size) fixForms(doc, fix);
  // Пустого места в форме не остаётся, если все буквы её шрифта нулевой ширины
  for (const { page, words } of left) await addWordsLayer(doc, doc.getPage(page), words);
}

export function wordsFromGlyphs(glyphs: Glyph[]): LayerWord[] {
  return pageWords(glyphs).map(({ text, x, y, w, h, by, bx, size, angle }) => ({ text, x, y, w, h, by, bx, size, angle }));
}

/**
 * Сдвинуть слова вслед за листом, повёрнутым вокруг середины на angle градусов по часовой стрелке.
 * Сами слова остаются прямыми: наклон скана не больше двух градусов, а косые слова не собрал бы в строки ни один разбор текста.
 */
export function turnWords(words: LayerWord[], angle: number, width: number, height: number): LayerWord[] {
  const rad = (angle * Math.PI) / 180;
  const [sin, cos] = [Math.sin(rad), Math.cos(rad) - 1];
  return words.map((w) => {
    const cx = w.x + w.w / 2 - width / 2;
    const cy = w.y + w.h / 2 - height / 2;
    const dy = cx * sin + cy * cos;
    const dx = cx * cos - cy * sin;
    return { ...w, x: w.x + dx, y: w.y + dy, ...(w.by === undefined ? {} : { by: w.by + dy }), ...(w.bx === undefined ? {} : { bx: w.bx + dx }) };
  });
}

/* --------------------------------- OCR --------------------------------- */

export interface OcrPlan {
  pages: { index: number; width: number; height: number; hasText: boolean }[];
}

/** Какие страницы нужно распознавать */
export async function ocrPlan(file: PdfFile, o: { force: boolean; pages?: string }): Promise<OcrPlan> {
  return withPdfium({ name: file.name, bytes: await plain(file) }, (d) => ({
    pages: [...pageSet(o.pages, d.pageCount)].map((index) => {
      const { width, height } = d.page(index);
      return { index, width, height, hasText: d.text(index).replace(/\s/g, '').length > 12 };
    }).filter((p) => o.force || !p.hasText),
  }));
}

export interface OcrPageResult {
  index: number;
  words: LayerWord[];
  /** Средняя уверенность, 0..100 */
  trust: number;
}

/** Какая доля слова со снимка уже закрыта текстом самой страницы */
function coverage(w: LayerWord, seen: LayerWord[]): number {
  let area = 0;
  for (const s of seen) {
    const width = Math.min(w.x + w.w, s.x + s.w) - Math.max(w.x, s.x);
    const height = Math.min(w.y + w.h, s.y + s.h) - Math.max(w.y, s.y);
    if (width > 0 && height > 0) area += width * height;
  }
  return area / (w.w * w.h || 1);
}

const plainWord = (s: string) => s.toLowerCase().replace(/ё/g, /* ru */ 'е').replace(/[^\p{L}\p{N}]/gu, '');

/** Буквы на странице видны правильные, а копируются «кракозябры»: у шрифта испорчена кодировка */
function garbled(over: LayerWord[], seen: LayerWord[], trust: number): boolean {
  const known = new Set(seen.map((w) => plainWord(w.text)));
  const read = over.map((w) => plainWord(w.text)).filter((s) => s.length > 3);
  return trust >= 75 && read.length >= 5 && read.filter((s) => known.has(s)).length < read.length / 2;
}

/**
 * Положить распознанные слова на страницы. Там, где на странице есть свой текст, второй раз его не пишем:
 * иначе поиск и копирование дадут каждое слово дважды. Страницу с испорченным текстом заменяем её снимком.
 */
export async function applyOcr(file: PdfFile, o: { pages: OcrPageResult[]; replace: boolean }): Promise<{ bytes: Uint8Array; redrawn: number }> {
  const doc = await loadPdf({ name: file.name, bytes: await plain(file) });
  const shots = new Map<number, Uint8Array>();
  const read = new Map(o.pages.map((p) => [p.index, p]));
  const layers: OcrPageResult[] = [];
  await rework(doc, read.keys(), async (d, at, i) => {
    const p = read.get(i)!;
    const removed = o.replace ? d.removeInvisibleText(at) : 0;
    const seen = wordsFromGlyphs(d.glyphs(at));
    const over = new Set(p.words.filter((w) => coverage(w, seen) > 0.4));
    const bad = o.replace && garbled([...over], seen, p.trust);
    if (bad) shots.set(i, await env().encodeImage(d.render(at, 250 / 72, { annots: false, print: true }), 'image/jpeg', 0.88));
    layers.push(bad ? p : { ...p, words: p.words.filter((w) => !over.has(w)) });
    return removed > 0;
  });
  for (const { index, words } of layers) {
    const page = doc.getPage(index);
    const shot = shots.get(index);
    if (shot) {
      const { vw, vh } = geometry(page);
      const whole = { x: 0, y: 0, w: vw, h: vh };
      page.node.set(PDFName.of('Contents'), doc.context.obj([]));
      page.node.set(PDFName.of('Resources'), doc.context.obj({}));
      placeForm(page, new Painter(doc, vw, vh).image(await doc.embedJpg(shot), 0, 0, vw, vh).toForm(), whole);
    }
    // Читают и ищут слова в том порядке, в каком они лежат в файле
    await addWordsLayer(doc, page, inOrder(words, geometry(page).vw));
  }
  const out = await savePdf(doc);
  // Прежнее содержимое снятых страниц в файле больше не нужно
  return { bytes: shots.size ? await compact(out) : out, redrawn: shots.size };
}

/* ------------------------------- Сведения ------------------------------- */

export interface DocStats {
  name: string;
  size: number;
  version: string;
  encrypted: boolean;
  pages: number;
  formats: { label: string; count: number }[];
  words: number;
  chars: number;
  charsNoSpaces: number;
  readingMinutes: number;
  images: number;
  scannedPages: number;
  fonts: { name: string; embedded: boolean; type: string }[];
  bookmarks: number;
  links: number;
  comments: number;
  fields: number;
  attachments: number;
  scripts: boolean;
  signatures: number;
  linearized: boolean;
  tagged: boolean;
}

export async function stats(file: PdfFile): Promise<DocStats> {
  const encrypted = looksEncrypted(file.bytes);
  const bytes = await plain(file);
  const doc = await loadPdf({ name: file.name, bytes });
  const head = new TextDecoder('latin1').decode(file.bytes.subarray(0, 1024));
  const formats = new Map<string, number>();
  const base = await withPdfium({ name: file.name, bytes }, (d) => {
    let words = 0;
    let chars = 0;
    let solid = 0;
    let images = 0;
    let scanned = 0;
    for (let i = 0; i < d.pageCount; i++) {
      const t = d.text(i);
      words += (t.match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu) ?? []).length;
      chars += t.replace(/\n/g, '').length;
      const s = t.replace(/\s/g, '').length;
      solid += s;
      const p = d.page(i);
      const list = d.images(i);
      images += list.length;
      if (s < 12 && list.some((m) => m.box.w * m.box.h > p.width * p.height * 0.5)) scanned++;
      const label = paperLabel(p.width, p.height);
      formats.set(label, (formats.get(label) ?? 0) + 1);
    }
    return { words, chars, solid, images, scanned, pages: d.pageCount };
  });

  let links = 0;
  let comments = 0;
  let fields = 0;
  let signatures = 0;
  const fonts = new Map<string, { name: string; embedded: boolean; type: string }>();
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = 0; annots && i < annots.size(); i++) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      const t = String(a.lookup(PDFName.of('Subtype')));
      if (t === '/Link') links++;
      else if (t === '/Widget') {
        if (String(a.lookup(PDFName.of('FT'))) === '/Sig') signatures++;
        else fields++;
      } else if (t !== '/Popup') comments++;
    }
  }
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict) || String(obj.lookup(PDFName.of('Type'))) !== '/Font') continue;
    const type = String(obj.lookup(PDFName.of('Subtype'))).slice(1);
    if (type.startsWith('CIDFont')) continue;
    const name = String(obj.lookup(PDFName.of('BaseFont')) ?? t('/без имени')).slice(1).replace(/^[A-Z]{6}\+/, '').replace(/#20/g, ' ');
    let fd = obj.lookup(PDFName.of('FontDescriptor'));
    const kids = obj.lookup(PDFName.of('DescendantFonts'));
    if (kids instanceof PDFArray) {
      const kid = kids.lookup(0);
      if (kid instanceof PDFDict) fd = kid.lookup(PDFName.of('FontDescriptor'));
    }
    const embedded = type === 'Type3' || (fd instanceof PDFDict && ['FontFile', 'FontFile2', 'FontFile3'].some((k) => fd.lookup(PDFName.of(k)) instanceof PDFStream));
    if (name !== 'GlyphLessFont') fonts.set(name, { name, embedded, type });
  }
  const count = (l: { children: unknown[] }[]): number => l.reduce((s, n) => s + 1 + count(n.children as never), 0);
  const names = doc.catalog.lookup(PDFName.of('Names'));
  return {
    name: file.name, size: file.bytes.length, encrypted,
    version: /%PDF-(\d\.\d)/.exec(head)?.[1] ?? '—',
    linearized: /\/Linearized/.test(head),
    pages: base.pages,
    formats: [...formats].map(([label, n]) => ({ label, count: n })).sort((a, b) => b.count - a.count),
    words: base.words, chars: base.chars, charsNoSpaces: base.solid,
    readingMinutes: Math.max(base.words ? 1 : 0, Math.round(base.words / 180)),
    images: base.images, scannedPages: base.scanned,
    fonts: [...fonts.values()].sort((a, b) => a.name.localeCompare(b.name)),
    bookmarks: count(readOutline(doc)), links, comments, fields, attachments: attachments(doc).length, signatures,
    scripts: (names instanceof PDFDict && names.has(PDFName.of('JavaScript'))) || doc.catalog.has(PDFName.of('AA')),
    tagged: doc.catalog.has(PDFName.of('StructTreeRoot')),
  };
}

export function paperLabel(w: number, h: number): string {
  const a = Math.round((Math.min(w, h) * 25.4) / 72);
  const b = Math.round((Math.max(w, h) * 25.4) / 72);
  const known: [string, number, number][] = [['A3', 297, 420], ['A4', 210, 297], ['A5', 148, 210], ['A6', 105, 148], ['Letter', 216, 279], ['Legal', 216, 356], ['A2', 420, 594]];
  const hit = known.find(([, x, y]) => Math.abs(x - a) <= 2 && Math.abs(y - b) <= 2);
  const side = w > h + 1 ? t(', альбомная') : '';
  return hit ? hit[0] + side : t`${Math.round((w * 25.4) / 72)} × ${Math.round((h * 25.4) / 72)} мм`;
}

/* --------------------------------- Поиск --------------------------------- */

export interface SearchHit {
  file: number;
  page: number;
  before: string;
  match: string;
  after: string;
  boxes: Box[];
}

const flat = (s: string) => s.replace(/\s+/g, ' ');

/** Текст вокруг находки. Дальний край режем между словами и отмечаем многоточием. */
const leftOf = (text: string, at: number) => flat(at > 60 ? text.slice(at - 60, at).replace(/^\S*\s+/, '…') : text.slice(0, at));
const rightOf = (text: string, at: number) => flat(at + 80 < text.length ? text.slice(at, at + 80).replace(/\s+\S*$/, '…') : text.slice(at));

export async function searchFiles(files: PdfFile[], o: { query: string; matchCase?: boolean; wholeWord?: boolean; regex?: boolean }, ctx: OpCtx): Promise<{ hits: SearchHit[]; empty: number[] }> {
  const q = o.query.trim();
  if (!q) throw new UserError(t('Введите, что искать'));
  let re: RegExp;
  try {
    const body = o.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+').replace(/[её]/g, /* ru */ '[её]').replace(/[ЕЁ]/g, /* ru */ '[ЕЁ]');
    re = new RegExp(o.wholeWord ? `(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])` : body, `gu${o.matchCase ? '' : 'i'}`);
  } catch {
    throw new UserError(t('Ошибка в регулярном выражении'));
  }
  const hits: SearchHit[] = [];
  const empty: number[] = [];
  for (const [fi, f] of files.entries()) {
    ctx.progress(fi / files.length, quoted(f.name));
    await withPdfium({ name: f.name, bytes: await plain(f) }, (d) => {
      let any = false;
      for (let i = 0; i < d.pageCount; i++) {
        const text = d.text(i);
        if (text.trim()) any = true;
        const found = [...text.matchAll(re)];
        if (!found.length) continue;
        const boxes = d.findRegex(i, re);
        found.forEach((m, k) => {
          hits.push({
            file: fi, page: i, match: flat(m[0]),
            before: leftOf(text, m.index), after: rightOf(text, m.index + m[0].length),
            boxes: boxes[k]?.boxes ?? [],
          });
        });
      }
      if (!any) empty.push(fi);
    });
  }
  return { hits, empty };
}

/* ------------------------------- Сравнение ------------------------------- */

export interface Change {
  kind: 'added' | 'removed' | 'changed' | 'visual';
  before: string;
  after: string;
  pageA: number;
  pageB: number;
  boxesA: Box[];
  boxesB: Box[];
}

export interface CompareResult {
  changes: Change[];
  pagesA: number;
  pagesB: number;
  /** Доля совпавших слов */
  similarity: number;
  /** Сравнивали картинками, потому что текста нет */
  visualOnly: boolean;
}

type Tagged = Word & { page: number };

export async function compare(a: PdfFile, b: PdfFile, o: { visual: boolean }, ctx: OpCtx): Promise<CompareResult> {
  const read = async (f: PdfFile) => withPdfium({ name: f.name, bytes: await plain(f) }, (d) => {
    const out: Tagged[] = [];
    for (let i = 0; i < d.pageCount; i++) {
      const h = d.page(i).height;
      for (const l of wordsToLines(pageWords(d.glyphs(i)), 50)) {
        // Номер страницы на полях переезжает вместе с текстом: это не правка
        if ((l.y < h * 0.08 || l.y + l.h > h * 0.92) && /^[-–—\s]*(стр\.?\s*)?\d{1,4}(\s*(из|\/)\s*\d{1,4})?[-–—\s]*$/i.test(l.text)) continue;
        for (const w of l.words) out.push({ ...w, page: i });
      }
    }
    return { words: out, pages: d.pageCount };
  });
  ctx.progress(0.05, t('Читаю первый файл'));
  const A = await read(a);
  ctx.progress(0.2, t('Читаю второй файл'));
  const B = await read(b);
  const visualOnly = !A.words.length || !B.words.length;
  const changes: Change[] = [];
  let equal = 0;

  if (!visualOnly) {
    ctx.progress(0.35, t('Сравниваю текст'));
    const key = (w: Tagged) => w.text.normalize('NFKC').replace(/[«»„“”"]/g, '"').replace(/[–—−]/g, '-');
    const parts = diffArrays(A.words.map(key), B.words.map(key));
    let ia = 0;
    let ib = 0;
    for (let k = 0; k < parts.length; k++) {
      const p = parts[k];
      const n = p.count ?? p.value.length;
      if (!p.added && !p.removed) {
        ia += n;
        ib += n;
        equal += n;
        continue;
      }
      let del: Tagged[] = [];
      let ins: Tagged[] = [];
      const take = (q: typeof p) => {
        const c = q.count ?? q.value.length;
        if (q.removed) {
          del = A.words.slice(ia, ia + c);
          ia += c;
        } else {
          ins = B.words.slice(ib, ib + c);
          ib += c;
        }
      };
      take(p);
      const next = parts[k + 1];
      if (next && ((p.removed && next.added) || (p.added && next.removed))) {
        take(next);
        k++;
      }
      changes.push({
        kind: del.length && ins.length ? 'changed' : del.length ? 'removed' : 'added',
        before: del.map((w) => w.text).join(' '), after: ins.map((w) => w.text).join(' '),
        pageA: del[0]?.page ?? A.words[Math.min(ia, A.words.length - 1)]?.page ?? 0,
        pageB: ins[0]?.page ?? B.words[Math.min(ib, B.words.length - 1)]?.page ?? 0,
        boxesA: lineBoxes(del.filter((w) => w.page === del[0].page)),
        boxesB: lineBoxes(ins.filter((w) => w.page === ins[0].page)),
      });
    }
  }

  if (o.visual || visualOnly) {
    const fa = { name: a.name, bytes: await plain(a) };
    const fb = { name: b.name, bytes: await plain(b) };
    await withPdfium(fa, (da) => withPdfium(fb, (db) => {
      const n = Math.min(da.pageCount, db.pageCount);
      for (let i = 0; i < n; i++) {
        ctx.progress(0.55 + (0.4 * i) / n, t`Сравниваю изображение, стр. ${i + 1}`);
        const pa = da.page(i);
        const s = Math.min(1.5, 1100 / Math.max(pa.width, pa.height));
        const ra = da.render(i, s);
        const pb = db.page(i);
        const rb = db.render(i, (s * pa.width) / pb.width);
        const boxes = diffBoxes(toGray(ra), ra.width, ra.height, toGray(rb), rb.width, rb.height).map((r) => ({ x: r.x / s, y: r.y / s, w: r.w / s, h: r.h / s }));
        // Не повторяем то, что уже нашли в тексте
        const known = changes.filter((c) => c.kind !== 'visual' && (c.pageA === i || c.pageB === i)).flatMap((c) => [...(c.pageA === i ? c.boxesA : []), ...(c.pageB === i ? c.boxesB : [])]);
        const fresh = boxes.filter((r) => !known.some((q) => q.x < r.x + r.w + 4 && q.x + q.w > r.x - 4 && q.y < r.y + r.h + 4 && q.y + q.h > r.y - 4));
        for (const r of fresh) changes.push({ kind: 'visual', before: '', after: '', pageA: i, pageB: i, boxesA: [r], boxesB: [r] });
      }
    }));
  }
  const most = Math.max(A.words.length, B.words.length, 1);
  return { changes, pagesA: A.pages, pagesB: B.pages, similarity: visualOnly ? (changes.length ? 0 : 1) : equal / most, visualOnly };
}

function lineBoxes(words: Tagged[]): Box[] {
  return wordsToLines(words, 3).map(({ x, y, w, h }) => ({ x: x - 1, y: y - 1, w: w + 2, h: h + 2 }));
}

/** Клетки, где картинки заметно отличаются, склеенные в прямоугольники */
function diffBoxes(a: Uint8Array, aw: number, ah: number, b: Uint8Array, bw: number, bh: number, cell = 12): Box[] {
  const cols = Math.ceil(aw / cell);
  const rows = Math.ceil(ah / cell);
  const mark = new Uint8Array(cols * rows);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      let n = 0;
      for (let y = cy * cell; y < Math.min(ah, (cy + 1) * cell); y++) {
        for (let x = cx * cell; x < Math.min(aw, (cx + 1) * cell); x++) {
          const va = a[y * aw + x];
          // Сдвиг на один пиксель — это сглаживание, а не правка
          let best = 255;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              const yy = y + dy;
              const vb = xx >= 0 && yy >= 0 && xx < bw && yy < bh ? b[yy * bw + xx] : 255;
              best = Math.min(best, Math.abs(va - vb));
            }
          }
          if (best > 60) n++;
        }
      }
      if (n > 5) mark[cy * cols + cx] = 1;
    }
  }
  const out: Box[] = [];
  const stack: number[] = [];
  for (let i = 0; i < mark.length; i++) {
    if (mark[i] !== 1) continue;
    let [x0, y0, x1, y1] = [cols, rows, 0, 0];
    stack.push(i);
    mark[i] = 2;
    while (stack.length) {
      const c = stack.pop()!;
      const cx = c % cols;
      const cy = Math.floor(c / cols);
      x0 = Math.min(x0, cx);
      x1 = Math.max(x1, cx);
      y0 = Math.min(y0, cy);
      y1 = Math.max(y1, cy);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const k = ny * cols + nx;
          if (mark[k] === 1) {
            mark[k] = 2;
            stack.push(k);
          }
        }
      }
    }
    out.push({ x: x0 * cell, y: y0 * cell, w: (x1 - x0 + 1) * cell, h: (y1 - y0 + 1) * cell });
  }
  return out;
}

/** Отчёт: страницы рядом, отличия подсвечены */
export async function compareReport(a: PdfFile, b: PdfFile, r: CompareResult): Promise<OutFile> {
  const doc = await newPdf();
  const [da, db] = [await openFlat(a), await openFlat(b)];
  const [fa, fb] = [await pagesToForms(doc, da.getPages()), await pagesToForms(doc, db.getPages())];
  const book = new FontBook(doc);
  const face = await book.face('arial');
  const bold = await book.face('arial', { bold: true });
  await book.cover(face, a.name + b.name);
  const [W, H] = [841.89, 595.28];
  const n = Math.max(fa.length, fb.length);
  for (let i = 0; i < n; i++) {
    const page = doc.addPage([W, H]);
    const p = new Painter(doc, W, H);
    const half = W / 2 - 24;
    const draw = (form: (typeof fa)[number] | undefined, x: number, title: string, boxes: { b: Box; c: string }[]) => {
      p.text(bold, clip(bold, title, 9, half), x, 22, 9, { color: '#1d2321' });
      if (!form) {
        p.text(face, t('Такой страницы нет'), x, 60, 10, { color: '#8a8f8c' });
        return;
      }
      const s = Math.min(half / form.width, (H - 60) / form.height);
      p.form(form, x, 32, form.width * s, form.height * s);
      p.rect(x, 32, form.width * s, form.height * s, { stroke: '#b9bfbb', lineWidth: 0.5 });
      for (const { b: q, c } of boxes) p.rect(x + q.x * s, 32 + q.y * s, q.w * s, q.h * s, { fill: c, blend: 'multiply', opacity: 0.55 });
    };
    const color = { added: '#8fe0a8', removed: '#ffb0a3', changed: '#ffe08a', visual: '#bcd0ff' };
    draw(fa[i], 16, t`Было: ${a.name}, стр. ${i + 1}`, r.changes.filter((c) => c.pageA === i).flatMap((c) => c.boxesA.map((q) => ({ b: q, c: color[c.kind] }))));
    draw(fb[i], W / 2 + 8, t`Стало: ${b.name}, стр. ${i + 1}`, r.changes.filter((c) => c.pageB === i).flatMap((c) => c.boxesB.map((q) => ({ b: q, c: color[c.kind] }))));
    p.text(face, t('Красным — убрано, зелёным — добавлено, жёлтым — изменено, голубым — отличается картинка'), 16, H - 10, 7.5, { color: '#5b635f' });
    placeForm(page, p.toForm(), { x: 0, y: 0, w: W, h: H });
  }
  return pdfOut(t`Сравнение ${baseName(a.name)} и ${baseName(b.name)}.pdf`, await savePdf(doc), `${r.changes.length} ${plural(r.changes.length, 'отличие', 'отличия', 'отличий')}`);
}

function clip(face: Parameters<typeof textWidth>[0], text: string, size: number, max: number): string {
  let t = text;
  while (t.length > 4 && textWidth(face, t, size) > max) t = t.slice(0, -2) + '…';
  return t;
}

/* ----------------------------- Контрольная сумма ----------------------------- */

export async function checksum(files: PdfFile[]): Promise<{ name: string; size: string; sha256: string; sha1: string }[]> {
  const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  return Promise.all(files.map(async (f) => ({
    name: f.name, size: humanSize(f.bytes.length),
    sha256: hex(await crypto.subtle.digest('SHA-256', f.bytes as BufferSource)), sha1: hex(await crypto.subtle.digest('SHA-1', f.bytes as BufferSource)),
  })));
}

/** Имя из содержимого: «Счёт {текст:№\s*(\d+)} от {дата}» */
export async function smartName(file: PdfFile, o: { template: string; index: number }): Promise<string> {
  const bytes = await plain(file);
  const text = await withPdfium({ name: file.name, bytes }, (d) => Array.from({ length: Math.min(3, d.pageCount) }, (_, i) => d.text(i)).join('\n'));
  const doc = await loadPdf({ name: file.name, bytes });
  const first = text.split('\n').map((l) => l.trim()).find((l) => /\p{L}/u.test(l)) ?? '';
  let title = '';
  try {
    title = doc.getTitle() ?? '';
  } catch {
    title = '';
  }
  const name = o.template.replace(/\{([^{}:]+)(?::([^{}]*(?:\{[^{}]*\}[^{}]*)*))?\}/g, (all, key: string, arg?: string) => {
    switch (key.trim().toLowerCase()) {
      case /* ru */ 'файл': case 'file': return baseName(file.name);
      case /* ru */ 'номер': case 'number': return String(o.index + 1).padStart(arg ? +arg : 1, '0');
      case /* ru */ 'дата': case 'date': return dayStamp();
      case /* ru */ 'страниц': case 'pages': return String(doc.getPageCount());
      case /* ru */ 'название': case 'title': return title || baseName(file.name);
      case /* ru */ 'строка': case 'line': return first;
      case /* ru */ 'текст': case 'text': {
        try {
          const m = new RegExp(arg || '.+', 'iu').exec(text);
          return (m?.[1] ?? m?.[0] ?? t('не найдено')).trim();
        } catch {
          throw new UserError(t`Ошибка в шаблоне «${arg}»`);
        }
      }
      default: return all;
    }
  });
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || baseName(file.name);
}

