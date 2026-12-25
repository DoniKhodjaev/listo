import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { t } from '@/i18n';
import { env, UserError, type OpCtx, type OutFile, type PdfFile, type Raster } from '../env';
import { bitsStream } from '../ccitt';
import { flawed, flaws, loadPdf, savePdf, sound } from '../doc';
import { withPdfium } from '../pdfium';
import { packing, runQpdf } from '../qpdf';
import { humanSize } from '../pages';
import { textMask } from '../pixels';
import { pdfOut, plain } from './organize';
import { dropPieceInfo } from './request';

export interface CompressOptions {
  level: 'light' | 'medium' | 'strong' | 'custom' | 'target';
  dpi?: number;
  quality?: number;
  gray?: boolean;
  /** Сканы: текст хранить отдельно резким чёрным слоем, фон — мелкой картинкой */
  scans?: boolean;
  targetMb?: number;
}

const PRESETS = {
  light: { dpi: 200, quality: 0.82 },
  medium: { dpi: 150, quality: 0.7 },
  strong: { dpi: 100, quality: 0.5 },
};

export async function compress(file: PdfFile, o: CompressOptions, ctx: OpCtx): Promise<OutFile[]> {
  const src = await plain(file);
  const before = file.bytes.length;
  const done = (bytes: Uint8Array, extra = '') => {
    if (bytes.length >= before * 0.985) return [pdfOut(file.name, src === file.bytes ? file.bytes : src, t('уже сжат, меньше без потери качества не сделать'))];
    const share = Math.round((1 - bytes.length / before) * 100);
    return [pdfOut(file.name, bytes, t`${humanSize(before)} → ${humanSize(bytes.length)}, меньше на ${share}%${extra}`)];
  };
  if (o.level !== 'target') {
    const p = o.level === 'custom' ? { dpi: o.dpi ?? 150, quality: o.quality ?? 0.7 } : PRESETS[o.level];
    return done(await squeeze(file.name, src, { ...p, gray: !!o.gray, scans: !!o.scans }, ctx));
  }

  const goal = (o.targetMb ?? 5) * 1024 * 1024;
  if (before <= goal) return [pdfOut(file.name, src, t('уже меньше нужного размера'))];
  const steps = [{ dpi: 200, quality: 0.8 }, { dpi: 150, quality: 0.68 }, { dpi: 120, quality: 0.55 }, { dpi: 96, quality: 0.45 }, { dpi: 72, quality: 0.35 }];
  let best = src;
  for (const [i, s] of steps.entries()) {
    const r = await squeeze(file.name, src, { ...s, gray: !!o.gray, scans: !!o.scans }, { progress: (d, l) => ctx.progress((i + d) / (steps.length + 1), l) });
    if (r.length < best.length) best = r;
    if (r.length <= goal) return done(r, t`, картинки ${s.dpi} dpi`);
  }
  // Осталась одна векторная графика или шрифты: дальше поможет только картинка целиком
  const { rasterize } = await import('./decorate');
  for (const [dpi, quality] of [[130, 0.6], [100, 0.5], [80, 0.4]]) {
    const [r] = await rasterize({ name: file.name, bytes: src }, { dpi, quality, look: o.gray ? 'gray' : 'color', keepText: true }, ctx);
    if (r.bytes.length < best.length) best = r.bytes;
    if (r.bytes.length <= goal) return done(r.bytes, t`, страницы картинками ${dpi} dpi`);
  }
  const r = done(best);
  r[0].note = t`до ${humanSize(goal)} не ужать без потери читаемости: ${humanSize(best.length)}`;
  return r;
}

interface Squeeze {
  dpi: number;
  quality: number;
  gray: boolean;
  scans: boolean;
}

const N = (k: string) => PDFName.of(k);
const numOf = (d: PDFDict, k: string) => {
  const v = d.lookup(N(k));
  return v instanceof PDFNumber ? v.asNumber() : 0;
};

async function squeeze(name: string, bytes: Uint8Array, o: Squeeze, ctx: OpCtx): Promise<Uint8Array> {
  const doc = await loadPdf({ name, bytes });
  // Какая реальная плотность у каждой картинки на странице
  const shown = new Map<string, { dpi: number; page: number }>();
  let biggest = 0;
  await withPdfium({ name, bytes }, (d) => {
    for (let i = 0; i < d.pageCount; i++) {
      const pg = d.page(i);
      biggest = Math.max(biggest, pg.width, pg.height);
      for (const m of d.images(i)) {
        const dpi = Math.sqrt((m.width * m.height) / Math.max(1, m.box.w * m.box.h)) * 72;
        const share = (m.box.w * m.box.h) / (pg.width * pg.height);
        const key = `${m.width}x${m.height}`;
        const old = shown.get(key);
        if (!old || dpi < old.dpi) shown.set(key, { dpi, page: share });
      }
    }
  });
  const images = [...doc.context.enumerateIndirectObjects()].filter((e): e is [PDFRef, PDFRawStream] => e[1] instanceof PDFRawStream && String(e[1].dict.lookup(N('Subtype'))) === '/Image');
  const masks = new Set(images.map(([, s]) => s.dict.get(N('SMask'))).filter((r): r is PDFRef => r instanceof PDFRef).map(String));
  for (const [i, [ref, s]] of images.entries()) {
    if (i % 3 === 0) ctx.progress((0.85 * i) / images.length, t`Картинка ${i + 1} из ${images.length}`);
    const w = numOf(s.dict, 'Width');
    const h = numOf(s.dict, 'Height');
    if (w * h < 4000) continue;
    const info = shown.get(`${w}x${h}`) ?? { dpi: (Math.max(w, h) / (biggest || 842)) * 72, page: 0 };
    try {
      await shrinkImage(doc, ref, s, w, h, info, o, masks.has(String(ref)));
    } catch {
      /* необычная картинка остаётся как есть */
    }
  }
  for (const p of doc.getPages()) for (const k of ['Thumb', 'PieceInfo']) p.node.delete(N(k));
  dropPieceInfo(doc);
  dedupe(doc);
  ctx.progress(0.9, t('Упаковываю'));
  const saved = await savePdf(doc);
  const q = await runQpdf([saved], [packing(saved), '--recompress-flate', '--compression-level=9', '--remove-unreferenced-resources=yes', '{0}', '{out}']);
  return q.out && q.out.length < saved.length ? q.out : saved;
}

async function shrinkImage(doc: PDFDocument, ref: PDFRef, s: PDFRawStream, w: number, h: number, info: { dpi: number; page: number }, o: Squeeze, isMask: boolean): Promise<void> {
  const { dict } = s;
  if (String(dict.lookup(N('ImageMask'))) === 'true' || dict.has(N('Decode'))) return;
  const src = await pixelsOf(s, w, h);
  if (!src) return;
  const size = s.contents.length;
  const keep = info.dpi > o.dpi * 1.2 ? o.dpi / info.dpi : 1;
  const W = Math.max(8, Math.round(w * keep));
  const H = Math.max(8, Math.round(h * keep));

  if (isMask) {
    // Маска прозрачности обязана быть серой и без потерь
    if (keep === 1) return;
    const r = await env().resizeImage(src.raster, W, H);
    const g = new Uint8Array(W * H);
    for (let i = 0; i < g.length; i++) g[i] = r.data[i * 4];
    replace(doc, ref, dict, g, { Width: W, Height: H, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }, true, size);
    return;
  }

  if (o.scans && info.page > 0.7 && w * h > 900_000 && !dict.has(N('SMask')) && !dict.has(N('Mask'))) {
    const layered = await layers(doc, src.raster, info.dpi, o);
    if (layered && layered.size < size * 0.9) {
      doc.context.assign(ref, layered.form);
      return;
    }
  }
  let r = keep < 1 ? await env().resizeImage(src.raster, W, H) : src.raster;
  if (o.gray) r = grayed(r);
  const jpeg = await env().encodeImage(r, 'image/jpeg', o.quality);
  replace(doc, ref, dict, jpeg, { Width: W, Height: H, ColorSpace: !o.gray && src.space && src.channels === 3 ? src.space : 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' }, false, size);
}

function replace(doc: PDFDocument, ref: PDFRef, old: PDFDict, bytes: Uint8Array, dict: Record<string, unknown>, flate: boolean, size: number): void {
  const { context } = doc;
  const base = { Type: 'XObject', Subtype: 'Image', ...dict } as never;
  const next = flate ? context.flateStream(bytes, base) : context.stream(bytes, base);
  if ((next as PDFRawStream).contents.length > size * 0.92) return;
  for (const k of ['SMask', 'Mask', 'Intent', 'SMaskInData', 'OC']) {
    const v = old.get(N(k));
    if (v) next.dict.set(N(k), v);
  }
  context.assign(ref, next);
}

function grayed(r: Raster): Raster {
  const data = new Uint8ClampedArray(r.data);
  for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  return { ...r, data };
}

/** Распаковать картинку, если её формат нам по силам */
async function pixelsOf(s: PDFRawStream, w: number, h: number): Promise<{ raster: Raster; channels: 1 | 3; space?: PDFObject } | null> {
  const { dict } = s;
  let filter = dict.lookup(N('Filter'));
  if (filter instanceof PDFArray) {
    if (filter.size() !== 1) return null;
    filter = filter.lookup(0);
  }
  const f = String(filter ?? '');
  const space = dict.lookup(N('ColorSpace'));
  const cs = spaceOf(space);
  if (!cs) return null;
  if (f === '/DCTDecode') {
    if (cs.kind === 'indexed') return null;
    const raster = await env().decodeImage(bareJpeg(s.contents));
    if (raster.width !== w || raster.height !== h) return null;
    return { raster, channels: cs.channels, space: cs.channels === 3 ? dict.get(N('ColorSpace')) : undefined };
  }
  if (f !== '/FlateDecode' && f !== '/LZWDecode' && f !== '/RunLengthDecode' && f !== '') return null;
  if (numOf(dict, 'BitsPerComponent') !== 8) return null;
  const raw = f ? decodePDFRawStream(s).decode() : s.contents;
  const ch = cs.kind === 'indexed' ? 1 : cs.channels;
  if (raw.length < w * h * ch) return null;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, p = 0, q = 0; i < w * h; i++, p += 4, q += ch) {
    if (cs.kind === 'indexed') {
      const k = raw[q] * cs.channels;
      data[p] = cs.table[k];
      data[p + 1] = cs.table[cs.channels === 3 ? k + 1 : k];
      data[p + 2] = cs.table[cs.channels === 3 ? k + 2 : k];
    } else {
      data[p] = raw[q];
      data[p + 1] = raw[ch === 3 ? q + 1 : q];
      data[p + 2] = raw[ch === 3 ? q + 2 : q];
    }
    data[p + 3] = 255;
  }
  return { raster: { width: w, height: h, data }, channels: cs.channels, space: cs.kind === 'plain' && ch === 3 ? dict.get(N('ColorSpace')) : undefined };
}

type Space = { kind: 'plain'; channels: 1 | 3 } | { kind: 'indexed'; channels: 1 | 3; table: Uint8Array };

function spaceOf(v: PDFObject | undefined): Space | null {
  const s = String(v);
  if (s === '/DeviceRGB' || s === '/RGB') return { kind: 'plain', channels: 3 };
  if (s === '/DeviceGray' || s === '/G') return { kind: 'plain', channels: 1 };
  if (!(v instanceof PDFArray)) return null;
  const head = String(v.lookup(0));
  if (head === '/CalRGB') return { kind: 'plain', channels: 3 };
  if (head === '/CalGray') return { kind: 'plain', channels: 1 };
  if (head === '/ICCBased') {
    const icc = v.lookup(1);
    const n = icc instanceof PDFStream ? numOf(icc.dict, 'N') : 0;
    return n === 3 || n === 1 ? { kind: 'plain', channels: n } : null;
  }
  if (head === '/Indexed' || head === '/I') {
    const base = spaceOf(v.lookup(1));
    if (!base || base.kind !== 'plain') return null;
    const t = v.lookup(3);
    const table = t instanceof PDFRawStream ? decodePDFRawStream(t).decode() : t instanceof PDFString || t instanceof PDFHexString ? t.asBytes() : null;
    return table ? { kind: 'indexed', channels: base.channels, table } : null;
  }
  return null;
}

/** PDF не смотрит на EXIF и профиль внутри JPEG, а браузер смотрит. Убираем их, чтобы цвета и поворот не поплыли. */
function bareJpeg(b: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const m = b[i + 1];
    if (m === 0xda) break;
    const len = (b[i + 2] << 8) | b[i + 3];
    if (m !== 0xe1 && m !== 0xe2) out.push(b.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  out.push(b.subarray(i));
  const r = new Uint8Array(out.reduce((s, x) => s + x.length, 0));
  let p = 0;
  for (const x of out) {
    r.set(x, p);
    p += x.length;
  }
  return r;
}

/**
 * Скан из трёх слоёв: мелкий размытый фон, грубый цвет букв и резкая маска букв без потерь.
 * Текст остаётся чётким, а весит страница в несколько раз меньше.
 */
async function layers(doc: PDFDocument, r: Raster, dpi: number, o: Squeeze): Promise<{ form: PDFStream; size: number } | null> {
  const k = Math.min(1, 300 / dpi);
  const full = k < 0.95 ? await env().resizeImage(r, Math.round(r.width * k), Math.round(r.height * k)) : r;
  const m = textMask(full);
  if (!m) return null; // фотография, а не документ
  const { width, height } = full;
  const small = async (src: Raster, at: number, q: number) => {
    const t = await env().resizeImage(src, Math.max(8, Math.round((width * at) / (dpi * k))), Math.max(8, Math.round((height * at) / (dpi * k))));
    return { t, jpg: await env().encodeImage(o.gray ? grayed(t) : t, 'image/jpeg', q) };
  };
  const back = await small(m.background, Math.min(100, o.dpi * 0.6), Math.min(0.6, o.quality));
  const ink = await small(m.ink, 25, 0.5);
  const { context } = doc;
  const jpg = (x: typeof back, extra: object) => context.register(context.stream(x.jpg, { Type: 'XObject', Subtype: 'Image', Width: x.t.width, Height: x.t.height, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode', ...extra } as never));
  const maskRef = bitsStream(doc, m.mask, width, height, true);
  const a = jpg(back, {});
  const b = jpg(ink, { Mask: maskRef });
  // Картинка занимает единичный квадрат, поэтому форма с тем же квадратом встаёт ровно на её место
  const form = context.stream('q /B Do Q q /I Do Q', {
    Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: [0, 0, 1, 1], Resources: { XObject: { B: a, I: b } },
  } as never);
  const size = back.jpg.length + ink.jpg.length + (context.lookup(maskRef) as PDFRawStream).contents.length;
  return { form, size };
}

/** Одинаковые шрифты и картинки оставляем в одном экземпляре: частая беда склеенных файлов */
export function dedupe(doc: PDFDocument): number {
  const { context } = doc;
  let total = 0;
  for (let pass = 0; pass < 4; pass++) {
    const seen = new Map<string, PDFRef>();
    const swap = new Map<string, PDFRef>();
    for (const [ref, obj] of context.enumerateIndirectObjects()) {
      let key = '';
      if (obj instanceof PDFRawStream) {
        if (obj.contents.length < 200) continue;
        key = `${obj.dict}|${obj.contents.length}|${hash(obj.contents)}`;
      } else if (pass > 0 && obj instanceof PDFDict && /^\/(Font|FontDescriptor)$/.test(String(obj.get(N('Type'))))) key = String(obj);
      else continue;
      const first = seen.get(key);
      if (first) swap.set(String(ref), first);
      else seen.set(key, ref);
    }
    if (!swap.size) {
      if (pass) break;
      continue;
    }
    total += swap.size;
    for (const [, obj] of context.enumerateIndirectObjects()) rewire(obj, swap, 0);
    for (const k of swap.keys()) {
      const [n, g] = k.split(' ').map(Number);
      context.delete(PDFRef.of(n, g));
    }
  }
  return total;
}

function rewire(obj: PDFObject, swap: Map<string, PDFRef>, depth: number): void {
  if (depth > 40) return;
  const d = obj instanceof PDFStream ? obj.dict : obj;
  if (d instanceof PDFDict) {
    for (const [k, v] of d.entries()) {
      if (v instanceof PDFRef) {
        const to = swap.get(String(v));
        if (to) d.set(k, to);
      } else rewire(v, swap, depth + 1);
    }
  } else if (d instanceof PDFArray) {
    for (let i = 0; i < d.size(); i++) {
      const v = d.get(i);
      if (v instanceof PDFRef) {
        const to = swap.get(String(v));
        if (to) d.set(i, to);
      } else rewire(v, swap, depth + 1);
    }
  }
}

function hash(b: Uint8Array): string {
  let a = 0x811c9dc5;
  let c = 0x1b873593;
  for (let i = 0; i < b.length; i++) {
    a = Math.imul(a ^ b[i], 0x01000193);
    c = Math.imul(c + b[i], 0x85ebca6b) ^ (c >>> 13);
  }
  return (a >>> 0).toString(36) + (c >>> 0).toString(36);
}

/* ------------------------------ Ремонт ------------------------------ */

export async function repair(file: PdfFile): Promise<OutFile[]> {
  const src = await plain(file);
  // Сначала смысл: qpdf правит только запись и молча выбрасывает потерянные листы
  const doc = await loadPdf({ name: file.name, bytes: src }).catch(() => null);
  if (doc && flawed(doc)) {
    const { fixed, lost } = flaws(doc);
    const bytes = await savePdf(doc);
    const warn = lost ? t`потеряно страниц: ${lost}, на их месте пустые листы` : undefined;
    if (await countPages(bytes)) return [{ ...pdfOut(file.name, bytes, t`починен, исправлено ошибок: ${fixed || 1}`), warn }];
  }
  const q = await runQpdf([src], [packing(src), '{0}', '{out}']).catch(() => null);
  if (q?.code === 0) {
    const pages = await countPages(q.out!);
    if (pages) return [pdfOut(file.name, q.out!, t('повреждений нет, файл переписан начисто'))];
  }
  if (q?.out && (await countPages(q.out))) {
    const problems = new Set(q.log.split('\n').filter((l) => /WARNING|error/i.test(l)).map((l) => l.replace(/^WARNING:\s*/, '').replace(/\/in\d+_\d+\.pdf\s*(?:\([^)]*\))?:?\s*/g, '')));
    return [pdfOut(file.name, q.out, t`починен, исправлено ошибок: ${problems.size || 1}`)];
  }
  // Нет даже оглавления файла: собираем документ заново из найденных объектов
  const bytes = doc && (await savePdf(doc).catch(() => null));
  if (bytes && (await countPages(bytes))) return [pdfOut(file.name, bytes, t('восстановлен из уцелевших частей'))];
  throw new UserError(t`«${file.name}» восстановить не удалось: внутри не осталось страниц`, 'broken');
}

async function countPages(b: Uint8Array): Promise<number> {
  // Мало узнать число страниц: каждая должна открываться
  return withPdfium({ name: 'x', bytes: b }, (d) => d.pages().length).catch(() => 0);
}

/** Быстрый просмотр в браузере: первая страница открывается, пока остальные ещё качаются */
export async function linearize(file: PdfFile): Promise<OutFile[]> {
  const src = await sound(file);
  const r = await runQpdf([src], ['--linearize', packing(src), '{0}', '{out}']);
  if (!r.out) throw new UserError(t`Не удалось обработать «${file.name}»`, 'broken');
  return [pdfOut(file.name, r.out)];
}
