import { PDFArray, PDFDict, PDFName, PDFNumber, degrees, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import { t } from '@/i18n';
import { UserError, type OpCtx, type OutFile, type PdfFile } from '../env';
import { assemble, compact, decrypt, looksEncrypted, splitEvery } from '../qpdf';
import { openPdfium, withPdfium, type PdfiumDoc } from '../pdfium';
import { flawed, ownPage, geometry, loadPdf, newPdf, num, pagesToForms, placeForm, savePdf, sound, userToVisual, visualRect, visualToUser } from '../doc';
import { Painter } from '../painter';
import { baseName, mm, pageSet, paperSize, parseGroups, parsePages } from '../pages';
import { inlineNames, mapOutline, readOutline, writeOutline, type OutlineNode } from '../outline';
import { dropFiles, settle, unload } from '../carry';
import { scales } from '../graph';
import { dropTags, tidyTags } from '../tags';
import { contentBounds, distance, fingerprint, inkRatio, skewAngle } from '../pixels';
import { press } from '../press';
import { rework } from '../rework';
import { dropCopies } from '../scrub';
import { watch } from '../shown';
import { chain, rotate, scale, translate, type Mat } from '../matrix';

export const pdfOut = (name: string, bytes: Uint8Array, note?: string): OutFile => ({ name, bytes, mime: 'application/pdf', note });

/** Снять пароль, чтобы файл можно было править */
export async function plain(file: PdfFile): Promise<Uint8Array> {
  return looksEncrypted(file.bytes) ? decrypt(file) : file.bytes;
}

export async function pageCount(file: PdfFile): Promise<number> {
  return withPdfium(file, (d) => d.pageCount);
}

/** Тот же файл, где комментарии и поля форм впечатаны в страницы */
export async function flattened(file: PdfFile): Promise<PdfFile> {
  const bytes = await plain(file);
  const doc = await loadPdf({ name: file.name, bytes });
  return { name: file.name, bytes: (await press(doc)) || flawed(doc) ? await savePdf(doc) : bytes };
}

/** То же, но сразу открытым документом. При вёрстке листовок комментарии и поля иначе бы пропали. */
export async function openFlat(file: PdfFile, only?: number[]): Promise<PDFDocument> {
  const doc = await loadPdf(file);
  await press(doc, only);
  return doc;
}

/* ------------------------------ Сборка ------------------------------ */

export async function merge(files: PdfFile[], o: { bookmarks: boolean; padOdd: boolean; name?: string }, ctx: OpCtx): Promise<OutFile[]> {
  if (files.length < 2) throw new UserError(t('Добавьте хотя бы два файла'));
  const parts: Part[] = [];
  const outline: OutlineNode[] = [];
  let offset = 0;
  let blank: Uint8Array | null = null;
  for (const [i, f] of files.entries()) {
    ctx.progress(i / files.length, t`Читаю «${f.name}»`);
    const bytes = await plain(f);
    const doc = await loadPdf({ name: f.name, bytes });
    const n = doc.getPageCount();
    const last = geometry(doc.getPage(n - 1));
    const own = mapOutline(readOutline(doc), (p) => p + offset);
    outline.push(...(o.bookmarks ? [{ title: baseName(f.name), page: offset, children: own }] : own));
    parts.push({ bytes: await settle(doc, bytes, i ? 0 : null), pages: Array.from({ length: n }, (_, k) => k) });
    offset += n;
    if (o.padOdd && n % 2 && i < files.length - 1) {
      blank = await blankPdf(last.vw, last.vh);
      parts.push({ bytes: blank, pages: [0] });
      offset++;
    }
  }
  ctx.progress(0.9, t('Собираю'));
  const { doc } = await gather(parts, files.length);
  writeOutline(doc, outline);
  return [pdfOut(o.name || t`${baseName(files[0].name)} + ещё ${files.length - 1}.pdf`, await savePdf(doc))];
}

export interface Part {
  bytes: Uint8Array;
  pages: number[];
}

/** Собрать страницы в один документ. qpdf капризнее pdf-lib: битый исходник отдаём ему пересохранённым. */
async function join(parts: Part[]): Promise<Uint8Array> {
  try {
    return await assemble(parts);
  } catch (e) {
    const fixed = new Map<Uint8Array, Uint8Array>();
    for (const bytes of new Set(parts.map((p) => p.bytes))) {
      const pages = [...new Set(parts.flatMap((p) => (p.bytes === bytes ? p.pages : [])))];
      const fine = await assemble([{ bytes, pages }]).then(() => true, () => false);
      if (!fine) fixed.set(bytes, await savePdf(await loadPdf({ name: 'part.pdf', bytes })));
    }
    if (!fixed.size) throw e;
    return assemble(parts.map((p) => ({ pages: p.pages, bytes: fixed.get(p.bytes) ?? p.bytes })));
  }
}

/** Собрать и привести в порядок то, что записано на весь документ: разметку, слои, вложения. sources — сколько файлов участвует. */
export async function gather(parts: Part[], sources: number): Promise<{ doc: PDFDocument; bytes: Uint8Array; changed: boolean }> {
  const bytes = await join(parts);
  const doc = await loadPdf({ name: 'part.pdf', bytes });
  const changed = [unload(doc), tidyTags(doc, sources)].some(Boolean);
  return { doc, bytes, changed };
}

async function blankPdf(w: number, h: number): Promise<Uint8Array> {
  const d = await newPdf();
  d.addPage([w, h]);
  return savePdf(d);
}

/* ----------------------------- Разрезание ----------------------------- */

export interface SplitOptions {
  mode: 'every' | 'ranges' | 'size' | 'bookmarks' | 'blank' | 'text' | 'parity';
  every?: number;
  ranges?: string;
  sizeMb?: number;
  text?: string;
}

export async function split(file: PdfFile, o: SplitOptions, ctx: OpCtx): Promise<OutFile[]> {
  let bytes = await plain(file);
  const src = { name: file.name, bytes };
  const n = await pageCount(src);
  const all = Array.from({ length: n }, (_, i) => i);
  let groups: { pages: number[]; title?: string }[] = [];
  let limit = Infinity;
  const loose = await untie(bytes);
  const { outline } = loose;
  bytes = loose.bytes;

  if (o.mode === 'every') {
    const step = Math.max(1, Math.floor(o.every ?? 1));
    for (let i = 0; i < n; i += step) groups.push({ pages: all.slice(i, i + step) });
  } else if (o.mode === 'ranges') {
    groups = parseGroups(o.ranges ?? '', n).map((pages) => ({ pages }));
  } else if (o.mode === 'parity') {
    groups = [
      { pages: all.filter((i) => i % 2 === 0), title: t('нечётные') },
      { pages: all.filter((i) => i % 2 === 1), title: t('чётные') },
    ].filter((g) => g.pages.length);
  } else if (o.mode === 'bookmarks') {
    const top = outline.filter((b) => b.page >= 0).sort((a, b) => a.page - b.page);
    if (!top.length) throw new UserError(t`В «${file.name}» нет закладок, по которым можно разрезать`);
    if (top[0].page > 0) groups.push({ pages: all.slice(0, top[0].page), title: t('начало') });
    top.forEach((b, i) => {
      const end = top[i + 1]?.page ?? n;
      if (end > b.page) groups.push({ pages: all.slice(b.page, end), title: b.title });
    });
  } else if (o.mode === 'blank') {
    const blank = new Set(await withPdfium(src, (d) => blankPages(d, 0.004)));
    let cur: number[] = [];
    for (const i of all) {
      if (!blank.has(i)) cur.push(i);
      else if (cur.length) {
        groups.push({ pages: cur });
        cur = [];
      }
    }
    if (cur.length) groups.push({ pages: cur });
    if (groups.length < 2) throw new UserError(t`В «${file.name}» нет пустых страниц-разделителей`);
  } else if (o.mode === 'text') {
    const q = (o.text ?? '').trim().toLowerCase();
    if (!q) throw new UserError(t('Введите текст, с которого начинается каждый новый документ'));
    const starts = await withPdfium(src, (d) => all.filter((i) => d.text(i).toLowerCase().includes(q)));
    if (!starts.length) throw new UserError(t`Текст «${o.text}» в файле не найден. Если это скан, сначала распознайте его.`);
    const cuts = [...new Set([0, ...starts])];
    cuts.forEach((s, i) => groups.push({ pages: all.slice(s, cuts[i + 1] ?? n) }));
  } else {
    limit = Math.max(0.05, o.sizeMb ?? 5) * 1024 * 1024;
    ctx.progress(0.1, t('Считаю размер страниц'));
    // После сборки у каждой страницы записано только то, чем она пользуется: общий список картинок сбил бы счёт
    bytes = await join([{ bytes, pages: all }]);
    const { start, add } = scales(await loadPdf({ name: file.name, bytes }));
    let cur: number[] = [];
    let size = start();
    for (const i of all) {
      let one = add(i);
      if (cur.length && size + one > limit) {
        groups.push({ pages: cur });
        cur = [];
        size = start();
        one = add(i);
      }
      cur.push(i);
      size += one;
    }
    if (cur.length) groups.push({ pages: cur });
  }

  const parts: Uint8Array[] = [];
  if (o.mode === 'every' && !loose.layers) {
    for (const [i, part] of (await splitEvery(bytes, groups[0].pages.length)).entries()) parts.push(await withOutline(part, groups[i].pages, outline));
  } else {
    for (let i = 0; i < groups.length; i++) {
      ctx.progress(0.3 + (0.7 * i) / groups.length, t`Файл ${i + 1} из ${groups.length}`);
      const { pages, title } = groups[i];
      const part = await withOutline(await join([{ bytes, pages }]), pages, outline);
      if (part.length > limit && pages.length > 1) {
        // Взвесили чуть неточно: делим кусок ещё раз
        const half = Math.ceil(pages.length / 2);
        groups.splice(i--, 1, { pages: pages.slice(0, half), title }, { pages: pages.slice(half), title });
      } else parts.push(part);
    }
  }

  const used = new Set<string>();
  const pad = String(groups.length).length;
  return groups.map((g, i) => {
    const range = g.pages.length === 1 ? t`стр ${g.pages[0] + 1}` : t`стр ${g.pages[0] + 1}-${g.pages.at(-1)! + 1}`;
    let name = `${baseName(file.name)} — ${String(i + 1).padStart(pad, '0')} ${safeName(g.title ?? range)}`;
    while (used.has(name)) name += '_';
    used.add(name);
    return pdfOut(name + '.pdf', parts[i]);
  });
}

/**
 * Отвязать страницы от документа, чтобы удобно было резать. Закладки, имена ссылок, вложения и дерево разметки
 * тянулись бы за каждым куском целиком. Закладки потом вернём, каждому куску свои.
 */
async function untie(bytes: Uint8Array): Promise<{ bytes: Uint8Array; outline: OutlineNode[]; layers: boolean }> {
  const doc = await loadPdf({ name: 'part.pdf', bytes });
  const outline = readOutline(doc);
  const lighter = [flawed(doc), outline.length > 0, dropTags(doc), inlineNames(doc), dropFiles(doc)].some(Boolean);
  doc.catalog.delete(PDFName.of('Outlines'));
  return { bytes: lighter ? await savePdf(doc) : bytes, outline, layers: doc.catalog.has(PDFName.of('OCProperties')) };
}

/** Вернуть куску документа те закладки, что ведут на его страницы */
async function withOutline(part: Uint8Array, pages: number[], outline: OutlineNode[]): Promise<Uint8Array> {
  const at = new Map(pages.map((p, i) => [p, i]));
  const mine = mapOutline(outline, (p) => at.get(p) ?? -1);
  if (!hasBookmark(mine, (p) => p >= 0)) return part;
  const doc = await loadPdf({ name: 'part.pdf', bytes: part });
  writeOutline(doc, mine);
  return savePdf(doc);
}

const hasBookmark = (nodes: OutlineNode[], test: (page: number) => boolean): boolean => nodes.some((n) => test(n.page) || hasBookmark(n.children, test));

/** Взять из файла часть страниц. Закладки и разметка, которым больше некуда вести, уходят вместе с прежними страницами. */
async function take(bytes: Uint8Array, pages: number[], files = true): Promise<Uint8Array> {
  const part = await gather([{ bytes: await sound({ name: 'part.pdf', bytes }), pages }], 1);
  const outline = readOutline(part.doc);
  const dead = hasBookmark(outline, (p) => p < 0);
  if (dead) writeOutline(part.doc, outline);
  const dropped = !files && dropFiles(part.doc);
  return dead || dropped || part.changed ? savePdf(part.doc) : part.bytes;
}

export const safeName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || t('без названия');

export async function extractPages(file: PdfFile, o: { pages: string; separate?: boolean }): Promise<OutFile[]> {
  const bytes = await plain(file);
  const list = parsePages(o.pages, await pageCount({ name: file.name, bytes }));
  if (o.separate) {
    const loose = await untie(bytes);
    const parts = loose.layers ? [] : await splitEvery(loose.bytes, 1, list);
    if (loose.layers) for (const p of list) parts.push(await join([{ bytes: loose.bytes, pages: [p] }]));
    return Promise.all(parts.map(async (b, i) => pdfOut(t`${baseName(file.name)} — стр ${list[i] + 1}.pdf`, await withOutline(b, [list[i]], loose.outline))));
  }
  // Вложения относятся к документу целиком. Вместе с парой страниц они ушли бы получателю незаметно
  return [pdfOut(t`${baseName(file.name)} — выбранные страницы.pdf`, await take(bytes, list, false))];
}

export async function deletePages(file: PdfFile, o: { pages: string }): Promise<OutFile[]> {
  if (!o.pages.trim()) throw new UserError(t('Укажите, какие страницы удалить'));
  const bytes = await plain(file);
  const n = await pageCount({ name: file.name, bytes });
  const drop = pageSet(o.pages, n);
  if (drop.size >= n) throw new UserError(t('Так удалятся все страницы. Оставьте хотя бы одну.'));
  const keep = Array.from({ length: n }, (_, i) => i).filter((i) => !drop.has(i));
  return [pdfOut(file.name, await take(bytes, keep), t`удалено: ${drop.size}`)];
}

export async function reorder(file: PdfFile, o: { mode: 'reverse' | 'custom' | 'odd-even' | 'repeat'; order?: string; times?: number }): Promise<OutFile[]> {
  const bytes = await plain(file);
  const n = await pageCount({ name: file.name, bytes });
  const all = Array.from({ length: n }, (_, i) => i);
  let pages: number[];
  if (o.mode === 'reverse') pages = all.reverse();
  else if (o.mode === 'odd-even') pages = [...all.filter((i) => i % 2 === 0), ...all.filter((i) => i % 2 === 1)];
  else if (o.mode === 'repeat') pages = all.flatMap((i) => Array<number>(Math.max(1, Math.floor(o.times ?? 2))).fill(i));
  else pages = parsePages(o.order, n);
  return [pdfOut(file.name, await take(bytes, pages))];
}

export async function insertBlank(file: PdfFile, o: { where: 'every' | 'after' | 'start' | 'end'; every?: number; pages?: string; count?: number }): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  const n = doc.getPageCount();
  const times = Math.max(1, Math.floor(o.count ?? 1));
  const after = new Set<number>();
  if (o.where === 'every') {
    const step = Math.max(1, Math.floor(o.every ?? 1));
    for (let i = step - 1; i < n; i += step) after.add(i);
  } else if (o.where === 'after') for (const p of parsePages(o.pages, n)) after.add(p);
  else if (o.where === 'end') after.add(n - 1);
  if (o.where === 'start') {
    const g = geometry(doc.getPage(0));
    for (let k = 0; k < times; k++) doc.insertPage(0, [g.vw, g.vh]);
  }
  for (const i of [...after].sort((a, b) => b - a)) {
    const g = geometry(doc.getPage(i));
    for (let k = 0; k < times; k++) doc.insertPage(i + 1, [g.vw, g.vh]);
  }
  return [pdfOut(file.name, await savePdf(doc))];
}

export async function rotatePages(file: PdfFile, o: { angle: number; pages?: string; only?: 'all' | 'landscape' | 'portrait' }): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  const set = pageSet(o.pages, doc.getPageCount());
  doc.getPages().forEach((p, i) => {
    if (!set.has(i)) return;
    const g = geometry(p);
    if (o.only === 'landscape' && g.vw <= g.vh) return;
    if (o.only === 'portrait' && g.vw >= g.vh) return;
    p.setRotation(degrees((((p.getRotation().angle + o.angle) % 360) + 360) % 360));
  });
  return [pdfOut(file.name, await savePdf(doc))];
}

/* --------------------------- Пустые и повторы --------------------------- */

const isBlank = (d: PdfiumDoc, i: number, limit: number) => !d.text(i).trim() && inkRatio(d.render(i, 0.5)) < limit;

export const blankPages = (d: PdfiumDoc, limit: number): number[] =>
  Array.from({ length: d.pageCount }, (_, i) => i).filter((i) => isBlank(d, i, limit));

/** Все ли листы пусты: повреждённый файл мог открыться, а показать нечего */
export const isEmpty = (file: PdfFile): Promise<boolean> =>
  withPdfium(file, (d) => { for (let i = 0; i < d.pageCount; i++) if (!isBlank(d, i, 1e-6)) return false; return true; });

export async function removeBlank(file: PdfFile, o: { sensitivity: number }): Promise<OutFile[]> {
  const bytes = await plain(file);
  const src = { name: file.name, bytes };
  const [n, blank] = await withPdfium(src, (d) => [d.pageCount, blankPages(d, 0.0002 * Math.pow(2, o.sensitivity))] as const);
  if (!blank.length) return [pdfOut(file.name, bytes, t('пустых страниц нет'))];
  if (blank.length === n) throw new UserError(t`В «${file.name}» все страницы пустые`);
  const drop = new Set(blank);
  const keep = Array.from({ length: n }, (_, i) => i).filter((i) => !drop.has(i));
  return [pdfOut(file.name, await take(bytes, keep), t`убрано пустых: ${blank.length} (стр. ${blank.map((i) => i + 1).join(', ')})`)];
}

export async function removeDuplicates(file: PdfFile, o: { tolerance: number }, ctx: OpCtx): Promise<OutFile[]> {
  const bytes = await plain(file);
  const src = { name: file.name, bytes };
  const { keep, dropped } = await withPdfium(src, (d) => {
    const seen: { print: Uint8Array; text: string; ratio: number }[] = [];
    const keep: number[] = [];
    const dropped: number[] = [];
    for (let i = 0; i < d.pageCount; i++) {
      ctx.progress(i / d.pageCount, t`Сравниваю страницу ${i + 1}`);
      const print = fingerprint(d.render(i, 0.5), 32);
      const text = d.text(i).replace(/\s+/g, ' ').trim();
      const { width, height } = d.page(i);
      const ratio = width / height;
      const dup = seen.some((s) => Math.abs(s.ratio - ratio) < 0.02 && distance(s.print, print) < o.tolerance && (s.text === text || !text || !s.text));
      if (dup) dropped.push(i);
      else {
        keep.push(i);
        seen.push({ print, text, ratio });
      }
    }
    return { keep, dropped };
  });
  if (!dropped.length) return [pdfOut(file.name, bytes, t('повторов нет'))];
  return [pdfOut(file.name, await take(bytes, keep), t`убрано повторов: ${dropped.length} (стр. ${dropped.map((i) => i + 1).join(', ')})`)];
}

/* ------------------------------ Вёрстка ------------------------------ */

export interface NupOptions {
  perSheet: number;
  paper: string;
  orientation: 'auto' | 'portrait' | 'landscape';
  margin: number;
  gap: number;
  border: boolean;
  order: 'rows' | 'columns';
}

const GRIDS: Record<number, [number, number]> = { 2: [2, 1], 3: [3, 1], 4: [2, 2], 6: [3, 2], 8: [4, 2], 9: [3, 3], 12: [4, 3], 16: [4, 4] };

export async function nup(file: PdfFile, o: NupOptions): Promise<OutFile[]> {
  const src = await openFlat(file);
  const doc = await newPdf();
  const pages = src.getPages();
  const forms = await pagesToForms(doc, pages);
  const first = forms[0];
  const [a, b] = GRIDS[o.perSheet] ?? GRIDS[4];
  const portraitPage = first.height >= first.width;
  // Для книжных страниц 2, 6 и 8 на листе удобнее альбомный лист, для 4, 9 и 16 — книжный
  const auto = a !== b ? portraitPage : !portraitPage;
  const landscape = o.orientation === 'auto' ? auto : o.orientation === 'landscape';
  const cols = landscape ? Math.max(a, b) : Math.min(a, b);
  const rows = landscape ? Math.min(a, b) : Math.max(a, b);
  const [W, H] = paperSize(o.paper, landscape);
  const m = mm(o.margin);
  const gap = mm(o.gap);
  const cw = (W - 2 * m - gap * (cols - 1)) / cols;
  const ch = (H - 2 * m - gap * (rows - 1)) / rows;
  for (let i = 0; i < forms.length; i += cols * rows) {
    const page = doc.addPage([W, H]);
    const frame = new Painter(doc, W, H);
    for (let k = 0; k < cols * rows && i + k < forms.length; k++) {
      const col = o.order === 'columns' ? Math.floor(k / rows) : k % cols;
      const row = o.order === 'columns' ? k % rows : Math.floor(k / cols);
      const f = forms[i + k];
      const s = Math.min(cw / f.width, ch / f.height);
      const w = f.width * s;
      const h = f.height * s;
      const x = m + col * (cw + gap) + (cw - w) / 2;
      const y = m + row * (ch + gap) + (ch - h) / 2;
      placeForm(page, f, { x, y, w, h });
      if (o.border) frame.rect(x, y, w, h, { stroke: '#8a8f8c', lineWidth: 0.5 });
    }
    if (!frame.empty) placeForm(page, frame.toForm(), { x: 0, y: 0, w: W, h: H });
  }
  return [pdfOut(t`${baseName(file.name)} — ${o.perSheet} на листе.pdf`, await savePdf(doc))];
}

export async function booklet(file: PdfFile, o: { paper: string; margin: number; gutter: number; rtl: boolean }): Promise<OutFile[]> {
  const src = await openFlat(file);
  const doc = await newPdf();
  const forms = await pagesToForms(doc, src.getPages());
  const total = Math.ceil(forms.length / 4) * 4;
  const [W, H] = paperSize(o.paper, true);
  const m = mm(o.margin);
  const g = mm(o.gutter);
  const cw = W / 2 - m - g / 2;
  const ch = H - 2 * m;
  const side = (l: number, r: number) => {
    const page = doc.addPage([W, H]);
    const pair = o.rtl ? [r, l] : [l, r];
    pair.forEach((idx, k) => {
      const f = forms[idx];
      if (!f) return;
      const s = Math.min(cw / f.width, ch / f.height);
      const w = f.width * s;
      const h = f.height * s;
      // Прижимаем к сгибу: внешнее поле больше, и при обрезке ничего не срежется
      const x = k === 0 ? W / 2 - g / 2 - w : W / 2 + g / 2;
      placeForm(page, f, { x, y: (H - h) / 2, w, h });
    });
  };
  for (let i = 0; i < total / 2; i += 2) {
    side(total - 1 - i, i);
    side(i + 1, total - 2 - i);
  }
  return [pdfOut(t`${baseName(file.name)} — брошюра.pdf`, await savePdf(doc), t`листов: ${total / 4}, печатать с двух сторон, переплёт по короткому краю`)];
}

export async function poster(file: PdfFile, o: { cols: number; rows: number; paper: string; overlap: number; marks: boolean }): Promise<OutFile[]> {
  const src = await openFlat(file);
  const doc = await newPdf();
  const forms = await pagesToForms(doc, src.getPages());
  const cols = Math.max(1, Math.floor(o.cols));
  const rows = Math.max(1, Math.floor(o.rows));
  const ov = mm(o.overlap);
  for (const f of forms) {
    const fits = (landscape: boolean) => {
      const [w, h] = paperSize(o.paper, landscape);
      return Math.min((cols * w - (cols - 1) * ov) / f.width, (rows * h - (rows - 1) * ov) / f.height);
    };
    const landscape = fits(true) > fits(false);
    const [W, H] = paperSize(o.paper, landscape);
    const s = fits(landscape);
    const totalW = cols * W - (cols - 1) * ov;
    const totalH = rows * H - (rows - 1) * ov;
    const ox = (totalW - f.width * s) / 2;
    const oy = (totalH - f.height * s) / 2;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const page = doc.addPage([W, H]);
        placeForm(page, f, { x: ox - c * (W - ov), y: oy - r * (H - ov), w: f.width * s, h: f.height * s });
        if (o.marks && ov > 0) {
          const p = new Painter(doc, W, H);
          const style = { stroke: '#d6402b', lineWidth: 0.4, dash: [4, 4] };
          if (c < cols - 1) p.line(W - ov, 0, W - ov, H, style);
          if (r < rows - 1) p.line(0, H - ov, W, H - ov, style);
          if (!p.empty) placeForm(page, p.toForm(), { x: 0, y: 0, w: W, h: H });
        }
      }
    }
  }
  return [pdfOut(t`${baseName(file.name)} — плакат ${cols}×${rows}.pdf`, await savePdf(doc))];
}

export async function splitSpreads(file: PdfFile, o: { direction: 'vertical' | 'horizontal'; rtl: boolean; skipPortrait: boolean; overlap: number }): Promise<OutFile[]> {
  const bytes = await plain(file);
  const probe = await loadPdf({ name: file.name, bytes });
  const plan: { page: number; half: 0 | 1 | null }[] = [];
  probe.getPages().forEach((p, i) => {
    const g = geometry(p);
    if (o.skipPortrait && (o.direction === 'vertical' ? g.vw <= g.vh : g.vh <= g.vw)) plan.push({ page: i, half: null });
    else plan.push({ page: i, half: o.rtl ? 1 : 0 }, { page: i, half: o.rtl ? 0 : 1 });
  });
  const whole = flawed(probe) ? await savePdf(probe) : bytes;
  const doc = await loadPdf({ name: file.name, bytes: await assemble([{ bytes: whole, pages: plan.map((x) => x.page) }]) });
  const ov = mm(o.overlap) / 2;
  doc.getPages().forEach((p, i) => {
    const { half } = plan[i];
    if (half === null) return;
    const g = geometry(p);
    const box =
      o.direction === 'vertical'
        ? visualRect(g, half ? g.vw / 2 - ov : 0, 0, g.vw / 2 + ov, g.vh)
        : visualRect(g, 0, half ? g.vh / 2 - ov : 0, g.vw, g.vh / 2 + ov);
    setBox(p, box);
  });
  return [pdfOut(file.name, await savePdf(doc))];
}

function setBox(p: PDFPage, [x0, y0, x1, y1]: [number, number, number, number]) {
  p.setCropBox(x0, y0, x1 - x0, y1 - y0);
  p.setMediaBox(x0, y0, x1 - x0, y1 - y0);
  for (const k of ['TrimBox', 'BleedBox', 'ArtBox']) p.node.delete(PDFName.of(k));
}

export interface CropOptions {
  mode: 'auto' | 'manual' | 'area';
  pad?: number;
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
  same?: boolean;
  erase?: boolean;
  pages?: string;
  /** Доля страницы 0..1 — рамка, нарисованная мышью */
  area?: { x: number; y: number; w: number; h: number };
}

export async function crop(file: PdfFile, o: CropOptions): Promise<OutFile[]> {
  const src = { name: file.name, bytes: await plain(file) };
  const d = await openPdfium(src);
  const set = pageSet(o.pages, d.pageCount);
  const rects = new Map<number, { x: number; y: number; w: number; h: number }>();
  try {
    for (const i of set) {
      const { width, height } = d.page(i);
      if (o.mode === 'auto') {
        const s = Math.min(2, 1600 / Math.max(width, height));
        const b = contentBounds(d.render(i, s));
        if (!b) continue;
        const pad = mm(o.pad ?? 5);
        const x = Math.max(0, b.x / s - pad);
        const y = Math.max(0, b.y / s - pad);
        rects.set(i, { x, y, w: Math.min(width, (b.x + b.w) / s + pad) - x, h: Math.min(height, (b.y + b.h) / s + pad) - y });
      } else if (o.mode === 'area' && o.area) {
        rects.set(i, { x: o.area.x * width, y: o.area.y * height, w: o.area.w * width, h: o.area.h * height });
      } else {
        const l = mm(o.left ?? 0);
        const t = mm(o.top ?? 0);
        rects.set(i, { x: l, y: t, w: width - l - mm(o.right ?? 0), h: height - t - mm(o.bottom ?? 0) });
      }
    }
    if (o.mode === 'auto' && o.same && rects.size) {
      // Одна рамка на все страницы: книга не будет «прыгать» при листании
      const list = [...rects.values()];
      const x = Math.min(...list.map((r) => r.x));
      const y = Math.min(...list.map((r) => r.y));
      const r = Math.max(...list.map((q) => q.x + q.w));
      const b = Math.max(...list.map((q) => q.y + q.h));
      for (const i of rects.keys()) {
        const { width, height } = d.page(i);
        rects.set(i, { x, y, w: Math.min(width, r) - x, h: Math.min(height, b) - y });
      }
    }
    for (const r of rects.values()) if (r.w < 10 || r.h < 10) throw new UserError(t('Поля больше самой страницы: после обрезки ничего не останется'));
  } finally {
    d.close();
  }
  const doc = await loadPdf(src);
  if (o.erase) {
    const forget = watch(doc, rects.keys());
    await rework(doc, rects.keys(), (page, at, i) => {
      const { width: W, height: H } = page.page(at);
      const r = rects.get(i)!;
      page.redact(at, [
        { x: 0, y: 0, w: W, h: r.y },
        { x: 0, y: r.y + r.h, w: W, h: H - r.y - r.h },
        { x: 0, y: 0, w: r.x, h: H },
        { x: r.x + r.w, y: 0, w: W - r.x - r.w, h: H },
      ].filter((b) => b.w > 0.5 && b.h > 0.5));
      return true;
    }, { paint: true });
    forget();
    dropCopies(doc);
  }
  for (const [i, r] of rects) {
    const p = doc.getPage(i);
    setBox(p, visualRect(geometry(p), r.x, r.y, r.w, r.h));
  }
  const out = await savePdf(doc);
  return [pdfOut(file.name, o.erase ? await compact(out) : out)];
}

/**
 * Пересобрать страницу под новый размер. v — преобразование видимых координат (y вверх).
 * Ссылки, поля форм и комментарии переезжают вместе с содержимым.
 */
export function transformPage(page: PDFPage, v: Mat, vw: number, vh: number): void {
  const g = geometry(page);
  ownPage(page);
  const next = { ...g, x0: 0, y0: 0, vw, vh, w: g.rot % 2 ? vh : vw, h: g.rot % 2 ? vw : vh };
  const m = chain(userToVisual(g), v, visualToUser(next));
  const { context } = page.doc;
  const clip = `${num(g.x0)} ${num(g.y0)} ${num(g.w)} ${num(g.h)} re W n`;
  const contents = page.node.normalizedEntries().Contents as PDFArray;
  contents.insert(0, context.register(context.stream(`q ${m.map(num).join(' ')} cm ${clip}\n`)));
  contents.push(context.register(context.stream('\nQ\n')));
  // Следующие правки должны ложиться уже в новой системе координат
  (page as unknown as { contentStream?: unknown }).contentStream = undefined;
  setBox(page, [0, 0, next.w, next.h]);

  const annots = page.node.Annots();
  for (let i = 0; annots && i < annots.size(); i++) {
    const a = annots.lookup(i);
    if (!(a instanceof PDFDict)) continue;
    const rect = a.lookup(PDFName.of('Rect'));
    if (rect instanceof PDFArray && rect.size() === 4) {
      const [x0, y0, x1, y1] = nums(rect);
      const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      a.set(PDFName.of('Rect'), context.obj([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]));
    }
    for (const key of ['QuadPoints', 'Vertices', 'L', 'CL']) {
      const list = a.lookup(PDFName.of(key));
      if (list instanceof PDFArray) a.set(PDFName.of(key), context.obj(mapPoints(nums(list), m)));
    }
    const ink = a.lookup(PDFName.of('InkList'));
    if (ink instanceof PDFArray) {
      const lists = Array.from({ length: ink.size() }, (_, k) => ink.lookup(k)).filter((x): x is PDFArray => x instanceof PDFArray);
      a.set(PDFName.of('InkList'), context.obj(lists.map((x) => mapPoints(nums(x), m)) as never));
    }
  }
}

const nums = (a: PDFArray): number[] =>
  Array.from({ length: a.size() }, (_, i) => {
    const v = a.lookup(i);
    return v instanceof PDFNumber ? v.asNumber() : 0;
  });

function mapPoints(p: number[], m: Mat): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < p.length; i += 2) out.push(m[0] * p[i] + m[2] * p[i + 1] + m[4], m[1] * p[i] + m[3] * p[i + 1] + m[5]);
  return out;
}

export interface ResizeOptions {
  paper: string;
  width?: number;
  height?: number;
  orientation: 'auto' | 'portrait' | 'landscape';
  fit: 'fit' | 'fill' | 'none';
  pages?: string;
}

export async function resize(file: PdfFile, o: ResizeOptions): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  const set = pageSet(o.pages, doc.getPageCount());
  doc.getPages().forEach((p, i) => {
    if (!set.has(i)) return;
    const g = geometry(p);
    let [W, H] = o.paper === 'custom' ? [mm(o.width || 210), mm(o.height || 297)] : paperSize(o.paper);
    const landscape = o.orientation === 'auto' ? g.vw > g.vh : o.orientation === 'landscape';
    if (o.paper !== 'custom' && landscape !== W > H) [W, H] = [H, W];
    const s = o.fit === 'none' ? 1 : o.fit === 'fill' ? Math.max(W / g.vw, H / g.vh) : Math.min(W / g.vw, H / g.vh);
    transformPage(p, chain(scale(s), translate((W - g.vw * s) / 2, (H - g.vh * s) / 2)), W, H);
  });
  return [pdfOut(file.name, await savePdf(doc))];
}

export async function addMargins(file: PdfFile, o: { top: number; right: number; bottom: number; left: number; mirror: boolean; keepSize: boolean; pages?: string }): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  const set = pageSet(o.pages, doc.getPageCount());
  doc.getPages().forEach((p, i) => {
    if (!set.has(i)) return;
    const g = geometry(p);
    // Зеркальные поля: у чётных страниц место под переплёт справа
    const swap = o.mirror && i % 2 === 1;
    const l = mm(swap ? o.right : o.left);
    const r = mm(swap ? o.left : o.right);
    const top = mm(o.top);
    const b = mm(o.bottom);
    if (o.keepSize) {
      const s = Math.min((g.vw - l - r) / g.vw, (g.vh - top - b) / g.vh);
      if (s <= 0.05) throw new UserError(t('Поля слишком большие: на странице не остаётся места'));
      const x = l + (g.vw - l - r - g.vw * s) / 2;
      const y = b + (g.vh - top - b - g.vh * s) / 2;
      transformPage(p, chain(scale(s), translate(x, y)), g.vw, g.vh);
    } else transformPage(p, translate(l, b), g.vw + l + r, g.vh + top + b);
  });
  return [pdfOut(file.name, await savePdf(doc))];
}

export async function deskew(file: PdfFile, o: { pages?: string }, ctx: OpCtx): Promise<OutFile[]> {
  const bytes = await plain(file);
  const angles = await withPdfium({ name: file.name, bytes }, (d) => {
    const map = new Map<number, number>();
    for (const i of pageSet(o.pages, d.pageCount)) {
      ctx.progress((i / d.pageCount) * 0.8, t`Измеряю наклон, стр. ${i + 1}`);
      const { width, height } = d.page(i);
      map.set(i, skewAngle(d.render(i, 1400 / Math.max(width, height), { annots: false })));
    }
    return map;
  });
  const doc = await loadPdf({ name: file.name, bytes });
  let fixed = 0;
  for (const [i, a] of angles) {
    if (!a) continue;
    fixed++;
    const p = doc.getPage(i);
    const g = geometry(p);
    transformPage(p, chain(translate(-g.vw / 2, -g.vh / 2), rotate(a), translate(g.vw / 2, g.vh / 2)), g.vw, g.vh);
  }
  return [pdfOut(file.name, fixed ? await savePdf(doc) : bytes, fixed ? t`выровнено страниц: ${fixed}` : t('перекоса нет'))];
}

export async function longPage(file: PdfFile, o: { gap: number; direction: 'vertical' | 'horizontal'; background: string }): Promise<OutFile[]> {
  const src = await openFlat(file);
  const doc = await newPdf();
  const forms = await pagesToForms(doc, src.getPages());
  const gap = mm(o.gap);
  const vertical = o.direction === 'vertical';
  // Формат PDF не допускает страниц длиннее 5 метров: длинный документ делим на несколько лент
  const LIMIT = 14400;
  const cross = Math.max(...forms.map((f) => (vertical ? f.width : f.height)));
  let strip: typeof forms = [];
  let used = 0;
  let strips = 0;
  const flush = () => {
    if (!strip.length) return;
    const page = doc.addPage(vertical ? [cross, used - gap] : [used - gap, cross]);
    if (o.background && o.background !== '#ffffff') {
      const { width, height } = page.getSize();
      placeForm(page, new Painter(doc, width, height).rect(0, 0, width, height, { fill: o.background }).toForm(), { x: 0, y: 0, w: width, h: height });
    }
    let at = 0;
    for (const f of strip) {
      if (vertical) placeForm(page, f, { x: (cross - f.width) / 2, y: at, w: f.width, h: f.height });
      else placeForm(page, f, { x: at, y: (cross - f.height) / 2, w: f.width, h: f.height });
      at += (vertical ? f.height : f.width) + gap;
    }
    strip = [];
    used = 0;
    strips++;
  };
  for (const f of forms) {
    const len = (vertical ? f.height : f.width) + gap;
    if (used + len - gap > LIMIT) flush();
    strip.push(f);
    used += len;
  }
  flush();
  return [pdfOut(t`${baseName(file.name)} — лента.pdf`, await savePdf(doc), strips > 1 ? t`лент: ${strips}` : undefined)];
}

/** Прочитать закладки для редактора закладок */
export async function getOutline(file: PdfFile): Promise<OutlineNode[]> {
  return readOutline(await loadPdf(file));
}

export async function setOutline(file: PdfFile, nodes: OutlineNode[]): Promise<Uint8Array> {
  const doc = await loadPdf(file);
  writeOutline(doc, nodes);
  return savePdf(doc);
}
