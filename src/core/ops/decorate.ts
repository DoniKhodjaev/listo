import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFString, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import { lang, locale, quoted, t, texts, type Lang } from '@/i18n';
import { env, UserError, type OpCtx, type OutFile, type PdfFile } from '../env';
import { embedImage, FontBook, geometry, loadPdf, pagesToForms, placeForm, ruler, savePdf, textWidth, unknown, visualRect, wipe, type Blend, type Face, type PageForm } from '../doc';
import { Painter } from '../painter';
import { baseName, mm, pageSet, pagesWord } from '../pages';
import { withPdfium, type Box, type Glyph, type Patch, type PdfiumDoc } from '../pdfium';
import { inlineNames, outlineToText, readLinks, readOutline, textToOutline, writeOutline, type OutlineNode } from '../outline';
import { attachments, dropAllFiles, sortFiles } from '../carry';
import { bare, dropCopies, dropHints, PARKED, putBack, scrubStrings, setAside, tidyForm } from '../scrub';
import { sweep } from '../graph';
import { burnLayers, readLayers, switchLayers, type Layer } from '../layers';
import { pruneTags } from '../tags';
import { scanLook, threshold, toGray, fromGray } from '../pixels';
import { matchFamily } from '../fonts';
import { lettersOf, pageLines, pageWords, type Word } from '../layout';
import { writeXlsx } from '../table';
import { compact } from '../qpdf';
import { embedBits } from '../ccitt';
import { rework } from '../rework';
import { retype, spread } from '../scan/retype';
import { scanned, type Scan } from '../scanned';
import { sight, watch } from '../shown';
import { flattened, openFlat, pdfOut, plain } from './organize';

export type Anchor = 'tl' | 'tc' | 'tr' | 'ml' | 'mc' | 'mr' | 'bl' | 'bc' | 'br';

export function anchorBox(a: Anchor, W: number, H: number, w: number, h: number, mx: number, my = mx): { x: number; y: number } {
  const x = a[1] === 'l' ? mx : a[1] === 'r' ? W - w - mx : (W - w) / 2;
  const y = a[0] === 't' ? my : a[0] === 'b' ? H - h - my : (H - h) / 2;
  return { x, y };
}

/** Какие страницы документа видит операция: в живом превью мы считаем только одну, но номера должны быть настоящими */
export interface PageContext {
  offset?: number;
  total?: number;
}

export interface TemplateVars extends PageContext {
  file: string;
  title?: string;
}

/** {стр} {всего} {файл} {дата} {время} {название}. Английские {n} {N} {file} {date} тоже работают. */
export function fillTemplate(t: string, page: number, v: TemplateVars & { total: number; now?: Date }): string {
  const now = v.now ?? new Date();
  const date = now.toLocaleDateString(locale());
  const time = now.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  const map: Record<string, string> = {
    стр: String(page), n: String(page), page: String(page),
    всего: String(v.total), N: String(v.total), total: String(v.total),
    файл: v.file, file: v.file,
    дата: date, date,
    время: time, time,
    название: v.title || v.file, title: v.title || v.file,
    рим: roman(page), roman: roman(page),
  };
  return t.replace(/\{([^{}:]+)(?::(\d+))?\}/g, (all, key: string, width?: string) => {
    const val = map[key.trim()] ?? map[key.trim().toLowerCase()];
    return val === undefined ? all : width ? val.padStart(+width, '0') : val;
  });
}

function roman(n: number): string {
  const t: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = '';
  for (const [v, r] of t) while (n >= v) [s, n] = [s + r, n - v];
  return s;
}

/* --------------------------- Водяной знак --------------------------- */

export interface WatermarkOptions {
  kind: 'text' | 'image';
  text?: string;
  image?: Uint8Array;
  font?: string;
  bold?: boolean;
  color?: string;
  /** Размер в долях ширины страницы, 0..1 */
  size: number;
  angle: number;
  opacity: number;
  blend: Blend;
  under: boolean;
  layout: 'one' | 'tile';
  anchor: Anchor;
  gap?: number;
  pages?: string;
}

/** Картинка или страница PDF одним куском. Печать, сделанная вектором, так вектором и останется. */
export async function pictureForm(doc: PDFDocument, bytes: Uint8Array): Promise<PageForm> {
  if (String.fromCharCode(...bytes.subarray(0, 1024)).includes('%PDF-')) {
    const src = await loadPdf({ name: t('вставка.pdf'), bytes });
    return (await pagesToForms(doc, [src.getPage(0)]))[0];
  }
  const img = await embedImage(doc, bytes);
  return new Painter(doc, img.width, img.height).image(img, 0, 0, img.width, img.height).toForm();
}

export async function watermark(file: PdfFile, o: WatermarkOptions): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  const set = pageSet(o.pages, doc.getPageCount());
  let form: PageForm;
  if (o.kind === 'image') {
    if (!o.image?.length) throw new UserError(t('Выберите картинку для водяного знака'));
    form = await pictureForm(doc, o.image);
  } else {
    const lines = (o.text ?? '').split('\n').filter((l) => l.trim());
    if (!lines.length) throw new UserError(t('Введите текст водяного знака'));
    const book = new FontBook(doc);
    const face = await book.cover(await book.face(o.font, { bold: o.bold }), lines.join(''));
    const S = 100;
    const w = Math.max(...lines.map((l) => textWidth(face, l, S)));
    const h = lines.length * S * 1.15;
    const p = new Painter(doc, w, h);
    lines.forEach((l, i) => p.text(face, l, (w - textWidth(face, l, S)) / 2, S * 0.86 + i * S * 1.15, S, { color: o.color ?? '#d6402b' }));
    form = p.toForm(S * 0.3);
  }
  doc.getPages().forEach((page, i) => {
    if (!set.has(i)) return;
    const g = geometry(page);
    const w = g.vw * o.size;
    const h = (w * form.height) / form.width;
    const base = { w, h, angle: o.angle, opacity: o.opacity, blend: o.blend, under: o.under };
    if (o.layout === 'one') {
      // Повёрнутый знак занимает больше места: отступаем по его реальным габаритам
      const r = (Math.abs(o.angle) * Math.PI) / 180;
      const bw = Math.abs(w * Math.cos(r)) + Math.abs(h * Math.sin(r));
      const bh = Math.abs(w * Math.sin(r)) + Math.abs(h * Math.cos(r));
      const at = anchorBox(o.anchor, g.vw, g.vh, bw, bh, mm(8));
      placeForm(page, form, { ...base, x: at.x + (bw - w) / 2, y: at.y + (bh - h) / 2 });
      return;
    }
    // Плитка: собираем её в один лист, чтобы не раздувать файл сотней вставок
    const gap = g.vw * (o.gap ?? 0.12);
    const p = new Painter(doc, g.vw, g.vh);
    const stepX = w + gap;
    const stepY = h + gap;
    const reach = Math.hypot(g.vw, g.vh);
    p.rotated(o.angle, g.vw / 2, g.vh / 2, () => {
      let row = 0;
      for (let y = g.vh / 2 - Math.ceil(reach / 2 / stepY) * stepY; y < g.vh / 2 + reach / 2; y += stepY, row++) {
        for (let x = g.vw / 2 - Math.ceil(reach / 2 / stepX) * stepX - (row % 2 ? stepX / 2 : 0); x < g.vw / 2 + reach / 2; x += stepX) p.form(form, x, y, w, h);
      }
    });
    placeForm(page, p.toForm(), { x: 0, y: 0, w: g.vw, h: g.vh, opacity: o.opacity, blend: o.blend, under: o.under });
  });
  return [pdfOut(file.name, await savePdf(doc))];
}

/* ------------------------ Номера и колонтитулы ------------------------ */

export interface NumberOptions extends PageContext {
  template: string;
  anchor: Anchor;
  /** Чередовать сторону на чётных страницах */
  mirror: boolean;
  margin: number;
  start: number;
  font?: string;
  bold?: boolean;
  size: number;
  color: string;
  plate: boolean;
  pages?: string;
  /** Общее число для {всего}, если нумерация сквозная */
  totalOverride?: number;
}

export async function pageNumbers(file: PdfFile, o: NumberOptions): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  const count = o.total ?? doc.getPageCount();
  const set = pageSet(o.pages, count);
  const order = [...set].sort((a, b) => a - b);
  const total = o.totalOverride ?? order.length + o.start - 1;
  const book = new FontBook(doc);
  const face = await book.face(o.font, { bold: o.bold });
  for (const [k, page] of doc.getPages().entries()) {
    const i = k + (o.offset ?? 0);
    if (!set.has(i)) continue;
    const n = order.indexOf(i) + o.start;
    const text = fillTemplate(o.template, n, { file: baseName(file.name), title: doc.getTitle(), total });
    if (!text.trim()) continue;
    await book.cover(face, text);
    const g = geometry(page);
    const w = textWidth(face, text, o.size);
    const pad = o.plate ? o.size * 0.45 : 0;
    const W = w + pad * 2;
    const H = o.size * 1.25 + pad;
    let a = o.anchor;
    if (o.mirror && n % 2 === 0 && a[1] !== 'c') a = (a[0] + (a[1] === 'l' ? 'r' : 'l')) as Anchor;
    const p = new Painter(doc, W, H);
    if (o.plate) p.rect(0, 0, W, H, { fill: '#ffffff', radius: 3, opacity: 0.9 });
    p.text(face, text, pad, pad / 2 + o.size * 0.95, o.size, { color: o.color });
    placeForm(page, p.toForm(2), { ...anchorBox(a, g.vw, g.vh, W, H, mm(o.margin)), w: W, h: H });
  }
  return [pdfOut(file.name, await savePdf(doc))];
}

/** Сквозная нумерация по пачке файлов (нумерация Бейтса) */
export async function bates(files: PdfFile[], o: NumberOptions, ctx: OpCtx): Promise<OutFile[]> {
  const counts: number[] = [];
  for (const f of files) counts.push((await loadPdf(f)).getPageCount());
  const total = counts.reduce((a, b) => a + b, 0) + o.start - 1;
  const out: OutFile[] = [];
  let start = o.start;
  for (const [i, f] of files.entries()) {
    ctx.progress(i / files.length, quoted(f.name));
    const [r] = await pageNumbers(f, { ...o, start, totalOverride: total, pages: '' });
    out.push({ ...r, note: `${start}–${start + counts[i] - 1}` });
    start += counts[i];
  }
  return out;
}

export interface HeaderFooterOptions extends PageContext {
  tl?: string; tc?: string; tr?: string;
  bl?: string; bc?: string; br?: string;
  margin: number;
  font?: string;
  size: number;
  color: string;
  line: boolean;
  pages?: string;
}

export async function headerFooter(file: PdfFile, o: HeaderFooterOptions): Promise<OutFile[]> {
  const slots = (['tl', 'tc', 'tr', 'bl', 'bc', 'br'] as const).filter((k) => o[k]?.trim());
  if (!slots.length) throw new UserError(t('Заполните хотя бы одно поле колонтитула'));
  const doc = await loadPdf(file);
  const total = o.total ?? doc.getPageCount();
  const set = pageSet(o.pages, total);
  const book = new FontBook(doc);
  const face = await book.face(o.font);
  for (const [k, page] of doc.getPages().entries()) {
    const i = k + (o.offset ?? 0);
    if (!set.has(i)) continue;
    const g = geometry(page);
    const m = mm(o.margin);
    const side = Math.max(m, mm(12));
    const p = new Painter(doc, g.vw, g.vh);
    for (const s of slots) {
      const text = fillTemplate(o[s]!, i + 1, { file: baseName(file.name), title: doc.getTitle(), total });
      await book.cover(face, text);
      const w = textWidth(face, text, o.size);
      const x = s[1] === 'l' ? side : s[1] === 'r' ? g.vw - side - w : (g.vw - w) / 2;
      p.text(face, text, x, s[0] === 't' ? m + o.size * 0.8 : g.vh - m, o.size, { color: o.color });
    }
    if (o.line) {
      if (slots.some((s) => s[0] === 't')) p.line(side, m + o.size * 1.5, g.vw - side, m + o.size * 1.5, { stroke: o.color, lineWidth: 0.5 });
      if (slots.some((s) => s[0] === 'b')) p.line(side, g.vh - m - o.size * 1.4, g.vw - side, g.vh - m - o.size * 1.4, { stroke: o.color, lineWidth: 0.5 });
    }
    placeForm(page, p.toForm(), { x: 0, y: 0, w: g.vw, h: g.vh });
  }
  return [pdfOut(file.name, await savePdf(doc))];
}

/* ------------------------- Фон, наложение, печать ------------------------- */

export async function background(file: PdfFile, o: { kind: 'color' | 'image'; color?: string; image?: Uint8Array; opacity: number; fit: 'cover' | 'contain' | 'stretch'; mode: 'under' | 'multiply'; pages?: string }): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  const set = pageSet(o.pages, doc.getPageCount());
  const img = o.kind === 'image' ? await pictureForm(doc, need(o.image, t('Выберите картинку для фона'))) : null;
  const place = o.mode === 'under' ? { under: true } : { blend: 'multiply' as Blend };
  doc.getPages().forEach((page, i) => {
    if (!set.has(i)) return;
    const g = geometry(page);
    const p = new Painter(doc, g.vw, g.vh);
    if (img) {
      const sx = g.vw / img.width;
      const sy = g.vh / img.height;
      const s = o.fit === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy);
      const w = o.fit === 'stretch' ? g.vw : img.width * s;
      const h = o.fit === 'stretch' ? g.vh : img.height * s;
      p.form(img, (g.vw - w) / 2, (g.vh - h) / 2, w, h);
    } else p.rect(0, 0, g.vw, g.vh, { fill: o.color ?? '#fff8e1' });
    placeForm(page, p.toForm(), { x: 0, y: 0, w: g.vw, h: g.vh, opacity: o.opacity, ...place });
  });
  return [pdfOut(file.name, await savePdf(doc))];
}

const need = <T extends { length: number }>(v: T | undefined, msg: string): T => {
  if (!v?.length) throw new UserError(msg);
  return v;
};

export interface OverlayOptions {
  layer: PdfFile;
  mode: 'over' | 'under';
  blend: Blend;
  opacity: number;
  /** Что делать, когда страницы слоя закончились */
  repeat: 'last' | 'loop' | 'stop' | 'first';
  fit: 'fit' | 'stretch' | 'none';
  pages?: string;
}

/** Наложить один PDF на другой: бланк, подложка, рамка, пометки */
export async function overlay(file: PdfFile, o: OverlayOptions): Promise<OutFile[]> {
  if (!o.layer?.bytes?.length) throw new UserError(t('Выберите PDF, который нужно наложить'));
  const doc = await loadPdf(file);
  const top = await openFlat(o.layer);
  const forms = await pagesToForms(doc, top.getPages());
  const set = pageSet(o.pages, doc.getPageCount());
  let k = 0;
  doc.getPages().forEach((page, i) => {
    if (!set.has(i)) return;
    const idx = o.repeat === 'first' ? 0 : k < forms.length ? k : o.repeat === 'loop' ? k % forms.length : o.repeat === 'last' ? forms.length - 1 : -1;
    k++;
    const f = forms[idx];
    if (!f) return;
    const g = geometry(page);
    const s = o.fit === 'none' ? 1 : Math.min(g.vw / f.width, g.vh / f.height);
    const w = o.fit === 'stretch' ? g.vw : f.width * s;
    const h = o.fit === 'stretch' ? g.vh : f.height * s;
    placeForm(page, f, { x: (g.vw - w) / 2, y: (g.vh - h) / 2, w, h, opacity: o.opacity, blend: o.blend, under: o.mode === 'under' });
  });
  return [pdfOut(file.name, await savePdf(doc))];
}

export interface StampOptions {
  image: Uint8Array;
  /** Ширина в миллиметрах */
  width: number;
  anchor: Anchor;
  margin: number;
  /** Точное место мышью: доли страницы, центр печати */
  spot?: { x: number; y: number };
  /** Поставить рядом с текстом, например «М.П.» */
  near?: string;
  angle: number;
  /** Случайный разброс: живая рука не ставит печать идеально ровно */
  jitter: number;
  opacity: number;
  blend: Blend;
  pages?: string;
}

export async function stamp(file: PdfFile, o: StampOptions): Promise<OutFile[]> {
  need(o.image, t('Выберите печать или подпись'));
  const bytes = await plain(file);
  const doc = await loadPdf({ name: file.name, bytes });
  const form = await pictureForm(doc, o.image);
  const w = mm(o.width);
  const h = (w * form.height) / form.width;
  const set = pageSet(o.pages, doc.getPageCount());
  const spots = new Map<number, { x: number; y: number }[]>();
  if (o.near?.trim()) {
    await withPdfium({ name: file.name, bytes }, (d) => {
      for (const i of set) {
        const hits = d.find(i, o.near!.trim()).map((f) => f.boxes[0]).filter(Boolean);
        if (hits.length) spots.set(i, hits.map((b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })));
      }
    });
    if (!spots.size) throw new UserError(t`${o.pages ? t('На выбранных страницах') : t('В файле')} «${file.name}» нет текста «${o.near}». Если это скан, сначала распознайте его.`);
  }
  let seed = file.name.length * 7919 + 17;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  let placed = 0;
  doc.getPages().forEach((page, i) => {
    if (!set.has(i)) return;
    const g = geometry(page);
    const list = o.near?.trim() ? spots.get(i) ?? [] : [o.spot ? { x: o.spot.x * g.vw, y: o.spot.y * g.vh } : center(anchorBox(o.anchor, g.vw, g.vh, w, h, mm(o.margin)), w, h)];
    for (const c of list) {
      placeForm(page, form, {
        x: c.x - w / 2 + rnd() * o.jitter * w * 0.04,
        y: c.y - h / 2 + rnd() * o.jitter * h * 0.04,
        w, h,
        angle: o.angle + rnd() * o.jitter * 4,
        opacity: o.opacity,
        blend: o.blend,
      });
      placed++;
    }
  });
  return [pdfOut(file.name, await savePdf(doc), t`поставлено: ${placed}`)];
}

const center = (p: { x: number; y: number }, w: number, h: number) => ({ x: p.x + w / 2, y: p.y + h / 2 });

/* ------------------------------ Цвет ------------------------------ */

export type ColorMode = 'gray' | 'invert' | 'tint' | 'darken' | 'bw';

/**
 * Цвет меняем слоем поверх страницы: текст остаётся текстом, его можно искать и копировать.
 * Только «чёрно-белый без полутонов» требует картинки.
 */
export async function colors(file: PdfFile, o: { mode: ColorMode; tint?: string; strength?: number; dpi?: number; pages?: string }, ctx: OpCtx): Promise<OutFile[]> {
  if (o.mode === 'bw') return rasterize(file, { dpi: o.dpi ?? 200, look: 'bw', quality: 0.8, keepText: true, pages: o.pages }, ctx);
  const doc = await loadPdf(file);
  const set = pageSet(o.pages, doc.getPageCount());
  doc.getPages().forEach((page, i) => {
    if (!set.has(i)) return;
    const g = geometry(page);
    const full = { x: 0, y: 0, w: g.vw, h: g.vh };
    const sheet = (fill: string) => new Painter(doc, g.vw, g.vh).rect(0, 0, g.vw, g.vh, { fill }).toForm();
    // Режимам наложения нужна бумага под текстом, иначе им не с чем смешиваться
    placeForm(page, sheet('#ffffff'), { ...full, under: true });
    if (o.mode === 'gray') placeForm(page, sheet('#808080'), { ...full, blend: 'saturation' });
    else if (o.mode === 'invert') placeForm(page, sheet('#ffffff'), { ...full, blend: 'difference' });
    else if (o.mode === 'tint') placeForm(page, sheet(o.tint ?? '#f6e3b4'), { ...full, blend: 'multiply', opacity: o.strength ?? 1 });
    else placeForm(page, sheet('#8c8c8c'), { ...full, blend: 'color-burn', opacity: o.strength ?? 0.7 });
    // Группа страницы в RGB: без неё часть программ смешивает цвета в CMYK и получает грязь
    page.node.set(PDFName.of('Group'), doc.context.obj({ Type: 'Group', S: 'Transparency', CS: 'DeviceRGB', I: true }));
  });
  return [pdfOut(file.name, await savePdf(doc))];
}

export interface RasterizeOptions {
  dpi: number;
  look: 'color' | 'gray' | 'bw' | 'scan';
  quality: number;
  /** Оставить невидимый текст, чтобы работал поиск */
  keepText: boolean;
  /** Для «скана» */
  tilt?: number;
  noise?: number;
  grayScan?: boolean;
  pages?: string;
}

/** Превратить страницы в картинки */
export async function rasterize(file: PdfFile, o: RasterizeOptions, ctx: OpCtx): Promise<OutFile[]> {
  const src = { name: file.name, bytes: await plain(file) };
  const doc = await loadPdf(src);
  await repaint(doc, src, o, ctx);
  return [pdfOut(file.name, await savePdf(doc))];
}

/** Перерисовать листы картинкой на том же месте: закладки и ссылки с других листов ведут на них по-прежнему */
async function repaint(doc: PDFDocument, src: PdfFile, o: RasterizeOptions, ctx: OpCtx): Promise<void> {
  const { addWordsLayer, turnWords, wordsFromGlyphs } = await import('./text');
  const set = pageSet(o.pages, doc.getPageCount());
  let done = 0;
  await withPdfium(src, async (d) => {
    for (const i of set) {
      ctx.progress(done++ / set.size, t`Страница ${i + 1} из ${d.pageCount}`);
      const { width, height } = d.page(i);
      let r = d.render(i, o.dpi / 72, { print: true });
      let angle = 0;
      if (o.look === 'bw') r = threshold(r, 160);
      else if (o.look === 'gray') r = fromGray(toGray(r), r.width, r.height);
      else if (o.look === 'scan') {
        const wobble = Math.sin((i + 1) * 12.9898 + src.name.length) * 43758.5453;
        const unit = (wobble - Math.floor(wobble)) * 2 - 1;
        angle = unit * (o.tilt ?? 0.6);
        r = scanLook(r, { angle, noise: 6 + (o.noise ?? 0.5) * 22, gray: o.grayScan ?? true, blur: 0.55, contrast: 1.08, seed: i * 977 + 13 });
      }
      const page = doc.getPage(i);
      wipe(page, width, height);
      const img = o.look === 'bw' ? embedBits(doc, r) : await doc.embedJpg(await env().encodeImage(r, 'image/jpeg', o.quality));
      placeForm(page, new Painter(doc, width, height).image(img, 0, 0, width, height).toForm(), { x: 0, y: 0, w: width, h: height });
      if (o.keepText) await addWordsLayer(doc, page, turnWords(wordsFromGlyphs(d.glyphs(i)), angle, width, height));
    }
  });
  tidyForm(doc);
  pruneTags(doc, new Set([...set].map((i) => doc.getPage(i).ref)));
  if (set.size === doc.getPageCount()) doc.catalog.delete(PDFName.of('OCProperties'));
}

/* ------------------------------ Пометки ------------------------------ */

export async function flatten(file: PdfFile): Promise<OutFile[]> {
  const bytes = await plain(file);
  const r = await flattened({ name: file.name, bytes });
  return [pdfOut(file.name, r.bytes, r.bytes === bytes ? t('впечатывать нечего') : undefined)];
}

export async function removeAnnotations(file: PdfFile, o: { links: boolean; comments: boolean; forms: boolean }): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  let removed = 0;
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const a = annots.lookup(i);
      const type = a instanceof PDFDict ? String(a.lookup(PDFName.of('Subtype'))) : '';
      const drop = type === '/Link' ? o.links : type === '/Widget' ? o.forms : o.comments;
      if (drop) {
        annots.remove(i);
        removed++;
      }
    }
  }
  if (o.forms) doc.catalog.delete(PDFName.of('AcroForm'));
  return [pdfOut(file.name, await savePdf(doc), removed ? t`убрано: ${removed}` : t('убирать нечего'))];
}

/** Оставить только текст или только картинки */
export async function stripContent(file: PdfFile, o: { what: 'images' | 'text' | 'graphics'; pages?: string }): Promise<OutFile[]> {
  const bytes = await plain(file);
  const types = o.what === 'images' ? [3] : o.what === 'text' ? [1] : [2, 4];
  const doc = await loadPdf({ name: file.name, bytes });
  let n = 0;
  await rework(doc, pageSet(o.pages, doc.getPageCount()), (d, at) => {
    const removed = d.removeObjects(at, types);
    n += removed;
    return removed > 0;
  });
  return [pdfOut(file.name, n ? await savePdf(doc) : bytes, n ? t`убрано объектов: ${n}` : t('убирать нечего'))];
}

/* ------------------------------ Слои ------------------------------ */

export async function layerList(file: PdfFile): Promise<Layer[]> {
  return readLayers(await loadPdf(file));
}

/** Показать одни слои и спрятать другие. burn — скрытые удалить из файла, а видимые сделать обычным рисунком. */
export async function setLayers(file: PdfFile, o: { show: Record<string, boolean>; burn: boolean }): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  const any = readLayers(doc).length > 0;
  const changed = any ? switchLayers(doc, o.show) : 0;
  if (!changed && !(any && o.burn)) return [pdfOut(file.name, await plain(file), any ? t('менять нечего') : t('слоёв нет'))];
  if (!o.burn) return [pdfOut(file.name, await savePdf(doc), t`переключено слоёв: ${changed}`)];
  const gone = burnLayers(doc);
  return [pdfOut(file.name, await compact(await savePdf(doc)), gone ? t`удалено скрытых слоёв: ${gone}` : t('слои сведены в один рисунок'))];
}

/* ------------------------- Закладки и оглавление ------------------------- */

export async function outlineText(file: PdfFile): Promise<string> {
  return outlineToText(readOutline(await loadPdf(file)));
}

export interface HeadingHit {
  title: string;
  page: number;
  level: number;
}

/** Угадать заголовки по размеру шрифта и нумерации */
export async function detectHeadings(file: PdfFile): Promise<OutlineNode[]> {
  const { pageLines } = await import('../layout');
  const hits = await withPdfium({ name: file.name, bytes: await plain(file) }, (d) => {
    const all: { text: string; size: number; bold: boolean; page: number }[] = [];
    const sizes = new Map<number, number>();
    for (let i = 0; i < d.pageCount; i++) {
      for (const l of pageLines(d.glyphs(i))) {
        const s = Math.round(l.size * 2) / 2;
        sizes.set(s, (sizes.get(s) ?? 0) + l.text.length);
        all.push({ text: l.text.trim(), size: s, bold: l.bold, page: i });
      }
    }
    const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 12;
    return all.filter((l) => {
      if (l.text.length < 3 || l.text.length > 140 || !/\p{L}/u.test(l.text)) return false;
      const numbered = /^(глава|раздел|часть|приложение|chapter|section|§)\s|^\d+(\.\d+)*[.)]?\s+\p{Lu}/iu.test(l.text);
      return l.size >= body * 1.18 || (l.bold && (numbered || l.text === l.text.toUpperCase()) && l.size >= body);
    }).map((l) => ({ ...l, key: l.size + (l.bold ? 0.1 : 0) }));
  });
  const levels = [...new Set(hits.map((h) => h.key))].sort((a, b) => b - a).slice(0, 3);
  const root: OutlineNode[] = [];
  const stack: { level: number; list: OutlineNode[] }[] = [{ level: -1, list: root }];
  for (const h of hits) {
    const level = Math.max(0, levels.findIndex((k) => h.key >= k));
    const node: OutlineNode = { title: h.text, page: h.page, children: [] };
    while (stack.length > 1 && stack.at(-1)!.level >= level) stack.pop();
    stack.at(-1)!.list.push(node);
    stack.push({ level, list: node.children });
  }
  return root;
}

export async function bookmarks(file: PdfFile, o: { mode: 'auto' | 'manual' | 'clear'; text?: string }): Promise<OutFile[]> {
  const nodes = o.mode === 'clear' ? [] : o.mode === 'auto' ? await detectHeadings(file) : textToOutline(o.text ?? '');
  if (o.mode === 'auto' && !nodes.length) throw new UserError(t`В «${file.name}» не нашлось заголовков. Напишите закладки вручную.`);
  if (o.mode === 'manual' && !nodes.length) throw new UserError(t('Напишите закладки построчно: название и номер страницы, например «Глава 1 … 3»'));
  const doc = await loadPdf(file);
  writeOutline(doc, nodes);
  const count = (l: OutlineNode[]): number => l.reduce((s, n) => s + 1 + count(n.children), 0);
  return [pdfOut(file.name, await savePdf(doc), o.mode === 'clear' ? t('закладки убраны') : t`закладок: ${count(nodes)}`)];
}

/** Страница оглавления из закладок, строки кликабельны */
export async function tocPage(file: PdfFile, o: { title: string; font?: string; size: number; numbering: 'shift' | 'keep' }): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  let nodes = readOutline(doc);
  if (!nodes.length) nodes = await detectHeadings(file);
  const flat: { title: string; page: number; depth: number }[] = [];
  const walk = (l: OutlineNode[], depth: number) => l.forEach((n) => {
    if (n.page >= 0) flat.push({ title: n.title, page: n.page, depth });
    walk(n.children, depth + 1);
  });
  walk(nodes, 0);
  if (!flat.length) throw new UserError(t`В «${file.name}» нет ни закладок, ни заметных заголовков`);

  const book = new FontBook(doc);
  const face = await book.cover(await book.face(o.font), flat.map((f) => f.title).join(''));
  const bold = await book.face(o.font, { bold: true });
  const g = geometry(doc.getPage(0));
  const [W, H] = [g.vw, g.vh];
  const m = Math.min(W, H) * 0.1;
  const lh = o.size * 1.7;
  const perPage = Math.max(5, Math.floor((H - 2 * m - lh * 2) / lh));
  const sheets = Math.ceil(flat.length / perPage);
  const targets = doc.getPages();
  for (let s = 0; s < sheets; s++) {
    const page = doc.insertPage(s, [W, H]);
    const p = new Painter(doc, W, H);
    if (s === 0) p.text(bold, o.title, m, m + o.size * 1.6, o.size * 1.7);
    flat.slice(s * perPage, (s + 1) * perPage).forEach((e, k) => {
      const y = m + lh * 2.4 + k * lh;
      const x = m + e.depth * o.size * 1.4;
      const num = String(e.page + 1 + (o.numbering === 'shift' ? sheets : 0));
      const nw = textWidth(face, num, o.size);
      let title = e.title;
      const max = W - m - nw - x - o.size * 2;
      while (title.length > 4 && textWidth(face, title, o.size) > max) title = title.slice(0, -2).trimEnd() + '…';
      p.text(face, title, x, y, o.size);
      p.text(face, num, W - m - nw, y, o.size);
      const x0 = x + textWidth(face, title, o.size) + o.size * 0.5;
      const x1 = W - m - nw - o.size * 0.5;
      if (x1 > x0) p.line(x0, y - 1, x1, y - 1, { stroke: '#9aa19d', lineWidth: 0.8, dash: [0.1, 4] });
      linkTo(doc, page, { x, y: y - o.size, w: W - m - x, h: lh }, targets[e.page]);
    });
    placeForm(page, p.toForm(), { x: 0, y: 0, w: W, h: H });
  }
  return [pdfOut(file.name, await savePdf(doc), t`строк в оглавлении: ${flat.length}`)];
}

export function linkTo(doc: PDFDocument, page: PDFPage, box: Box, target: PDFPage | string): void {
  const rect = visualRect(geometry(page), box.x, box.y, box.w, box.h);
  const dict = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], F: 4 });
  if (typeof target === 'string') dict.set(PDFName.of('A'), doc.context.obj({ Type: 'Action', S: 'URI', URI: PDFString.of(encodeURI(decodeSafe(target))) }));
  else dict.set(PDFName.of('Dest'), doc.context.obj([target.ref, 'XYZ', PDFNull, PDFNull, PDFNull] as never));
  page.node.addAnnot(doc.context.register(dict));
}

const decodeSafe = (s: string) => {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
};

const covers = (box: Box, c: Box) => c.x + c.w / 2 >= box.x && c.x + c.w / 2 <= box.x + box.w && c.y + c.h / 2 >= box.y && c.y + c.h / 2 <= box.y + box.h;

export async function links(file: PdfFile, o: { mode: 'detect' | 'remove' | 'list' }): Promise<OutFile[]> {
  if (o.mode === 'remove') return removeAnnotations(file, { links: true, comments: false, forms: false });
  const bytes = await plain(file);
  const doc = await loadPdf({ name: file.name, bytes });
  const old = readLinks(doc);
  if (o.mode === 'list') {
    if (!old.length) throw new UserError(t`В «${file.name}» нет ссылок`);
    const rows = await withPdfium({ name: file.name, bytes }, (d) => old.map((l) => {
      const inside = d.glyphs(l.page).filter((c) => covers(l.box, c));
      return [String(l.page + 1), pageLines(inside).map((x) => x.text).join(' '), l.url ?? t`страница ${l.target! + 1}`];
    }));
    return [{ name: t`${baseName(file.name)}, ссылки.xlsx`, bytes: writeXlsx([{ name: t('Ссылки'), rows: [[t('Страница'), t('Текст'), t('Куда ведёт')], ...rows], header: true }]), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', note: t`ссылок: ${old.length}` }];
  }
  let n = 0;
  await withPdfium({ name: file.name, bytes }, (d) => {
    for (let i = 0; i < d.pageCount; i++) {
      for (const hit of d.findRegex(i, /\b(?:https?:\/\/|www\.)[^\s<>"«»()]+[^\s<>"«»().,;:!?]|\b[\w.+-]+@[\w-]+\.[\w.-]*\w/gi)) {
        const url = hit.text.includes('@') && !/^https?:/i.test(hit.text) ? `mailto:${hit.text}` : /^www\./i.test(hit.text) ? `https://${hit.text}` : hit.text;
        // Где ссылка уже есть, вторую поверх не кладём
        if (old.some((l) => l.page === i && covers(l.box, hit.boxes[0]))) continue;
        for (const b of hit.boxes) linkTo(doc, doc.getPage(i), b, url);
        n++;
      }
    }
  });
  return [pdfOut(file.name, n ? await savePdf(doc) : bytes, n ? t`ссылок сделано: ${n}` : old.length ? t('новых адресов нет, ссылки уже стоят') : t('адресов в тексте нет'))];
}

/* --------------------------- Свойства и вложения --------------------------- */

export interface Meta {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  language?: string;
  created?: string;
  modified?: string;
}

export async function readMeta(file: PdfFile): Promise<Meta> {
  const d = await loadPdf(file);
  const iso = (x?: Date) => (x && !Number.isNaN(+x) ? x.toISOString() : undefined);
  const get = <T>(fn: () => T): T | undefined => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };
  return {
    title: get(() => d.getTitle()), author: get(() => d.getAuthor()), subject: get(() => d.getSubject()), keywords: get(() => d.getKeywords()),
    creator: get(() => d.getCreator()), producer: get(() => d.getProducer()), language: get(() => d.getLanguage()),
    created: iso(get(() => d.getCreationDate())), modified: iso(get(() => d.getModificationDate())),
  };
}

export async function setMeta(file: PdfFile, o: Meta & { clear?: boolean; openWith?: 'keep' | 'fit' | 'width' | 'two' | 'fullscreen' }): Promise<OutFile[]> {
  const d = await loadPdf(file);
  if (o.clear) {
    d.catalog.delete(PDFName.of('Metadata'));
    d.context.trailerInfo.Info = undefined;
  } else {
    if (o.title !== undefined) d.setTitle(o.title, { showInWindowTitleBar: !!o.title });
    if (o.author !== undefined) d.setAuthor(o.author);
    if (o.subject !== undefined) d.setSubject(o.subject);
    if (o.keywords !== undefined) d.setKeywords(o.keywords.split(',').map((k) => k.trim()).filter(Boolean));
    // Старый XMP спорил бы с новыми свойствами, и программы показывали бы то одно, то другое
    d.catalog.delete(PDFName.of('Metadata'));
    d.setModificationDate(new Date());
  }
  if (o.openWith && o.openWith !== 'keep') {
    const first = d.getPage(0).ref;
    d.catalog.set(PDFName.of('PageLayout'), PDFName.of(o.openWith === 'two' ? 'TwoPageRight' : 'SinglePage'));
    d.catalog.set(PDFName.of('OpenAction'), d.context.obj((o.openWith === 'width' ? [first, 'FitH', PDFNull] : [first, 'Fit']) as never));
    if (o.openWith === 'fullscreen') d.catalog.set(PDFName.of('PageMode'), PDFName.of('FullScreen'));
  }
  return [pdfOut(file.name, await savePdf(d))];
}

export async function attach(file: PdfFile, o: { files: { name: string; bytes: Uint8Array }[] }): Promise<OutFile[]> {
  if (!o.files?.length) throw new UserError(t('Выберите файлы, которые нужно вложить'));
  const d = await loadPdf(file);
  // pdf-lib дописывает только в простой список, а в больших файлах он в несколько этажей
  sortFiles(d);
  for (const f of o.files) await d.attach(f.bytes, f.name, { mimeType: 'application/octet-stream', creationDate: new Date(), modificationDate: new Date() });
  await d.flush();
  sortFiles(d);
  return [pdfOut(file.name, await savePdf(d), t`вложено файлов: ${o.files.length}`)];
}

export async function extractAttachments(file: PdfFile): Promise<OutFile[]> {
  const list = attachments(await loadPdf(file));
  if (!list.length) throw new UserError(t`В «${file.name}» нет вложений`);
  return list.map((a) => ({ name: a.name, bytes: a.data(), mime: a.mime }));
}

/* ------------------------------ Коды ------------------------------ */

export async function barcode(file: PdfFile, o: { type: string; text: string; size: number; anchor: Anchor; margin: number; caption: boolean; plate: boolean; pages?: string } & PageContext): Promise<OutFile[]> {
  if (!o.text.trim()) throw new UserError(t('Введите, что зашифровать в коде'));
  const doc = await loadPdf(file);
  const total = o.total ?? doc.getPageCount();
  const set = pageSet(o.pages, total);
  const book = new FontBook(doc);
  const face = await book.face('arial');
  const cache = new Map<string, PageForm>();
  for (const [k, page] of doc.getPages().entries()) {
    const i = k + (o.offset ?? 0);
    if (!set.has(i)) continue;
    const text = fillTemplate(o.text, i + 1, { file: baseName(file.name), title: doc.getTitle(), total });
    let form = cache.get(text);
    if (!form) {
      const bars = await barcodeRects(o.type, text);
      await book.cover(face, text);
      const w = mm(o.size);
      const s = w / bars.width;
      const pad = o.plate ? w * 0.06 : 0;
      const cap = o.caption ? Math.max(6, Math.min(10, w * 0.09)) : 0;
      const p = new Painter(doc, w + pad * 2, bars.height * s + pad * 2 + cap * 1.4);
      if (o.plate) p.rect(0, 0, p.width, p.height, { fill: '#ffffff' });
      p.fill('#000000');
      for (const r of bars.rects) p.raw(`${(pad + r.x * s).toFixed(3)} ${(pad + r.y * s).toFixed(3)} ${(r.w * s + 0.02).toFixed(3)} ${(r.h * s + 0.02).toFixed(3)} re`);
      p.raw('f');
      if (cap) {
        let t = text;
        while (t.length > 4 && textWidth(face, t, cap) > w) t = t.slice(0, -2) + '…';
        p.text(face, t, pad + (w - textWidth(face, t, cap)) / 2, p.height - cap * 0.4, cap);
      }
      form = p.toForm();
      cache.set(text, form);
    }
    const g = geometry(page);
    placeForm(page, form, { ...anchorBox(o.anchor, g.vw, g.vh, form.width, form.height, mm(o.margin)), w: form.width, h: form.height });
  }
  return [pdfOut(file.name, await savePdf(doc))];
}

/** Обычные штрихкоды принимают не любой текст */
export const BARCODE_RULES: Record<string, string> = texts({
  code39: 'цифры, большие латинские буквы и знаки - . $ / + %',
  code128: 'латинские буквы, цифры и знаки препинания',
  ean13: '12 или 13 цифр с верной последней',
  ean8: '7 или 8 цифр с верной последней',
  upca: '11 или 12 цифр с верной последней',
  itf14: '13 или 14 цифр с верной последней',
});

/** Код как набор прямоугольников: в PDF он останется чётким при любом увеличении */
export async function barcodeRects(type: string, text: string): Promise<{ width: number; height: number; rects: { x: number; y: number; w: number; h: number }[] }> {
  const bwip = (await import('bwip-js/generic')).default;
  type Raw = { pixs?: number[]; pixx?: number; pixy?: number; sbs?: number[]; bhs?: number[]; bbs?: number[] };
  let raw: Raw[];
  try {
    raw = bwip.raw({ bcid: type, text } as never) as unknown as Raw[];
  } catch (e) {
    const rule = BARCODE_RULES[type];
    throw new UserError(rule ? t`Этому коду нужны ${rule}. Сейчас в нём «${text}».` : t('Такой длинный текст в код не поместится. Сократите его или выберите QR-код.'));
  }
  const r = raw[0];
  const rects: { x: number; y: number; w: number; h: number }[] = [];
  if (r.pixs && r.pixx && r.pixy) {
    for (let y = 0; y < r.pixy; y++) {
      for (let x = 0; x < r.pixx; x++) {
        if (!r.pixs[y * r.pixx + x]) continue;
        let w = 1;
        while (x + w < r.pixx && r.pixs[y * r.pixx + x + w]) w++;
        rects.push({ x, y, w, h: 1 });
        x += w - 1;
      }
    }
    return { width: r.pixx, height: r.pixy, rects };
  }
  const sbs = r.sbs ?? [];
  const width = sbs.reduce((a, b) => a + b, 0);
  const height = width * 0.35;
  let x = 0;
  sbs.forEach((w, i) => {
    if (i % 2 === 0) rects.push({ x, y: 0, w, h: height });
    x += w;
  });
  return { width, height, rects };
}

/* ------------------------- Замена и удаление текста ------------------------- */

export interface FindReplaceOptions {
  find: string;
  replace: string;
  matchCase: boolean;
  wholeWord: boolean;
  pages?: string;
}

export async function findReplace(file: PdfFile, o: FindReplaceOptions): Promise<OutFile[]> {
  if (!o.find) throw new UserError(t('Введите текст, который нужно заменить'));
  const alien = await unknown(o.replace);
  if (alien) throw new UserError(t`В шрифтах Listo нет таких букв: ${alien}`);
  const bytes = await plain(file);
  const edits: TextEdit[] = [];
  let [count, left] = [0, 0];
  await withPdfium({ name: file.name, bytes }, async (d) => {
    for (const i of pageSet(o.pages, d.pageCount)) {
      const hits = d.find(i, o.find, o);
      if (!hits.length) continue;
      const now = await (await replacer(d, i, hits))(() => o.replace);
      edits.push(...now.edits);
      count += hits.length;
      left += now.left;
    }
  });
  if (!count) return [pdfOut(file.name, bytes, t`«${o.find}» не найдено`)];
  const done = edits.length ? await applyTextEdits({ name: file.name, bytes }, edits) : bytes;
  return [{ ...pdfOut(file.name, done, t`замен: ${count - left}`), warn: left ? t`не удалось вписать: ${left}` : undefined }];
}

/** Правки и сколько находок осталось как было: на снимке бывает некуда или нечем вписать новое */
export interface Replaced {
  edits: TextEdit[];
  left: number;
}

/**
 * Правки «вместо найденного поставить своё» тем же шрифтом, размером и цветом. Страницу читаем один раз,
 * а подставлять потом можно разное: так рассылка заполняет один бланк много раз. any — ставить новое на скан,
 * даже если места там почти нет: метка бланка в готовом письме хуже мелких букв.
 */
export async function replacer<H extends { boxes: Box[] }>(d: PdfiumDoc, page: number, hits: H[], any = false): Promise<(by: (h: H) => string) => Promise<Replaced>> {
  const glyphs = d.glyphs(page);
  const hidden = glyphs.some((g) => g.hidden);
  const drawn = hidden ? await onScan(d, page, glyphs, hits) : null;
  const own = hits.filter((h) => !drawn?.has(h));
  const scan = hidden && own.length ? await scanned(d, page) : null;
  return async (by) => {
    const edits = replaceHits(page, glyphs, own, by);
    const { cover: put = [], left = 0 } = (await drawn?.put(by, any)) ?? {};
    const cover = [...put, ...(scan ? await pushed(d.page(page).width, glyphs, edits, scan) : [])];
    return { edits: cover.length ? [...edits, { page, remove: [], cover, text: '', x: 0, y: 0, size: 1 }] : edits, left };
  };
}

/**
 * Вписанное поверх снимка стало длиннее: слова снимка сразу за ним отъезжают вместе со своими точками, а соседняя колонка стоит на месте.
 * Докуда теперь хватает места, записываем в сами правки.
 */
async function pushed(width: number, glyphs: Glyph[], edits: TextEdit[], scan: Scan): Promise<Patch[]> {
  const words = pageWords(glyphs).filter((w) => w.hidden && !w.angle);
  const book = await ruler();
  const out: Patch[] = [];
  for (const line of new Set(edits.flatMap((e) => e.line ?? []))) {
    const row = edits.filter((e) => e.line === line);
    const [{ y, size }] = row;
    const end = Math.max(...row.map((e) => e.x + (e.oldWidth ?? e.fitWidth ?? 0)));
    const after = words.filter((w) => w.x + w.w / 2 > end && Math.abs(w.by - y) < size * 0.35).sort((a, b) => a.x - b.x);
    if (!after.length) continue;
    const far = after.findIndex((w, i) => w.x - (i ? after[i - 1].x + after[i - 1].w : end) > size * 1.6);
    const next = far < 0 ? after : after.slice(0, far);
    const stop = far < 0 ? width - 14 : after[far].x - size * 0.25;
    let grown = 0;
    for (const e of row) if (e.oldWidth !== undefined) grown += textWidth(await book.face(e.font, { bold: e.bold, italic: e.italic }), e.text, e.size) - e.oldWidth;
    const [wall, last] = [Math.max(end, (next[0]?.x ?? Infinity) - size * 0.25), next.at(-1)];
    const dx = last ? Math.max(0, Math.min(end + grown - wall, stop - last.x - last.w)) : 0;
    for (const e of row) e.limit = Math.min(stop, wall + dx);
    if (dx) out.push(...scan.see(next).patches.map((p, i): Patch => {
      const { text, x, y, w, h, by, bx = x, size, angle } = next[i];
      return { ...p, to: { dx, dy: 0 }, layer: { text, x: x + dx, y, w, h, by, bx: bx + dx, size, angle } };
    }));
  }
  return out;
}

const inside = (b: Box, { x, y }: Box) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

/** Находки на скане. Буквы там нарисованы, поэтому часть слова не поменять: слово берём целиком и перенабираем его на самом снимке. */
async function onScan<H extends { boxes: Box[] }>(d: PdfiumDoc, page: number, glyphs: Glyph[], hits: H[]): Promise<{ has(h: H): boolean; put(by: (h: H) => string, any: boolean): Promise<{ cover: Patch[]; left: number }> } | null> {
  const words = pageWords(glyphs);
  const own = lettersOf(words, glyphs);
  // Рамки соседних строк заходят друг на друга, поэтому смотрим на середину буквы, а не на её край
  const within = (g: Glyph, h: H) => h.boxes.some((b) => g.x + g.w / 2 > b.x && g.x + g.w / 2 < b.x + b.w && g.y + g.h / 2 > b.y && g.y + g.h / 2 < b.y + b.h);
  // Под словом, набранным поверх снимка, бывает и слово снимка: прочерк или линейка. Искали не его.
  const typed = new Set(hits.filter((h) => glyphs.some((g) => !g.hidden && !g.gen && g.c.trim() && within(g, h))));
  const found = (g: Glyph) => hits.find((h) => !typed.has(h) && within(g, h));
  const spots = words.flatMap((word, i) => {
    const letters = word.hidden ? own[i].map((g) => ({ c: g.c, hit: found(g) })) : [];
    return letters.some((l) => l.hit) ? [{ word, letters }] : [];
  });
  if (!spots.length) return null;
  const drawn = new Set(spots.flatMap((s) => s.letters.flatMap((l) => l.hit ?? [])));
  // Слова, через которые проходит одна находка, меняем вместе: новых слов бывает больше или меньше
  const groups: (typeof spots)[] = [];
  for (const s of spots) {
    const before = groups.at(-1)?.at(-1);
    if (before?.letters.at(-1)!.hit && before.letters.at(-1)!.hit === s.letters[0].hit) groups.at(-1)!.push(s);
    else groups.push([s]);
  }
  const set = await retype(d, page, spots.map((s) => s.word));
  return {
    has: (h) => drawn.has(h),
    async put(by, any) {
      const done = new Set<H>();
      const texts = new Map<Word, string>();
      for (const group of groups) {
        const now = group.flatMap((s) => s.letters).map(({ c, hit }) => {
          if (!hit) return c;
          if (done.has(hit)) return '';
          done.add(hit);
          return by(hit);
        }).join('');
        spread(group.map((s) => s.word.text), now.split(/\s+/).filter(Boolean)).forEach((text, i) => texts.set(group[i].word, text));
      }
      // Чему нет места или букв, остаётся как было. Соседям по строке от этого становится свободнее, поэтому считаем заново.
      const left = new Set<H>();
      for (;;) {
        const cover = await set(texts);
        const bad = cover.filter((p) => p.alien || (p.tight && !any));
        const lost = groups.filter((g) => g.some(({ word }) => texts.has(word) && bad.some((p) => inside(word, p.word))));
        if (!lost.length) return { cover, left: left.size };
        for (const { word, letters } of lost.flat()) {
          texts.delete(word);
          for (const l of letters) if (l.hit) left.add(l.hit);
        }
      }
    },
  };
}

/** Новое слово почти всегда другой длины, поэтому остаток строки сдвигаем следом */
function replaceHits<H extends { boxes: Box[] }>(page: number, glyphs: Glyph[], hits: H[], by: (h: H) => string): TextEdit[] {
  const style = (g: Glyph) => ({ page, y: g.by, size: g.size, angle: g.angle, font: matchFamily(g.font, g), bold: g.bold, italic: g.italic, color: g.color });
  const ink = glyphs.filter((g) => !g.gen && g.c.trim());
  const found: { edit: TextEdit; box: Box; g: Glyph }[] = [];
  for (const h of hits) {
    for (const [k, box] of h.boxes.entries()) {
      const g = ink.find((g) => g.x + g.w / 2 >= box.x - 0.5 && g.x + g.w / 2 <= box.x + box.w + 0.5 && g.by >= box.y - 1 && g.by <= box.y + box.h + g.size * 0.5);
      if (!g) continue;
      const edit = { ...style(g), text: k === 0 ? by(h) : '' };
      if (!g.angle) {
        found.push({ box, g, edit: { ...edit, remove: [box], x: box.x } });
        continue;
      }
      // Рамка повёрнутого слова захватывает чужое место, поэтому убираем его по буквам, а длину считаем вдоль строки
      const own = ink.filter((x) => x.angle === g.angle && x.x + x.w / 2 > box.x && x.x + x.w / 2 < box.x + box.w && x.y + x.h / 2 > box.y && x.y + x.h / 2 < box.y + box.h);
      const last = own.at(-1) ?? g;
      found.push({ box, g, edit: { ...edit, remove: own.map(({ x, y, w, h }) => ({ x, y, w, h })), x: g.bx, maxWidth: Math.hypot(last.bx - g.bx, last.by - g.by) + (last.adv ?? Math.max(last.w, last.h)) } });
    }
  }
  const right = Math.max(0, ...ink.map((g) => g.x + g.w));
  const out: TextEdit[] = [];
  const seen = new Set<number>();
  for (const [i, f] of found.entries()) {
    if (seen.has(i)) continue;
    if (f.g.angle) {
      out.push(f.edit);
      continue;
    }
    // Все замены этой строки слева направо
    const same = found.map((x, k) => ({ ...x, k })).filter((x) => !seen.has(x.k) && !x.g.angle && Math.abs(x.g.by - f.g.by) < f.g.size * 0.2).sort((a, b) => a.box.x - b.box.x);
    same.forEach((x) => seen.add(x.k));
    // Слова снимка в той же строке нарисованы: их двигает pushed
    const row = glyphs.filter((g) => !g.gen && !g.angle && !g.hidden && Math.abs(g.by - f.g.by) < f.g.size * 0.35).sort((a, b) => a.bx - b.bx);
    // Место буквы вместе с воздухом вокруг: от её начала до начала следующей
    const after = (g: Glyph) => {
      const next = row[row.indexOf(g) + 1];
      return next && next.bx - g.bx < g.size * 1.6 ? next.bx : g.x + g.w + g.size * 0.05;
    };
    let line = '';
    let end = -1;
    for (const [n, it] of same.entries()) {
      const stop = same[n + 1]?.box.x ?? Infinity;
      if (it.box.x - end > f.g.size * 1.6 || !line) line = `${page}:${Math.round(it.g.by)}:${Math.round(it.box.x)}`;
      const last = row.filter((g) => g.c.trim() && g.x + g.w / 2 > it.box.x && g.x + g.w / 2 <= it.box.x + it.box.w).at(-1) ?? it.g;
      end = it.box.x + it.box.w;
      const tail: TextEdit[] = [];
      let word: Glyph[] = [];
      const flush = () => {
        if (!word.length) return;
        const [a, z] = [word[0], word.at(-1)!];
        const y = Math.min(...word.map((g) => g.y));
        tail.push({ ...style(a), remove: [{ x: a.x, y, w: z.x + z.w - a.x, h: Math.max(...word.map((g) => g.y + g.h)) - y }], text: word.map((g) => g.c).join(''), x: a.bx, fitWidth: after(z) - a.bx, line });
        word = [];
      };
      let first: Glyph | null = null;
      for (const g of row) {
        if (g.x + g.w / 2 <= it.box.x + it.box.w || g.x + g.w / 2 >= stop) continue;
        if (!g.c.trim()) {
          flush();
          continue;
        }
        const gap = g.x - end;
        if (gap > g.size * 1.6) break; // дальше уже другая колонка
        first ??= g;
        if (word.length && (gap > g.size * 0.3 || g.bold !== word[0].bold || g.italic !== word[0].italic || g.color !== word[0].color)) flush();
        word.push(g);
        end = Math.max(end, g.x + g.w);
      }
      flush();
      // Удалили слово — вместе с ним уходит и пробел после него
      const oldWidth = (!it.edit.text && first ? first.bx : after(last)) - it.g.bx;
      out.push({ ...it.edit, x: it.g.bx, oldWidth, line, limit: right }, ...tail);
    }
  }
  return out;
}

export interface TextEdit {
  page: number;
  /** Прямоугольники старого текста: он удаляется из файла по-настоящему */
  remove: Box[];
  /** Правки на самом снимке: на скане буквы нарисованы */
  cover?: Patch[];
  text: string;
  x: number;
  y: number;
  /** Сжать буквы по ширине, если новый текст длиннее старого */
  maxWidth?: number;
  /** Уложить ровно в эту ширину: так переехавшие слова сохраняют свой вид */
  fitWidth?: number;
  /** Правки одной строки сдвигают друг друга: oldWidth — сколько места занимал старый текст */
  line?: string;
  oldWidth?: number;
  /** Правый край текста на странице: дальше него строку не пускаем */
  limit?: number;
  size: number;
  angle?: number;
  font?: string;
  bold?: boolean;
  italic?: boolean;
  color?: string;
}

export async function applyTextEdits(file: PdfFile, edits: TextEdit[]): Promise<Uint8Array> {
  const doc = await loadPdf(file);
  const old = new Map<number, { text: Box[]; scan: Patch[] }>();
  for (const e of edits) {
    if (!e.remove.length && !e.cover?.length) continue;
    const { text, scan } = old.get(e.page) ?? old.set(e.page, { text: [], scan: [] }).get(e.page)!;
    text.push(...e.remove.map(shrink));
    scan.push(...(e.cover ?? []));
  }
  await rework(doc, old.keys(), async (d, at, i) => {
    await d.erase(at, old.get(i)!);
    return true;
  });
  const book = new FontBook(doc);
  for (const [i, page] of doc.getPages().entries()) {
    const list = edits.filter((e) => e.page === i && (e.text || e.oldWidth !== undefined));
    if (!list.length) continue;
    const g = geometry(page);
    const p = new Painter(doc, g.vw, g.vh);
    const items: { e: TextEdit; face: Face; w: number }[] = [];
    for (const e of list) {
      const face = await book.cover(await book.face(e.font, { bold: e.bold, italic: e.italic }), e.text);
      items.push({ e, face, w: textWidth(face, e.text, e.size) });
    }
    // Не влезает в поля страницы — сжимаем только новые слова, остальное не трогаем
    const squeeze = new Map<string, number>();
    for (const line of new Set(items.map(({ e }) => e.line).filter((l) => l !== undefined))) {
      const row = items.filter(({ e }) => e.line === line);
      const fresh = row.filter(({ e }) => e.oldWidth !== undefined);
      const was = fresh.reduce((s, { e }) => s + e.oldWidth!, 0);
      const now = fresh.reduce((s, x) => s + x.w, 0);
      const end = Math.max(...row.map(({ e }) => e.x + (e.oldWidth ?? e.fitWidth ?? 0)));
      const limit = Math.max(end, Math.min(g.vw - 14, row[0].e.limit ?? g.vw));
      if (now && end + now - was > limit) squeeze.set(line, Math.min(1, Math.max(0.65, (was + limit - end) / now)));
    }
    const shift = new Map<string, number>();
    for (const { e, face, w } of items) {
      const dx = e.line ? (shift.get(e.line) ?? 0) : 0;
      const fresh = e.oldWidth !== undefined;
      const hscale = e.fitWidth && w ? Math.min(1.5, Math.max(0.6, e.fitWidth / w)) : fresh ? (squeeze.get(e.line!) ?? 1) : e.maxWidth && w > e.maxWidth ? Math.max(0.7, e.maxWidth / w) : 1;
      p.rotated(e.angle ?? 0, e.x, e.y, () => p.text(face, e.text, e.x + dx, e.y, e.size, { color: e.color, hscale }));
      if (e.line && fresh) shift.set(e.line, dx + w * hscale - e.oldWidth!);
    }
    placeForm(page, p.toForm(), { x: 0, y: 0, w: g.vw, h: g.vh });
  }
  return savePdf(doc);
}

/** Чуть ужимаем рамку, чтобы не задеть соседние строки и буквы */
const shrink = (b: Box): Box => ({ x: b.x + Math.min(0.4, b.w * 0.05), y: b.y + b.h * 0.25, w: b.w - Math.min(0.8, b.w * 0.1), h: b.h * 0.5 });

/** Число с разрядами. Их отделяют пробелом, точкой, запятой и апострофом, и закрыть нужно всё число, а не хвост после последней точки. */
const AMOUNT = String.raw`\d{1,3}(?:[\s\u00a0\u202f.,'’]?\d{3})*(?:[.,]\d{1,2})?`;
/** Испанские, немецкие, французские и португальские месяцы, целиком и сокращённо */
const MONTHS = 'ene(?:ro)?|feb(?:rero)?|mar(?:zo)?|abr(?:il)?|mayo?|jun(?:io)?|jul(?:io)?|ago(?:sto)?|sep(?:t(?:iembre)?|tembre)?|setiembre|oct(?:ubre)?|nov(?:iembre)?|dic(?:iembre)?'
  + '|Jan(?:uar)?|Jänner|Feb(?:ruar)?|März|Mär|April?|Mai|Juni?|Juli?|August|September|Okt(?:ober)?|November|Dez(?:ember)?'
  + '|janv(?:ier)?|févr(?:ier)?|février|mars|avr(?:il)?|juin|juil(?:let)?|août|octobre|novembre|déc(?:embre)?'
  + '|janeiro|fev(?:ereiro)?|março|maio|junho|julho|set(?:embro)?|out(?:ubro)?|novembro|dezembro';
const EN_MONTHS = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
/** Готовые шаблоны персональных данных. Подписи к ним лежат в app/labels.ts */
export const REDACT_PATTERNS: Record<string, RegExp> = {
  phone: new RegExp([
    String.raw`(?:\+7|\b8|\b7)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}\b`, String.raw`\+\d{1,3}[\s(-]*\d{2,4}[\s)-]*\d{2,4}[\s-]*\d{2,4}(?:[\s-]*\d{2,4})?`,
    // «+33 1 23 45 67 89» и «+49 (0)30 123456»
    String.raw`\+\d{2}[\s.-]*(?:\(0\)[\s.-]*)?\d(?:[\s.-]?\d{2}){4}\b`, String.raw`\+\d{2}[\s-]*\(0\)[\s-]*\d{2,4}[\s/-]*\d{3,8}\b`,
    String.raw`(?:\(\d{3}\)\s?|\b\d{3}[-.])\d{3}[-.]\d{4}\b`,
  ].join('|'), 'g'),
  email: /[\w.+-]+@[\w-]+\.[\w.-]*\w/g,
  card: /\b(?:\d{4}[\s-]?){3}\d{4}\b/g,
  iban: /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,3})?\b/g,
  ssn: /\b(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g,
  passport: /\b\d{2}\s?\d{2}\s?(?:№\s?)?\d{6}\b/g,
  snils: /\b\d{3}-\d{3}-\d{3}[\s-]\d{2}\b/g,
  inn: /(?<=ИНН[:\s№]*)\d{10}(?:\d{2})?\b/g,
  account: /\b(?:40|42|30|45)\d{18}\b/g,
  dni: /\b(?:\d{8}[\s-]?[A-HJ-NP-TV-Z]|[XYZ][\s-]?\d{7}[\s-]?[A-HJ-NP-TV-Z]|[A-HJNP-SUVW][\s-]?\d{7}[0-9A-J])\b/g,
  // Одиннадцать цифр подряд бывают и номером заказа, поэтому налоговый номер узнаём по слову перед ним
  steuer: /(?<=(?:Steuer-?I[Dd]|IdNr|Steuer-?[Ii]dentifikationsnummer)[.:\s]*)\d{2}\s?\d{3}\s?\d{3}\s?\d{3}\b|\b\d{2}\s?\d{6}\s?[A-Z]\s?\d{3}\b|\b\d{2,3}\/\d{3}\/\d{4,5}\b/g,
  nir: /\b[12]\s?\d{2}\s?(?:0[1-9]|1[0-2]|[2-9]\d)\s?(?:\d{2}|2[AB])\s?\d{3}\s?\d{3}(?:\s?\d{2})?\b/g,
  cpf: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g,
  date: new RegExp([
    String.raw`\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b`, String.raw`\b\d{4}-\d{2}-\d{2}\b`,
    String.raw/* ru */`\b\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)\s+\d{4}`,
    String.raw`\b\d{1,2}(?:st|nd|rd|th)?\s+(?:${EN_MONTHS})\.?,?\s+\d{4}\b`, String.raw`\b(?:${EN_MONTHS})\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b`,
    String.raw`\b\d{1,2}(?:\.|er|º|°)?\s+(?:de\s+)?(?:${MONTHS})\.?\s+(?:del?\s+)?\d{4}\b`,
  ].join('|'), 'gi'),
  sum: new RegExp(String.raw/* ru */`\b${AMOUNT}\s?(?:₽|руб(?:\.|лей|ля|ль)?|\$|€|£|USD|EUR|GBP|RUB|CHF|BRL|MXN)|(?:R?[$€£]|\b(?:USD|EUR|GBP|CHF|BRL|MXN)\s?)\s?${AMOUNT}\b`, 'g'),
};
/** Номера без кода страны. «612 345 678» в Испании телефон, а в другой стране просто число, поэтому смотрим на язык программы. */
const PHONE_HERE: Partial<Record<Lang, RegExp>> = {
  en: /\b0\d{2,4}[\s-]\d{3,4}[\s-]?\d{3,4}\b/g,
  es: /(?<!\d)(?:[6-9]\d{2}[\s.-]?\d{3}[\s.-]?\d{3}|[89]\d[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}|[6-9]\d{2}(?:[\s.-]?\d{2}){3})(?!\s?[€$]|\d)/g,
  de: /(?<![\d.,])(?=(?:[()\s/-]{0,3}\d){7,13}(?!\d))(?:\(0\d{1,4}\)|0\d{1,4})[\s/-]{1,3}\d{3,8}(?:[\s-]\d{2,5}){0,2}(?!\d)/g,
  fr: /\b0[1-9](?:[\s.-]?\d{2}){4}\b/g,
  pt: /(?<!\d)(?:(?:\(\d{2}\)|\d{2})\s?9?\d{4}|9\d{4})-\d{4}(?!\d)/g,
};
/** Что искать по отмеченным пунктам */
export const personal = (keys: readonly string[]): RegExp[] => keys.flatMap((k) => [REDACT_PATTERNS[k] ?? [], (k === 'phone' && PHONE_HERE[lang()]) || []].flat());

export interface RedactOptions {
  words?: string;
  patterns?: string[];
  /** Области мышью: доли страницы */
  areas?: { page: number; x: number; y: number; w: number; h: number }[];
  /** Сколько страниц затронуть областями: только указанную или все */
  everywhere?: boolean;
  black: boolean;
  /** После удаления превратить страницы в картинки: ничего не восстановить даже теоретически */
  paranoid?: boolean;
  pages?: string;
}

export async function redact(file: PdfFile, o: RedactOptions, ctx: OpCtx): Promise<OutFile[]> {
  const words = (o.words ?? '').split(/[\n;]+/).map((w) => w.trim()).filter(Boolean);
  const patterns = personal(o.patterns ?? []);
  const search = words.length > 0 || patterns.length > 0;
  if (!search && !o.areas?.length) throw new UserError(t('Укажите, что удалить: слова, готовые шаблоны или области'));
  const src = { name: file.name, bytes: await plain(file) };

  // Слова бывают в полях анкеты и в пометках, поэтому ищем в копии, где всё это впечатано в листы
  const hidden = new Map<number, Box[]>();
  let whole = false;
  await withPdfium(search ? await flattened(src) : src, (d) => {
    const set = pageSet(o.pages, d.pageCount);
    whole = set.size === d.pageCount;
    for (const i of set) {
      ctx.progress((i / d.pageCount) * 0.4, t`Ищу на странице ${i + 1}`);
      const { width, height } = d.page(i);
      const boxes: Box[] = [];
      for (const w of words) for (const h of d.find(i, w)) boxes.push(...h.boxes.map(pad));
      for (const re of patterns) for (const h of d.findRegex(i, re)) boxes.push(...h.boxes.map(pad));
      for (const a of o.areas ?? []) if (o.everywhere || a.page === i) boxes.push({ x: a.x * width, y: a.y * height, w: a.w * width, h: a.h * height });
      if (boxes.length) hidden.set(i, boxes);
    }
  });

  let doc = await loadPdf(src);
  const forget = watch(doc, hidden.keys());
  const burned: number[] = [];
  if (hidden.size) {
    setAside(doc, hidden);
    const look = sight(doc);
    const risky = new Map<number, Box[]>();
    let done = 0;
    await rework(doc, hidden.keys(), (d, at, i) => {
      ctx.progress(0.4 + (done++ / hidden.size) * 0.4, t`Стираю на странице ${i + 1}`);
      if (d.annotCount(at)) d.flatten(at);
      if (d.redact(at, hidden.get(i)!, { black: o.black, veils: look(doc.getPage(i), ['Annots']).veils })) risky.set(i, hidden.get(i)!);
      return true;
    }, { annots: true, paint: true });
    if (risky.size && !o.paranoid) {
      // Пометки уже впечатаны, и на снимок листа легли бы второй раз
      for (const i of risky.keys()) doc.getPage(i).node.delete(PDFName.of('Annots'));
      await burn(doc, { name: file.name, bytes: await savePdf(doc) }, risky, o.black);
      burned.push(...[...risky.keys()].map((i) => i + 1));
    }
    putBack(doc);
    tidyForm(doc);
    dropHints(doc, hidden.keys());
  }

  const count = [...hidden.values()].reduce((n, b) => n + b.length, 0);
  let strings = 0;
  let files = 0;
  if (search && whole) {
    // Те же слова стоят в закладках, названии файла и адресах ссылок. Внутрь вложений заглянуть нельзя, поэтому их убираем
    await doc.flush();
    sweep(doc);
    inlineNames(doc);
    strings = scrubStrings(doc, [...words.map((w) => new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'giu')), ...patterns]);
    files = count || strings ? dropAllFiles(doc) : attachments(doc).length;
  }
  if (!count && !strings) return [pdfOut(file.name, src.bytes, files ? t`ничего не найдено, но вложения (${files}) программа не проверяет` : t('ничего не найдено'))];
  dropCopies(doc);

  if (o.paranoid) {
    const now = { name: file.name, bytes: await savePdf(doc) };
    doc = await loadPdf(now);
    await repaint(doc, now, { dpi: 200, look: 'color', quality: 0.85, keepText: false }, ctx);
    bare(doc);
  }
  forget(doc);
  const note = [
    t`удалено фрагментов: ${count}`, strings && t`в закладках, полях и свойствах: ${strings}`, files && t`убрано вложений: ${files}`,
    burned.length && t`страницы картинкой: ${burned.join(', ')}`,
  ].filter(Boolean).join(', ');
  return [pdfOut(file.name, await compact(await savePdf(doc)), note)];
}

/** Страницы со сложной графикой под меткой: перерисовываем картинкой, оставшийся текст кладём невидимым слоем */
async function burn(doc: PDFDocument, src: PdfFile, pages: Map<number, Box[]>, black: boolean): Promise<void> {
  const { addWordsLayer, wordsFromGlyphs } = await import('./text');
  await withPdfium(src, async (d) => {
    for (const [i, boxes] of pages) {
      const { width, height } = d.page(i);
      const k = 200 / 72;
      const r = d.render(i, k, { print: true });
      for (const b of boxes) {
        for (let y = Math.max(0, Math.floor(b.y * k)); y < Math.min(r.height, Math.ceil((b.y + b.h) * k)); y++) {
          const from = (y * r.width + Math.max(0, Math.floor(b.x * k))) * 4;
          const to = (y * r.width + Math.min(r.width, Math.ceil((b.x + b.w) * k))) * 4;
          r.data.fill(black ? 0 : 255, from, to);
          for (let a = from + 3; a < to; a += 4) r.data[a] = 255;
        }
      }
      const page = doc.getPage(i);
      wipe(page, width, height, PARKED);
      const img = await doc.embedJpg(await env().encodeImage(r, 'image/jpeg', 0.88));
      placeForm(page, new Painter(doc, width, height).image(img, 0, 0, width, height).toForm(), { x: 0, y: 0, w: width, h: height });
      await addWordsLayer(doc, page, wordsFromGlyphs(d.glyphs(i)));
    }
  });
  pruneTags(doc, new Set([...pages.keys()].map((i) => doc.getPage(i).ref)));
}

const pad = (b: Box): Box => ({ x: b.x - 0.6, y: b.y - 0.8, w: b.w + 1.2, h: b.h + 1.6 });

export async function docSummary(file: PdfFile): Promise<string> {
  const d = await loadPdf(file);
  return pagesWord(d.getPageCount());
}

/** Удобно для тестов и редактора: есть ли в документе форма */
export function hasForm(doc: PDFDocument): boolean {
  const f = doc.catalog.lookup(PDFName.of('AcroForm'));
  return f instanceof PDFDict && (f.lookup(PDFName.of('Fields')) as PDFArray | undefined)?.size?.() !== 0;
}

export const hexText = (s: string) => PDFHexString.fromText(s);
