import { t } from '@/i18n';
import { newPdf, savePdf } from '../doc';
import { env, UserError, type OpCtx, type OutFile, type PdfFile, type Raster } from '../env';
import { baseName, humanSize } from '../pages';
import { withPdfium } from '../pdfium';
import { cropRaster, flipRaster, innerBounds, rotateRaster } from '../pixels';
import { bareJpeg, EXT, homeFormat, MIME, openShots, seeThrough, writeShot, writeTiff, type Format, type Shot, type WriteOptions } from '../shot';
import { watermark, type WatermarkOptions } from './decorate';

/** Правка самих картинок: фотографий, снимков экрана и сканов, без превращения в PDF */

const MAX_SIDE = 16000;
const size = (r: Raster) => `${r.width} × ${r.height}`;
const sum = (...x: (string | false | undefined)[]) => x.filter(Boolean).join('; ') || undefined;

/** Открыть, изменить каждую картинку и записать туда же, откуда взяли */
async function edit(file: PdfFile, change: (s: Shot) => Raster | Promise<Raster>, o: WriteOptions & { exif?: Uint8Array; keep?: boolean; note?: (r: Raster) => string } = {}): Promise<OutFile[]> {
  const shots = await openShots(file);
  const out: Raster[] = [];
  for (const s of shots) out.push(await change(s));
  const format = homeFormat(shots[0]);
  const bytes = format === 'tiff'
    ? writeTiff(out.map((raster, i) => ({ raster, dpi: shots[i].dpi })))
    : await writeShot(out[0], format, { quality: format === 'png' ? undefined : 0.95, dpi: shots[0].dpi, exif: o.keep ? shots[0].exif : undefined });
  return [{ ...named(file, format, bytes, shots[0]), note: o.note?.(out[0]) }];
}

function named(file: PdfFile, format: Format, bytes: Uint8Array, s: Shot, suffix = ''): OutFile {
  // Расширение .jpeg или .JPG менять незачем, если формат остался прежним
  const own = format === homeFormat(s) && s.kind !== 'heic' && s.kind !== 'avif' && s.kind !== 'gif' && s.kind !== 'bmp' && s.kind !== 'svg';
  const ext = own ? (/\.([^.]+)$/.exec(file.name)?.[1] ?? EXT[format]) : EXT[format];
  return { name: `${baseName(file.name)}${suffix}.${ext}`, bytes, mime: MIME[format], warn: sum(s.torn && t('картинка повреждена, часть её пропала'), s.moving && t('движение пропало: сохранён первый кадр')) };
}

/* ---------- Сжать ---------- */

export interface SqueezeOptions {
  by: 'quality' | 'size';
  /** 0..1 */
  quality: number;
  /** Наибольший размер файла в килобайтах */
  limit: number;
  /** Наибольшая сторона в точках, 0 — не менять */
  side: number;
  format: 'same' | 'jpeg' | 'webp';
  exif: boolean;
}

export async function squeezeImage(file: PdfFile, o: SqueezeOptions, ctx: OpCtx): Promise<OutFile[]> {
  const shots = await openShots(file);
  const out: OutFile[] = [];
  for (const [i, s] of shots.entries()) {
    const format = o.format === 'same' ? homeFormat(s) : o.format;
    const before = Math.round(file.bytes.length / shots.length);
    const small = o.side > 0 ? await within(s.raster, o.side) : s.raster;
    const write = (r: Raster, quality: number) => writeShot(r, format, { quality, dpi: s.dpi, exif: o.exif ? s.exif : undefined });
    const goal = o.limit * 1024;
    if (o.by === 'size' && !(goal > 0)) throw new UserError(t('Укажите, сколько килобайт должен занимать файл'), 'limit');
    // Уже сжатое второй раз только портится, поэтому отдаём прежние точки
    const asIs = (note: string) => out.push({ ...named(file, format, s.kind === 'jpg' && !o.exif ? bareJpeg(file.bytes) : file.bytes, s), note });
    const same = small === s.raster && shots.length === 1 && MIME[format] === MIME_OF[s.kind];
    if (same && o.by === 'size' && before <= goal) {
      asIs(t('уже меньше нужного размера'));
      continue;
    }
    const done = o.by === 'size' ? await fitInto(small, goal, format, write, (v) => ctx.progress((i + v) / shots.length)) : { bytes: await write(small, o.quality), raster: small };
    if (same && o.by === 'quality' && done.bytes.length >= before * 0.97) {
      asIs(t('уже сжата, меньше без потери качества не выходит'));
      continue;
    }
    const share = Math.round((1 - done.bytes.length / before) * 100);
    out.push({
      ...named(file, format, done.bytes, s, shots.length > 1 ? `-${i + 1}` : ''),
      note: sum(share > 0 ? t`${humanSize(before)} → ${humanSize(done.bytes.length)}, меньше на ${share}%` : `${humanSize(before)} → ${humanSize(done.bytes.length)}`, done.raster !== s.raster && t`в точках ${size(done.raster)}`),
    });
  }
  return out;
}

const MIME_OF: Partial<Record<Shot['kind'], string>> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', tiff: 'image/tiff' };

/** Сначала снижаем качество до того предела, где это ещё незаметно, и только потом уменьшаем саму картинку */
async function fitInto(from: Raster, goal: number, format: Format, write: (r: Raster, q: number) => Promise<Uint8Array>, step: (v: number) => void) {
  const steps = format === 'png' ? [1, 0.8, 0.6, 0.4] : format === 'tiff' ? [1] : [0.92, 0.86, 0.8, 0.74, 0.68, 0.62, 0.56];
  let raster = from;
  for (let round = 0; ; round++) {
    let lo = 0;
    let hi = steps.length - 1;
    let best: Uint8Array | undefined;
    const last = await write(raster, steps[hi]);
    step(0.3 + round * 0.1);
    if (last.length <= goal) {
      best = last;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const b = await write(raster, steps[mid]);
        if (b.length <= goal) {
          best = b;
          hi = mid;
        } else lo = mid + 1;
      }
      return { bytes: best, raster };
    }
    const k = Math.min(0.9, Math.sqrt(goal / last.length) * 0.97);
    const w = Math.round(raster.width * k);
    const h = Math.round(raster.height * k);
    if (Math.min(w, h) < 16 || round > 7) throw new UserError(t`В ${humanSize(goal)} эта картинка не помещается. Укажите размер побольше.`, 'limit');
    raster = await env().resizeImage(from, w, h);
  }
}

async function within(r: Raster, side: number): Promise<Raster> {
  const k = side / Math.max(r.width, r.height);
  return k >= 1 ? r : env().resizeImage(r, Math.max(1, Math.round(r.width * k)), Math.max(1, Math.round(r.height * k)));
}

/* ---------- Изменить размер ---------- */

export interface ScaleOptions {
  by: 'percent' | 'side' | 'exact';
  percent: number;
  side: number;
  w: number;
  h: number;
  fit: 'inside' | 'cover' | 'pad' | 'stretch';
  /** Растягивать ли картинки, которые меньше нужного */
  grow: boolean;
  exif: boolean;
}

export async function scaleImage(file: PdfFile, o: ScaleOptions): Promise<OutFile[]> {
  const bad = (v: number) => !(v >= 1 && v <= MAX_SIDE);
  if (o.by === 'side' ? bad(o.side) : o.by === 'exact' && (o.fit === 'inside' ? bad(o.w) && bad(o.h) : bad(o.w) || bad(o.h))) throw new UserError(t`Укажите размер от 1 до ${MAX_SIDE} точек`, 'size');
  let same = true;
  const files = await edit(file, async ({ raster: r }) => {
    const done = await scaled(r, o);
    same &&= done.width === r.width && done.height === r.height;
    return done;
  }, { keep: o.exif, note: size });
  return same ? [{ ...files[0], name: file.name, bytes: file.bytes, note: t`размер прежний: ${files[0].note}` }] : files;
}

async function scaled(r: Raster, o: ScaleOptions): Promise<Raster> {
  const to = async (w: number, h: number) => {
    const [W, H] = [w, h].map((v) => Math.min(MAX_SIDE, Math.max(1, Math.round(v))));
    return W === r.width && H === r.height ? r : env().resizeImage(r, W, H);
  };
  const by = (k: number) => to(r.width * k, r.height * k);
  if (o.by === 'percent') return by(o.percent / 100);
  const cap = (k: number) => (o.grow ? k : Math.min(1, k));
  if (o.by === 'side') return by(cap(o.side / Math.max(r.width, r.height)));
  if (o.fit === 'stretch') return to(o.w, o.h);
  const ks = [o.w / r.width, o.h / r.height].filter((k) => k > 0);
  if (o.fit === 'inside') return by(cap(Math.min(...ks)));
  if (o.fit === 'cover') {
    const k = Math.max(...ks);
    // Сначала вырезаем нужную часть, потом меняем размер: так не теряются лишние точки
    const [w, h] = [Math.min(r.width, Math.round(o.w / k)), Math.min(r.height, Math.round(o.h / k))];
    const part = cropRaster(r, Math.round((r.width - w) / 2), Math.round((r.height - h) / 2), w, h);
    return env().resizeImage(part, o.w, o.h);
  }
  const inner = await by(cap(Math.min(...ks)));
  const data = new Uint8ClampedArray(o.w * o.h * 4);
  if (!seeThrough(r)) data.fill(255);
  const [x, y] = [Math.max(0, (o.w - inner.width) >> 1), Math.max(0, (o.h - inner.height) >> 1)];
  const w = Math.min(inner.width, o.w - x);
  for (let k = 0; k < Math.min(inner.height, o.h - y); k++) data.set(inner.data.subarray(k * inner.width * 4, (k * inner.width + w) * 4), ((y + k) * o.w + x) * 4);
  return { width: o.w, height: o.h, data };
}

/* ---------- Обрезать, повернуть ---------- */

export interface Part { x: number; y: number; w: number; h: number }

const boxOf = (r: Raster, a: Part) => {
  const x = Math.min(r.width - 1, Math.max(0, Math.round(a.x * r.width)));
  const y = Math.min(r.height - 1, Math.max(0, Math.round(a.y * r.height)));
  return { x, y, w: Math.max(1, Math.min(r.width - x, Math.round(a.w * r.width))), h: Math.max(1, Math.min(r.height - y, Math.round(a.h * r.height))) };
};

/** ratio — ширина к высоте: рамку одной картинки кладут и на другие, а форма должна выйти одна и та же */
export async function cropImage(file: PdfFile, o: { mode: 'area' | 'trim'; area?: Part; ratio?: number }): Promise<OutFile[]> {
  return edit(file, ({ raster: r }) => {
    let { x, y, w, h } = o.mode === 'trim' ? innerBounds(r) : boxOf(r, o.area ?? { x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
    if (o.mode === 'area' && o.ratio) {
      const width = Math.max(1, Math.min(w, Math.round(h * o.ratio)));
      const height = Math.max(1, Math.min(h, Math.round(width / o.ratio)));
      [x, y, w, h] = [x + ((w - width) >> 1), y + ((h - height) >> 1), width, height];
    }
    return cropRaster(r, x, y, w, h);
  }, { note: size });
}

export async function turnImage(file: PdfFile, o: { turn: string; flip: 'none' | 'h' | 'v' }): Promise<OutFile[]> {
  const quarter = Number(o.turn) / 90;
  if (!quarter && o.flip === 'none') throw new UserError(t('Выберите поворот или отражение'));
  return edit(file, ({ raster }) => {
    const r = rotateRaster(raster, quarter);
    return o.flip === 'none' ? r : flipRaster(r, o.flip);
  });
}

/* ---------- Сменить формат ---------- */

export async function convertImage(file: PdfFile, o: { format: Format; quality: number; back: string }): Promise<OutFile[]> {
  const shots = await openShots(file);
  if (o.format === 'tiff') return [named(file, 'tiff', writeTiff(shots), shots[0])];
  const digits = String(shots.length).length;
  return Promise.all(shots.map(async (s, i) => {
    const bytes = await writeShot(s.raster, o.format, { quality: o.format === 'png' ? undefined : o.quality, back: o.back, dpi: s.dpi });
    return named(file, o.format, bytes, s, shots.length > 1 ? `-${String(i + 1).padStart(digits, '0')}` : '');
  }));
}

/* ---------- Скрыть часть ---------- */

export interface HideOptions {
  areas: Part[];
  look: 'fill' | 'blur' | 'pixels';
  /** Сколько клеток остаётся на короткой стороне: чем меньше, тем меньше видно */
  cells: number;
  color: string;
  round: boolean;
}

export async function hideInImage(file: PdfFile, o: HideOptions): Promise<OutFile[]> {
  if (!o.areas?.length) throw new UserError(t('Обведите на картинке то, что нужно скрыть'), 'areas');
  // Пометки камеры не переносим никогда: в них бывает уменьшенная копия снимка, где всё видно
  return edit(file, ({ raster: r }) => {
    const out: Raster = { ...r, data: new Uint8ClampedArray(r.data) };
    for (const a of o.areas) cover(out, boxOf(r, a), o);
    return out;
  }, { note: () => t`скрыто мест: ${o.areas.length}` });
}

function cover(r: Raster, b: Part, o: HideOptions): void {
  const fill = [1, 3, 5].map((i) => parseInt(o.color.slice(i, i + 2), 16));
  const cell = Math.max(1, Math.min(b.w, b.h) / Math.max(1, o.cells));
  const nx = Math.max(1, Math.round(b.w / cell));
  const ny = Math.max(1, Math.round(b.h / cell));
  // Дальше живут только средние цвета клеток: вернуть по ним исходное нельзя
  const mean = new Float64Array(nx * ny * 5);
  if (o.look !== 'fill') {
    for (let y = 0; y < b.h; y++) {
      const cy = Math.min(ny - 1, Math.floor((y * ny) / b.h));
      for (let x = 0; x < b.w; x++) {
        const m = (cy * nx + Math.min(nx - 1, Math.floor((x * nx) / b.w))) * 5;
        const i = ((b.y + y) * r.width + b.x + x) * 4;
        for (let k = 0; k < 4; k++) mean[m + k] += r.data[i + k];
        mean[m + 4]++;
      }
    }
    for (let m = 0; m < mean.length; m += 5) for (let k = 0; k < 4; k++) mean[m + k] /= mean[m + 4] || 1;
  }
  const at = (cx: number, cy: number, k: number) => mean[(Math.min(ny - 1, Math.max(0, cy)) * nx + Math.min(nx - 1, Math.max(0, cx))) * 5 + k];
  for (let y = 0; y < b.h; y++) {
    for (let x = 0; x < b.w; x++) {
      if (o.round && ((x + 0.5) / b.w - 0.5) ** 2 + ((y + 0.5) / b.h - 0.5) ** 2 > 0.25) continue;
      const i = ((b.y + y) * r.width + b.x + x) * 4;
      if (o.look === 'fill') {
        for (let k = 0; k < 3; k++) r.data[i + k] = fill[k];
        r.data[i + 3] = 255;
      } else if (o.look === 'pixels') {
        for (let k = 0; k < 4; k++) r.data[i + k] = at(Math.floor((x * nx) / b.w), Math.floor((y * ny) / b.h), k);
      } else {
        // Между серединами клеток цвет меняется плавно, и границ клеток не видно
        const fx = ((x + 0.5) * nx) / b.w - 0.5;
        const fy = ((y + 0.5) * ny) / b.h - 0.5;
        const [cx, cy] = [Math.floor(fx), Math.floor(fy)];
        const [u, v] = [ease(fx - cx), ease(fy - cy)];
        for (let k = 0; k < 4; k++) r.data[i + k] = (at(cx, cy, k) * (1 - u) + at(cx + 1, cy, k) * u) * (1 - v) + (at(cx, cy + 1, k) * (1 - u) + at(cx + 1, cy + 1, k) * u) * v;
      }
    }
  }
}

const ease = (v: number) => v * v * (3 - 2 * v);

/* ---------- Водяной знак ---------- */

/** Кладём знак тем же способом, что и на PDF: те же шрифты, наложения и сетка, только лист размером с картинку */
export async function markImage(file: PdfFile, o: WatermarkOptions): Promise<OutFile[]> {
  return edit(file, async ({ raster: r }) => {
    const doc = await newPdf();
    // Лист PDF не бывает шире 14 400 единиц
    const k = Math.min(1, 14000 / Math.max(r.width, r.height));
    const page = doc.addPage([r.width * k, r.height * k]);
    const img = await doc.embedPng(await env().encodeImage(r, 'image/png'));
    page.drawImage(img, { x: 0, y: 0, width: r.width * k, height: r.height * k });
    const [marked] = await watermark({ name: 'x.pdf', bytes: await savePdf(doc) }, { ...o, under: false, pages: '' });
    const out = await withPdfium({ name: 'x.pdf', bytes: marked.bytes }, (d) => d.render(0, 1 / k, { transparent: seeThrough(r) }));
    return out.width === r.width && out.height === r.height ? out : env().resizeImage(out, r.width, r.height);
  });
}

/* ---------- Показать ---------- */

export interface PictureView { bytes: Uint8Array; mime: string; width: number; height: number; count: number }

/** Что браузер покажет сам */
const SHOWN: Partial<Record<Shot['kind'], string>> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp' };

/**
 * Копия, которую умеет показать браузер: HEIC и TIFF сам он не откроет, а снимок в 50 мегапикселей рисует долго.
 * Без side отдаёт картинку в настоящем размере, по возможности сам файл.
 */
export async function viewImage(file: PdfFile, o: { side?: number }): Promise<PictureView> {
  const shots = await openShots(file);
  const [{ raster: r, kind, torn }] = shots;
  const own = SHOWN[kind];
  if (!o.side && own && !torn) return { bytes: file.bytes, mime: own, width: r.width, height: r.height, count: shots.length };
  const small = await within(r, o.side || 8000);
  const mime = seeThrough(small) ? 'image/png' : 'image/jpeg';
  return { bytes: await env().encodeImage(small, mime, 0.93), mime, width: r.width, height: r.height, count: shots.length };
}
