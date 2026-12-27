import { zlibSync } from 'fflate';
import { t } from '@/i18n';
import { env, UserError, type PdfFile, type Raster } from './env';
import { sniffImage } from './light';
import { chunk, jpegInfo, joined, mendImage, pngDpi } from './picture';

/** Картинка как точки: открыть любую поддерживаемую и записать туда, где её примут */

export type Kind = NonNullable<ReturnType<typeof sniffImage>>;
export type Format = 'jpeg' | 'png' | 'webp' | 'tiff';

export interface Shot {
  raster: Raster;
  kind: Kind;
  dpi: number;
  /** Файл оборван: часть снимка пропала */
  torn: boolean;
  /** В файле было движение, а остался первый кадр */
  moving: boolean;
  /** Пометки камеры: дата, место, модель */
  exif?: Uint8Array;
}

export const MIME: Record<Format, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', tiff: 'image/tiff' };
export const EXT: Record<Format, string> = { jpeg: 'jpg', png: 'png', webp: 'webp', tiff: 'tif' };

export async function openShots(f: PdfFile): Promise<Shot[]> {
  const b = f.bytes;
  if (b[0] === 0x50 && b[1] === 0x4b) throw new UserError(t`«${f.name}» это архив с картинками. Распакуйте его: в меню файла есть «Распаковать на стол».`, 'archive');
  const kind = sniffImage(b);
  if (!kind) throw new UserError(t`«${f.name}» не похож на картинку`);
  try {
    if (kind === 'tiff') return (await tiffPages(b)).map((p) => ({ ...p, kind, moving: false }));
    const whole = mendImage(b);
    const raster = await env().decodeImage(whole);
    return [{ raster, kind, torn: whole !== b, moving: moves(b, kind), dpi: kind === 'jpg' ? jpegInfo(b).dpi : kind === 'png' ? pngDpi(b) : 0, exif: kind === 'jpg' ? exifOf(b) : undefined }];
  } catch (e) {
    if ((e as UserError).code !== 'broken') throw e;
    throw new UserError(t`«${f.name}» повреждён или записан непривычным способом. Откройте его в просмотрщике, сохраните копию в JPG или PNG и добавьте её.`, 'broken');
  }
}

/** Есть ли в файле больше одного кадра */
function moves(b: Uint8Array, kind: Kind): boolean {
  const has = (word: string, from: number, to: number) => {
    const codes = [...word].map((c) => c.charCodeAt(0));
    for (let i = b.indexOf(codes[0], from); i >= 0 && i < to; i = b.indexOf(codes[0], i + 1)) if (codes.every((c, k) => b[i + k] === c)) return true;
    return false;
  };
  if (kind === 'webp') return has('VP8X', 12, 13) && (b[20] & 2) > 0;
  if (kind === 'png') return has('acTL', 8, 400);
  return kind === 'gif' && has('NETSCAPE2.0', 13, 2000);
}

/** 72 и 96 точек камеры пишут «для галочки», верим только настоящему разрешению сканера */
export const trust = (dpi: number) => (dpi >= 140 && dpi <= 2400 ? dpi : 0);

export async function tiffPages(b: Uint8Array): Promise<{ raster: Raster; dpi: number; torn: boolean }[]> {
  const UTIF = (await import('utif2')).default ?? (await import('utif2'));
  const buf = b.slice().buffer;
  const tried = <T,>(f: () => T): T => {
    try {
      return f();
    } catch (e) {
      throw new UserError(t`TIFF не читается: ${(e as Error).message}`, 'broken');
    }
  };
  const ifds = tried(() => UTIF.decode(buf));
  const out: { raster: Raster; dpi: number; torn: boolean }[] = [];
  for (const ifd of ifds) {
    if (!ifd.t256) continue; // служебный блок без картинки
    tried(() => UTIF.decodeImage(buf, ifd));
    if (!ifd.width || !ifd.height) continue;
    const rgba = tried(() => UTIF.toRGBA8(ifd));
    // Дробь: числитель и знаменатель
    const [num, den] = [(ifd.t282 as (number | [number, number])[] | undefined)?.[0] ?? 0].flat();
    const res = num / (den || 1);
    const unit = Number((ifd.t296 as number[] | undefined)?.[0] ?? 2);
    // Полосы или плитки картинки: где начинается каждая и сколько занимает
    const [from, size] = (ifd.t273 ? [ifd.t273, ifd.t279] : [ifd.t324, ifd.t325]) as (number[] | undefined)[];
    out.push({ raster: { width: ifd.width, height: ifd.height, data: new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength) }, dpi: trust(unit === 3 ? res * 2.54 : res), torn: !!from?.some((at, i) => at + (size?.[i] ?? 0) > b.length) });
  }
  if (!out.length) throw new UserError(t('В TIFF нет картинок, которые удаётся прочитать'));
  return out;
}

/* ---------- Пометки внутри файла ---------- */

/** Кусок JPEG, где камера записала дату, место и модель. Снимок мы открываем уже повёрнутым, поэтому прежний поворот в копии сбрасываем. */
export function exifOf(b: Uint8Array): Uint8Array | undefined {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 2; i + 10 < b.length && b[i] === 0xff && b[i + 1] !== 0xda;) {
    const len = v.getUint16(i + 2);
    if (b[i + 1] === 0xe1 && String.fromCharCode(...b.subarray(i + 4, i + 8)) === 'Exif' && i + 2 + len <= b.length) {
      const out = b.slice(i, i + 2 + len);
      try {
        const d = new DataView(out.buffer);
        const le = out[10] === 0x49;
        const at = 10 + d.getUint32(14, le);
        for (let k = 0; k < d.getUint16(at, le); k++) if (d.getUint16(at + 2 + k * 12, le) === 0x112) d.setUint16(at + 10 + k * 12, 1, le);
      } catch {
        return undefined;
      }
      return out;
    }
    i += 2 + len;
  }
  return undefined;
}

/** Без пометок камеры, но с прежним поворотом и цветовым профилем. Точки остаются нетронутыми. */
export function bareJpeg(b: Uint8Array): Uint8Array {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const { orientation } = jpegInfo(b);
  const parts = [b.subarray(0, 2)];
  let i = 2;
  let turn = orientation > 1;
  while (i + 4 < b.length && b[i] === 0xff && b[i + 1] !== 0xda) {
    const len = v.getUint16(i + 2);
    const m = b[i + 1];
    // APP0 (плотность), APP2 (профиль) и APP14 (цвета Adobe) влияют на вид, остальные пометки нет
    const extra = (m >= 0xe1 && m <= 0xef && m !== 0xe2 && m !== 0xee) || m === 0xfe;
    if (!extra) {
      if (turn && m !== 0xe0) {
        parts.push(turned(orientation));
        turn = false;
      }
      parts.push(b.subarray(i, i + 2 + len));
    }
    i += 2 + len;
  }
  return joined([...parts, b.subarray(i)]);
}

/** Самый короткий EXIF: в нём только поворот */
const turned = (n: number) => Uint8Array.of(0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, n, 0, 0, 0, 0, 0, 0);

function dressJpeg(b: Uint8Array, dpi: number, exif?: Uint8Array): Uint8Array {
  const jfif = b[2] === 0xff && b[3] === 0xe0;
  const out = b.slice();
  if (jfif && dpi) {
    const v = new DataView(out.buffer);
    out[13] = 1;
    v.setUint16(14, Math.round(dpi));
    v.setUint16(16, Math.round(dpi));
  }
  if (!exif) return out;
  const at = jfif ? 4 + new DataView(b.buffer, b.byteOffset).getUint16(4) : 2;
  return joined([out.subarray(0, at), exif, out.subarray(at)]);
}

function dressPng(b: Uint8Array, dpi: number): Uint8Array {
  if (!dpi || pngDpi(b)) return b;
  const d = new DataView(new ArrayBuffer(9));
  d.setUint32(0, Math.round(dpi / 0.0254));
  d.setUint32(4, Math.round(dpi / 0.0254));
  d.setUint8(8, 1);
  return joined([b.subarray(0, 33), chunk('pHYs', new Uint8Array(d.buffer)), b.subarray(33)]);
}

/** Вписать разрешение в готовую картинку: по нему PDF и принтер узнают её настоящий размер */
export const withDpi = (b: Uint8Array, dpi: number): Uint8Array => (b[0] === 0xff ? dressJpeg(b, dpi) : dressPng(b, dpi));

/* ---------- Запись ---------- */

export function seeThrough({ data }: Raster): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

/** JPEG не знает прозрачности: под прозрачное кладём цвет */
export function onColor(r: Raster, color = '#ffffff'): Raster {
  if (!seeThrough(r)) return r;
  const c = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const data = new Uint8ClampedArray(r.data);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 255) continue;
    for (let k = 0; k < 3; k++) data[i + k] = (data[i + k] * a + c[k] * (255 - a)) / 255;
    data[i + 3] = 255;
  }
  return { ...r, data };
}

/** Куда записать, если просят «как было». HEIC, AVIF, GIF, BMP и SVG программа только читает. */
export function homeFormat(s: Shot): Format {
  if (s.kind === 'jpg') return 'jpeg';
  if (s.kind === 'png' || s.kind === 'webp' || s.kind === 'tiff') return s.kind;
  return (s.kind === 'heic' || s.kind === 'avif') && !seeThrough(s.raster) ? 'jpeg' : 'png';
}

export interface WriteOptions {
  /** 0..1; у PNG всё, что меньше единицы, означает палитру вместо полных цветов */
  quality?: number;
  dpi?: number;
  exif?: Uint8Array;
  back?: string;
}

export async function writeShot(r: Raster, format: Format, o: WriteOptions = {}): Promise<Uint8Array> {
  const q = o.quality ?? 0.92;
  if (format === 'jpeg') return dressJpeg(await env().encodeJpeg(onColor(r, o.back), Math.round(q * 100)), o.dpi ?? 0, o.exif);
  if (format === 'webp') return env().encodeImage(r, 'image/webp', q);
  if (format === 'tiff') return writeTiff([{ raster: r, dpi: o.dpi }]);
  if (o.quality === undefined) return dressPng(await env().encodeImage(r, 'image/png'), o.dpi ?? 0);
  // Палитра: на снимках экрана и рисунках глаз разницы не видит, а файл в несколько раз меньше
  const { encode } = await import('@cantoo/pdf-lib/upng');
  const colors = q >= 0.95 ? 0 : q >= 0.7 ? 256 : q >= 0.5 ? 128 : 64;
  const flat = r.data.byteOffset || r.data.buffer.byteLength !== r.data.byteLength ? r.data.slice() : r.data;
  return dressPng(new Uint8Array(encode([flat.buffer as ArrayBuffer], r.width, r.height, colors)), o.dpi ?? 0);
}

/** TIFF без потерь, полосами по 256 строк: так его открывают и старые программы */
export function writeTiff(pages: { raster: Raster; dpi?: number }[]): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array(8)];
  let at = 8;
  const add = (b: Uint8Array) => {
    const from = at;
    const pad = b.length % 2;
    parts.push(b, new Uint8Array(pad));
    at += b.length + pad;
    return from;
  };
  let link = { part: 0, at: 4 };
  new Uint8Array(parts[0].buffer).set([0x49, 0x49, 42, 0]);
  for (const { raster: r, dpi } of pages) {
    const n = seeThrough(r) ? 4 : 3;
    const offsets: number[] = [];
    const sizes: number[] = [];
    for (let y0 = 0; y0 < r.height; y0 += 256) {
      const rows = Math.min(256, r.height - y0);
      const raw = new Uint8Array(rows * r.width * n);
      for (let y = 0, p = 0; y < rows; y++) {
        let i = (y0 + y) * r.width * 4;
        const last = [0, 0, 0, 0];
        for (let x = 0; x < r.width; x++, i += 4) {
          for (let k = 0; k < n; k++) {
            raw[p++] = r.data[i + k] - last[k];
            last[k] = r.data[i + k];
          }
        }
      }
      const z = zlibSync(raw, { level: 6 });
      sizes.push(z.length);
      offsets.push(add(z));
    }
    const tags: [tag: number, type: 3 | 4 | 5, values: number[]][] = [
      [256, 4, [r.width]], [257, 4, [r.height]], [258, 3, Array(n).fill(8)], [259, 3, [8]], [262, 3, [2]], [273, 4, offsets], [277, 3, [n]], [278, 4, [256]], [279, 4, sizes],
      [282, 5, [Math.round(dpi || 96), 1]], [283, 5, [Math.round(dpi || 96), 1]], [284, 3, [1]], [296, 3, [2]], [317, 3, [2]], ...(n === 4 ? [[338, 3, [2]] as [number, 3, number[]]] : []),
    ];
    const far = tags.map(([, type, v]) => {
      const size = type === 3 ? 2 : 4;
      if (v.length * size <= 4) return -1;
      const b = new DataView(new ArrayBuffer(v.length * size));
      v.forEach((x, i) => (size === 2 ? b.setUint16(i * 2, x, true) : b.setUint32(i * 4, x, true)));
      return add(new Uint8Array(b.buffer));
    });
    const ifd = new DataView(new ArrayBuffer(2 + tags.length * 12 + 4));
    ifd.setUint16(0, tags.length, true);
    tags.forEach(([tag, type, v], i) => {
      const p = 2 + i * 12;
      ifd.setUint16(p, tag, true);
      ifd.setUint16(p + 2, type, true);
      ifd.setUint32(p + 4, type === 5 ? v.length / 2 : v.length, true);
      if (far[i] >= 0) ifd.setUint32(p + 8, far[i], true);
      else v.forEach((x, k) => (type === 3 ? ifd.setUint16(p + 8 + k * 2, x, true) : ifd.setUint32(p + 8, x, true)));
    });
    const where = add(new Uint8Array(ifd.buffer));
    const from = parts[link.part];
    new DataView(from.buffer, from.byteOffset).setUint32(link.at, where, true);
    link = { part: parts.length - 2, at: 2 + tags.length * 12 };
  }
  return joined(parts);
}
