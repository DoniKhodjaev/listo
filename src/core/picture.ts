import { zlibSync } from 'fflate';
import { sniffImage } from './light';
import { crc32, inflate } from './zip';

/** Что записано в самом файле картинки, и как прочитать картинку, от которой осталась часть */

export function jpegInfo(b: Uint8Array): { orientation: number; dpi: number; width: number; height: number; torn: boolean } {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const r = { orientation: 1, dpi: 0, width: 0, height: 0, torn: false };
  let i = 2;
  while (i + 20 < b.length) {
    if (b[i] !== 0xff) break;
    const marker = b[i + 1];
    const len = dv.getUint16(i + 2);
    if (marker === 0xe0 && b[i + 4] === 0x4a && b[i + 5] === 0x46) {
      const unit = b[i + 11];
      const d = dv.getUint16(i + 12);
      if (unit === 1) r.dpi = d;
      else if (unit === 2) r.dpi = d * 2.54;
    } else if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78) {
      try {
        const t = i + 10;
        const le = b[t] === 0x49;
        const ifd = t + dv.getUint32(t + 4, le);
        const n = dv.getUint16(ifd, le);
        for (let k = 0; k < n; k++) if (dv.getUint16(ifd + 2 + k * 12, le) === 0x112) r.orientation = dv.getUint16(ifd + 2 + k * 12 + 8, le);
      } catch {
        /* битый EXIF не мешает вставить снимок */
      }
    } else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      r.height = dv.getUint16(i + 5);
      r.width = dv.getUint16(i + 7);
      break;
    }
    i += 2 + len;
  }
  // Метка конца снимка. В уменьшенной копии внутри EXIF есть своя, но она стоит раньше размеров.
  let end = b.lastIndexOf(0xd9);
  while (end > i && b[end - 1] !== 0xff) end = b.lastIndexOf(0xd9, end - 1);
  r.torn = end <= i;
  return r;
}

export function pngDpi(b: Uint8Array): number {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 8; i + 12 < b.length;) {
    const len = dv.getUint32(i);
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    if (type === 'pHYs') return b[i + 16] === 1 ? Math.round(dv.getUint32(i + 8) * 0.0254) : 0;
    if (type === 'IDAT') return 0;
    i += len + 12;
  }
  return 0;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
export const joined = (list: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(list.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of list) {
    out.set(x, at);
    at += x.length;
  }
  return out;
};

/** Кусок PNG: длина, имя, данные и контрольная сумма */
export const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const c = joined([new Uint8Array(4), Uint8Array.from(type, (x) => x.charCodeAt(0)), data, new Uint8Array(4)]);
  view(c).setUint32(0, data.length);
  view(c).setUint32(8 + data.length, crc32(c.subarray(4, 8 + data.length)));
  return c;
};

/**
 * Оборванный снимок браузер не открывает совсем, хотя верхняя часть цела. Дописываем то, без чего он отказывается:
 * JPEG метку конца, PNG пустые строки. Целая картинка и та, которой не помочь, возвращаются как были.
 */
export function mendImage(b: Uint8Array): Uint8Array {
  const kind = sniffImage(b);
  if (kind === 'png') return mendPng(b);
  return kind === 'jpg' && jpegInfo(b).torn ? joined([b, Uint8Array.of(0xff, 0xd9)]) : b;
}

function mendPng(b: Uint8Array): Uint8Array {
  const v = view(b);
  const chunks: { type: string; data: Uint8Array; sound: boolean }[] = [];
  for (let i = 8; i + 8 <= b.length && chunks.at(-1)?.type !== 'IEND';) {
    const len = v.getUint32(i);
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    if (!/^[A-Za-z]{4}$/.test(type)) break;
    const end = i + 8 + len;
    chunks.push({ type, data: b.subarray(i + 8, end), sound: end + 4 <= b.length && crc32(b.subarray(i + 4, end)) === v.getUint32(end) });
    i = end + 4;
  }
  if (chunks.at(-1)?.type === 'IEND' && chunks.every((c) => c.sound)) return b;
  const [head] = chunks;
  if (head?.type !== 'IHDR' || !head.sound) return b;
  const h = view(head.data);
  const [width, height, depth, color, interlaced] = [h.getUint32(0), h.getUint32(4), head.data[8], head.data[9], head.data[12]];
  const row = 1 + Math.ceil((width * depth * ([1, 0, 3, 1, 2, 0, 4][color] ?? 0)) / 8);
  const raw = inflate(joined(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)).subarray(2));
  if (interlaced || !raw.length || row < 2 || row * height > 4e8) return b;
  // Чего не хватает, станет белым, а где есть прозрачность, прозрачным
  const all = new Uint8Array(row * height).fill(color === 0 || color === 2 ? 255 : 0);
  const rows = Math.min(height, Math.floor(raw.length / row));
  all.set(raw.subarray(0, rows * row));
  for (let y = rows; y < height; y++) all[y * row] = 0;
  const kept = chunks.filter((c) => c.sound && /^(?:PLTE|tRNS|pHYs|sRGB|gAMA|cHRM)$/.test(c.type)).map((c) => chunk(c.type, c.data));
  return joined([b.subarray(0, 8), chunk('IHDR', head.data), ...kept, chunk('IDAT', zlibSync(all, { level: 1 })), chunk('IEND', new Uint8Array(0))]);
}
