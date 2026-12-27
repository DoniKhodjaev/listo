import { PDFDocument, type PDFImage } from '@cantoo/pdf-lib';
import { lang, locale, proper, t, texts } from '@/i18n';
import { env, UserError, type OpCtx, type OutFile, type PdfFile, type Raster } from '../env';
import { embedImage, FontBook, newPdf, placeForm, savePdf, sniffImage, textWidth, type PageForm } from '../doc';
import { spacesIn } from '../fonts';
import { Painter } from '../painter';
import { baseName, mm, paperSize } from '../pages';
import { writeOutline, type OutlineNode } from '../outline';
import { binarize, fromGray, toGray, whiten } from '../pixels';
import { embedBits } from '../ccitt';
import { jpegInfo, mendImage, pngDpi } from '../picture';
import { tiffPages, trust } from '../shot';
import { openZip, partsOf } from '../zip';
import { linkTo } from './decorate';
import { pdfOut } from './organize';

/* ------------------------------ Картинки → PDF ------------------------------ */

export interface ImagesToPdfOptions {
  paper: string; // 'fit' или название листа
  orientation: 'auto' | 'portrait' | 'landscape';
  margin: number;
  fit: 'contain' | 'cover';
  look: 'none' | 'clean' | 'gray' | 'bw';
  /** Сколько картинок на листе */
  perPage: number;
  separate: boolean;
  name?: string;
}

interface Pic {
  name: string;
  img: Pick<PDFImage, 'ref' | 'width' | 'height'>;
  /** Поворот из EXIF: четверти по часовой и отражение */
  turn: number;
  flip: boolean;
  w: number;
  h: number;
  dpi: number;
  /** Часть картинки пропала */
  torn: boolean;
}

/** look у самой картинки важнее общего: в одном документе бывают и цветные листы, и чёрно-белые */
export async function imagesToPdf(files: (PdfFile & { look?: ImagesToPdfOptions['look'] })[], o: ImagesToPdfOptions, ctx: OpCtx): Promise<OutFile[]> {
  if (!files.length) throw new UserError(t('Добавьте картинки'));
  if (o.separate) {
    const out: OutFile[] = [];
    for (const [i, f] of files.entries()) {
      ctx.progress(i / files.length, f.name);
      out.push(...(await imagesToPdf([f], { ...o, separate: false, name: `${baseName(f.name)}.pdf` }, { progress() {} })));
    }
    return out;
  }
  const doc = await newPdf();
  const pics: Pic[] = [];
  let lost = 0;
  for (const [i, f] of files.entries()) {
    ctx.progress((0.8 * i) / files.length, f.name);
    const r = await expand(doc, f, f.look ?? o.look);
    pics.push(...r.pics);
    lost += r.lost;
  }
  if (!pics.length) throw new UserError(lost ? t('Архив повреждён, и ни одной картинки прочитать не удалось. Скачайте или скопируйте его заново.') : t('В архиве не нашлось картинок'));
  const pad = mm(o.margin);
  const n = Math.max(1, o.perPage);
  for (let i = 0; i < pics.length; i += n) {
    const group = pics.slice(i, i + n);
    const first = group[0];
    let W: number;
    let H: number;
    if (o.paper === 'fit' && n === 1) {
      // Без надёжного разрешения считаем, что длинная сторона — как у листа А4
      const k = first.dpi ? 72 / first.dpi : mm(297) / Math.max(first.w, first.h);
      [W, H] = [first.w * k + pad * 2, first.h * k + pad * 2];
    } else {
      const wide = o.orientation === 'auto' ? (n === 2 ? first.w < first.h : first.w > first.h) : o.orientation === 'landscape';
      [W, H] = paperSize(o.paper === 'fit' ? 'A4' : o.paper, wide);
    }
    const cols = n === 1 ? 1 : W > H ? Math.ceil(Math.sqrt(n * 1.4)) : Math.floor(Math.sqrt(n)) || 1;
    const rows = Math.ceil(n / cols);
    const gap = n > 1 ? mm(5) : 0;
    const cw = (W - pad * 2 - gap * (cols - 1)) / cols;
    const ch = (H - pad * 2 - gap * (rows - 1)) / rows;
    const page = doc.addPage([W, H]);
    group.forEach((p, k) => {
      const x = pad + (k % cols) * (cw + gap);
      const y = pad + Math.floor(k / cols) * (ch + gap);
      const s = o.fit === 'cover' ? Math.max(cw / p.w, ch / p.h) : Math.min(cw / p.w, ch / p.h);
      const w = p.w * s;
      const h = p.h * s;
      const box = new Painter(doc, cw, ch);
      const turned = p.turn % 2 === 1;
      box.clipped(`M 0 0 L ${cw} 0 L ${cw} ${ch} L 0 ${ch} Z`, () => {
        const [iw, ih] = turned ? [h, w] : [w, h];
        box.rotated(p.turn * 90, cw / 2, ch / 2, () => {
          if (p.flip) box.save().raw(`-1 0 0 1 ${cw} 0 cm`);
          box.image(p.img, (cw - iw) / 2, (ch - ih) / 2, iw, ih);
          if (p.flip) box.restore();
        });
      });
      placeForm(page, box.toForm(), { x, y, w: cw, h: ch });
    });
  }
  const name = o.name ?? (files.length === 1 ? `${baseName(files[0].name)}.pdf` : t`${baseName(files[0].name)} + ещё ${files.length - 1}.pdf`);
  const torn = pics.filter((p) => p.torn).map((p) => p.name.split('/').pop());
  const warn = [
    lost ? t`не удалось прочитать картинок: ${lost}` : '',
    torn.length ? t`${torn.length > 1 ? t('картинки повреждены, часть каждой') : t('картинка повреждена, часть её')} пропала: ${torn.slice(0, 3).join(', ')}${torn.length > 3 ? t` и ещё ${torn.length - 3}` : ''}` : '',
  ].filter(Boolean).join('; ');
  return [{ ...pdfOut(name, await savePdf(doc)), warn: warn || undefined }];
}

/** Служебные файлы, которые система кладёт в архив сама */
const JUNK = /(?:^|\/)(?:__MACOSX\/|\._|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;

/** Достать из архива всё, что внутри: каждый файл сам по себе, без папок */
export async function unpack(file: PdfFile): Promise<OutFile[]> {
  const zip = openZip(file.bytes, (n) => !JUNK.test(n));
  const out = partsOf(zip).filter(([, b]) => b.length).map(([name, bytes]): OutFile => ({
    name: name.split(/[\\/]/).pop()!, bytes, mime: 'application/octet-stream', warn: zip.torn.includes(name) ? t('файл повреждён и прочитан не до конца') : undefined,
  }));
  if (!out.length) throw new UserError(zip.whole ? t`В «${file.name}» нет файлов` : t`«${file.name}» повреждён, и достать из него ничего не удалось. Скачайте или скопируйте его заново.`, 'broken');
  if (zip.lost.length) out[0].warn = [out[0].warn, t`не удалось достать файлов: ${zip.lost.length}`].filter(Boolean).join('; ');
  return out;
}

/** CBZ и ZIP раскрываем в страницы, TIFF — в кадры. Битая картинка внутри архива остальным не мешает. */
async function expand(doc: PDFDocument, f: PdfFile, look: ImagesToPdfOptions['look']): Promise<{ pics: Pic[]; lost: number }> {
  const b = f.bytes;
  const pics: Pic[] = [];
  if (b[0] === 0x50 && b[1] === 0x4b) {
    const zip = openZip(b, (n) => /\.(jpe?g|png|webp|gif|bmp|avif|tiff?|heic)$/i.test(n) && !JUNK.test(n));
    let lost = zip.lost.length;
    for (const [name, bytes] of partsOf(zip)) {
      try {
        const r = await expand(doc, { name, bytes }, look);
        // Картинка открылась, а контрольная сумма не сошлась: на глаз этого не видно, поэтому предупредим
        pics.push(...r.pics.map((x) => ({ ...x, torn: x.torn || zip.torn.includes(name) })));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        lost++;
      }
    }
    return { pics, lost };
  }
  const kind = sniffImage(b);
  if (!kind) throw new UserError(t`«${f.name}» не похож на картинку`);
  try {
    if (kind !== 'tiff') pics.push(await load(doc, { name: f.name, bytes: b }, look));
    else for (const r of await tiffPages(b)) pics.push(await load(doc, { name: f.name, ...r }, look));
  } catch (e) {
    if ((e as UserError).code !== 'broken') throw e;
    throw new UserError(t`«${f.name}» повреждён или записан непривычным способом. Откройте его в просмотрщике, сохраните копию и возьмите её.`, 'broken');
  }
  return { pics, lost: 0 };
}

async function load(doc: PDFDocument, s: { name: string; bytes?: Uint8Array; raster?: Raster; dpi?: number; torn?: boolean }, look: ImagesToPdfOptions['look']): Promise<Pic> {
  let raster = s.raster;
  let turn = 0;
  let flip = false;
  let dpi = s.dpi ?? 0;
  let torn = !!s.torn;
  if (s.bytes) {
    const bytes = mendImage(s.bytes);
    torn = bytes !== s.bytes;
    const kind = sniffImage(bytes);
    if (kind === 'jpg') {
      const e = jpegInfo(bytes);
      dpi = trust(e.dpi);
      ({ turn, flip } = EXIF[e.orientation] ?? EXIF[1]);
    } else if (kind === 'png') dpi = trust(pngDpi(bytes));
    if (look === 'none' && (kind === 'jpg' || kind === 'png' || kind === null)) return done(await embedImage(doc, bytes));
    raster = await env().decodeImage(bytes);
    // decodeImage сам поворачивает снимок по EXIF
    turn = 0;
    flip = false;
  }
  const r = raster!;
  const looked = look === 'clean' ? whiten(r) : look === 'gray' ? fromGray(toGray(r), r.width, r.height) : look === 'bw' ? binarize(r) : r;
  let opaque = true;
  for (let i = 3; i < looked.data.length && opaque; i += 4 * 97) if (looked.data[i] < 250) opaque = false;
  const img = look === 'bw' ? embedBits(doc, looked) : !opaque ? await doc.embedPng(await env().encodeImage(looked, 'image/png')) : await doc.embedJpg(await env().encodeImage(looked, 'image/jpeg', 0.9));
  return done(img);

  function done(img: Pic['img']): Pic {
    const odd = turn % 2 === 1;
    return { name: s.name, img, turn, flip, dpi, torn, w: odd ? img.height : img.width, h: odd ? img.width : img.height };
  }
}

const EXIF: Record<number, { turn: number; flip: boolean }> = {
  1: { turn: 0, flip: false }, 2: { turn: 0, flip: true }, 3: { turn: 2, flip: false }, 4: { turn: 2, flip: true },
  5: { turn: 3, flip: true }, 6: { turn: 1, flip: false }, 7: { turn: 1, flip: true }, 8: { turn: 3, flip: false },
};

/* ------------------------------ Готовая вёрстка → PDF ------------------------------ */

/** Страница, измеренная браузером: сюда приходят HTML, Markdown, книги и письма */
export type DisplayItem =
  /** w — ширина на экране. spread — строка выровнена по ширине: лишнее место уходит в пробелы. */
  | { t: 'text'; x: number; y: number; w: number; size: number; text: string; font: string; bold?: boolean; italic?: boolean; color: string; under?: boolean; strike?: boolean; spread?: boolean }
  | { t: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; line?: number; radius?: number; opacity?: number }
  | { t: 'image'; x: number; y: number; w: number; h: number; id: string }
  | { t: 'link'; x: number; y: number; w: number; h: number; url?: string; to?: { page: number } };

export interface DisplayDoc {
  pages: { width: number; height: number; items: DisplayItem[] }[];
  images: Record<string, Uint8Array>;
  title?: string;
  author?: string;
  outline?: OutlineNode[];
  attachments?: { name: string; bytes: Uint8Array; mime?: string }[];
  footer?: 'none' | 'numbers';
}

export async function renderDisplay(d: DisplayDoc, ctx: OpCtx): Promise<Uint8Array> {
  const doc = await newPdf();
  if (d.title) doc.setTitle(d.title, { showInWindowTitleBar: true });
  if (d.author) doc.setAuthor(d.author);
  const book = new FontBook(doc);
  const imgs = new Map<string, PDFImage>();
  const pages = d.pages.map((p) => doc.addPage([p.width, p.height]));
  for (const [i, p] of d.pages.entries()) {
    if (i % 10 === 0) ctx.progress(i / d.pages.length, t`Страница ${i + 1} из ${d.pages.length}`);
    const pen = new Painter(doc, p.width, p.height);
    for (const it of p.items) {
      if (it.t === 'rect') pen.rect(it.x, it.y, it.w, it.h, { fill: it.fill, stroke: it.stroke, lineWidth: it.line, radius: it.radius, opacity: it.opacity });
      else if (it.t === 'image') {
        const b = d.images[it.id];
        if (!b) continue;
        let img = imgs.get(it.id);
        if (!img) imgs.set(it.id, (img = await embedImage(doc, b)));
        pen.image(img, it.x, it.y, it.w, it.h);
      } else if (it.t === 'text') {
        const face = await book.cover(await book.face(it.font, { bold: it.bold, italic: it.italic }), it.text);
        const real = textWidth(face, it.text, it.size);
        const off = real > 0 && it.w > 0 && Math.abs(real - it.w) > 0.4 ? it.w - real : 0;
        const spaces = it.spread ? spacesIn(it.text) : 0;
        // Пробелы раздвигаем сколько нужно, а сжимаем чуть-чуть: дальше слова слипнутся
        const wordSpace = spaces && off / spaces > -it.size * 0.05 ? off / spaces : 0;
        const hscale = off && !wordSpace ? Math.min(1.4, Math.max(0.6, it.w / real)) : 1;
        pen.text(face, it.text, it.x, it.y, it.size, { color: it.color, hscale, wordSpace });
        if (it.under) pen.rect(it.x, it.y + it.size * 0.1, it.w, it.size * 0.055, { fill: it.color });
        if (it.strike) pen.rect(it.x, it.y - it.size * 0.3, it.w, it.size * 0.055, { fill: it.color });
      } else linkTo(doc, pages[i], it, it.to ? pages[Math.min(it.to.page, pages.length - 1)] : it.url ?? '');
    }
    if (d.footer === 'numbers') {
      const face = await book.face('arial');
      const t = String(i + 1);
      pen.text(face, t, (p.width - textWidth(face, t, 9)) / 2, p.height - 20, 9, { color: '#6b736f' });
    }
    if (!pen.empty) placeForm(pages[i], pen.toForm(), { x: 0, y: 0, w: p.width, h: p.height });
  }
  if (d.outline?.length) writeOutline(doc, d.outline);
  for (const a of d.attachments ?? []) await doc.attach(a.bytes, a.name, { mimeType: a.mime ?? 'application/octet-stream' });
  return savePdf(doc);
}

/* ------------------------------ Бумага ------------------------------ */

export type PaperKind = 'grid' | 'lines' | 'slant' | 'dots' | 'mm' | 'iso' | 'music' | 'cornell' | 'checklist' | 'calendar' | 'blank';

export interface PaperOptions {
  kind: PaperKind;
  paper: string;
  landscape: boolean;
  count: number;
  /** Шаг сетки, мм */
  step: number;
  margin: number;
  color: string;
  /** Для календаря: «2027» или «2027-03» */
  month?: string;
  /** С какого дня начинается неделя */
  week?: 'mon' | 'sun';
  title?: string;
}

export async function paper(o: PaperOptions): Promise<OutFile[]> {
  const doc = await newPdf();
  const [W, H] = paperSize(o.paper, o.landscape);
  const book = new FontBook(doc);
  const put = (form: PageForm) => placeForm(doc.addPage([W, H]), form, { x: 0, y: 0, w: W, h: H });
  const count = Math.min(500, Math.max(1, Math.floor(o.count)));
  if (o.kind === 'calendar') {
    const [y, m] = (o.month || String(new Date().getFullYear() + 1)).split('-').map(Number);
    if (!y || y < 1900 || y > 2200) throw new UserError(t('Укажите год и месяц, например 2027-03'));
    for (const k of m ? [m - 1] : Array.from({ length: 12 }, (_, i) => i)) put(await calendar(doc, book, W, H, y, k, o));
    return [pdfOut(t`Календарь ${m ? `${proper(MONTHS[m - 1])} ` : ''}${y}.pdf`, await savePdf(doc))];
  }
  const face = await book.face('arial');
  if (o.title) await book.cover(face, o.title);
  const p = new Painter(doc, W, H);
  const b = mm(o.margin);
  const s = mm(Math.max(1, o.step));
  const head = o.title ? mm(12) : 0;
  if (o.title) p.text(face, o.title, b, b + mm(6), 14, { color: '#1d2321' });
  const line = { stroke: o.color, lineWidth: 0.45, cap: 'butt' as const };
  const [x0, y0, x1, y1] = [b, b + head, W - b, H - b];
  const cols = Math.floor((x1 - x0) / s + 1e-6);
  const rows = Math.floor((y1 - y0) / s + 1e-6);
  if (o.kind === 'grid') {
    for (let i = 0; i <= cols; i++) p.line(x0 + i * s, y0, x0 + i * s, y0 + rows * s, line);
    for (let i = 0; i <= rows; i++) p.line(x0, y0 + i * s, x0 + cols * s, y0 + i * s, line);
  } else if (o.kind === 'lines' || o.kind === 'slant') {
    for (let i = 1; i <= rows; i++) p.line(x0, y0 + i * s, x1, y0 + i * s, line);
    if (o.kind === 'slant') {
      // Косая линейка первоклассника: узкая строка, широкий промежуток, наклон 65°
      for (let i = 1; i <= rows; i++) p.line(x0, y0 + i * s - s * 0.45, x1, y0 + i * s - s * 0.45, line);
      const dx = (y1 - y0) / Math.tan((65 * Math.PI) / 180);
      p.clipped(`M ${x0} ${y0} L ${x1} ${y0} L ${x1} ${y1} L ${x0} ${y1} Z`, () => {
        for (let x = x0 - dx; x < x1; x += mm(25)) p.line(x, y1, x + dx, y0, { ...line, opacity: 0.6 });
      });
    } else p.line(x0 + mm(18), y0 - head, x0 + mm(18), y1, { ...line, stroke: '#d6402b' });
  } else if (o.kind === 'dots') {
    p.fill(o.color);
    for (let i = 0; i <= cols; i++) for (let k = 0; k <= rows; k++) p.raw(`${(x0 + i * s - 0.5).toFixed(2)} ${(y0 + k * s - 0.5).toFixed(2)} 1 1 re`);
    p.raw('f');
  } else if (o.kind === 'mm') {
    const u = mm(1);
    const c = Math.floor((x1 - x0) / u / 10) * 10;
    const r = Math.floor((y1 - y0) / u / 10) * 10;
    const w = (i: number) => ({ ...line, lineWidth: i % 10 === 0 ? 0.6 : i % 5 === 0 ? 0.35 : 0.15 });
    for (let i = 0; i <= c; i++) p.line(x0 + i * u, y0, x0 + i * u, y0 + r * u, w(i));
    for (let i = 0; i <= r; i++) p.line(x0, y0 + i * u, x0 + c * u, y0 + i * u, w(i));
  } else if (o.kind === 'iso') {
    p.clipped(`M ${x0} ${y0} L ${x1} ${y0} L ${x1} ${y1} L ${x0} ${y1} Z`, () => {
      const run = (y1 - y0) / Math.tan(Math.PI / 6);
      const step = s / Math.sin(Math.PI / 6);
      for (let x = x0 - run; x < x1 + run; x += step) {
        p.line(x, y1, x + run, y0, line);
        p.line(x, y0, x + run, y1, line);
      }
      for (let x = x0; x <= x1; x += step / 2) p.line(x, y0, x, y1, line);
    });
  } else if (o.kind === 'music') {
    const gap = mm(2);
    for (let y = y0 + mm(4); y + gap * 4 <= y1; y += gap * 4 + mm(12)) for (let i = 0; i < 5; i++) p.line(x0, y + i * gap, x1, y + i * gap, line);
  } else if (o.kind === 'cornell') {
    const foot = y1 - (y1 - y0) * 0.18;
    const side = x0 + (x1 - x0) * 0.3;
    for (let y = y0 + s; y < foot; y += s) p.line(side, y, x1, y, line);
    for (let y = foot + s; y <= y1; y += s) p.line(x0, y, x1, y, line);
    p.line(side, y0, side, foot, { ...line, lineWidth: 1.1 });
    p.line(x0, foot, x1, foot, { ...line, lineWidth: 1.1 });
    p.text(face, t('Вопросы'), x0, y0 + 8, 8, { color: '#6b736f' });
    p.text(face, t('Записи'), side + 6, y0 + 8, 8, { color: '#6b736f' });
    p.text(face, t('Итог'), x0, foot + 10, 8, { color: '#6b736f' });
  } else if (o.kind === 'checklist') {
    const h = Math.max(s, mm(7));
    for (let y = y0 + h; y <= y1; y += h) {
      p.rect(x0, y - h * 0.62, h * 0.5, h * 0.5, { stroke: o.color, lineWidth: 0.8, radius: 1 });
      p.line(x0 + h, y - h * 0.12, x1, y - h * 0.12, line);
    }
  }
  const form = p.toForm();
  for (let i = 0; i < count; i++) put(form);
  const names: Record<string, string> = { grid: t('Клетка'), lines: t('Линейка'), slant: t('Косая линейка'), dots: t('Точки'), mm: t('Миллиметровка'), iso: t('Изометрия'), music: t('Нотный лист'), cornell: t('Корнелл'), checklist: t('Список дел'), blank: t('Пустой лист') };
  return [pdfOut(`${names[o.kind]} ${o.paper}.pdf`, await savePdf(doc))];
}

const MONTHS = texts(['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']);
/** Нерабочие праздники по статье 112 ТК РФ, для календаря на русском. Переносы каждый год утверждают отдельно, их здесь нет. */
const HOLIDAYS = new Set(['1-1', '1-2', '1-3', '1-4', '1-5', '1-6', '1-7', '1-8', '2-23', '3-8', '5-1', '5-9', '6-12', '11-4']);

async function calendar(doc: PDFDocument, book: FontBook, W: number, H: number, year: number, month: number, o: PaperOptions): Promise<PageForm> {
  const p = new Painter(doc, W, H);
  const face = await book.face('arial');
  const bold = await book.face('arial', { bold: true });
  const b = mm(o.margin);
  const sunday = o.week === 'sun';
  const first = (new Date(Date.UTC(year, month, 1)).getUTCDay() + (sunday ? 0 : 6)) % 7;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const rows = Math.ceil((first + days) / 7);
  const top = b + mm(24);
  const cw = (W - 2 * b) / 7;
  const ch = (H - b - top) / rows;
  p.text(bold, MONTHS[month], b, b + mm(11), 30, { color: '#1d2321' });
  p.text(face, String(year), W - b - textWidth(face, String(year), 30), b + mm(11), 30, { color: o.color });
  const week = [t('понедельник'), t('вторник'), t('среда'), t('четверг'), t('пятница'), t('суббота'), t('воскресенье')];
  // На узком листе день сокращаем так, как принято в языке: «пн», «Mo», «seg». 4 января 2027 года понедельник.
  if (cw <= 80) {
    const short = new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' });
    week.forEach((_, i) => { week[i] = short.format(Date.UTC(2027, 0, 4 + i)).replace(/\.$/, ''); });
  }
  if (sunday) week.unshift(week.pop()!);
  const off = sunday ? [0, 6] : [5, 6];
  week.forEach((d, i) => p.text(face, d, b + i * cw + 4, top - 6, 9, { color: off.includes(i) ? '#d6402b' : '#5b635f' }));
  for (let r = 0; r <= rows; r++) p.line(b, top + r * ch, W - b, top + r * ch, { stroke: o.color, lineWidth: 0.6, cap: 'butt' });
  for (let c = 0; c <= 7; c++) p.line(b + c * cw, top, b + c * cw, top + rows * ch, { stroke: o.color, lineWidth: 0.6, cap: 'butt' });
  for (let d = 1; d <= days; d++) {
    const i = first + d - 1;
    const red = off.includes(i % 7) || (lang() === 'ru' && HOLIDAYS.has(`${month + 1}-${d}`));
    p.text(bold, String(d), b + (i % 7) * cw + 5, top + Math.floor(i / 7) * ch + 19, 16, { color: red ? '#d6402b' : '#1d2321' });
  }
  return p.toForm();
}
