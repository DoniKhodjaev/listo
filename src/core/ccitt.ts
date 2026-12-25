import type { PDFDocument, PDFRef } from '@cantoo/pdf-lib';
import type { Raster } from './env';

/**
 * Сжатие факсом (CCITT Group 4) для чёрно-белых страниц.
 * Лист текста в 300 dpi занимает 20–40 КБ против мегабайта в PNG, и это без потерь.
 */

const T = (s: string) => s.trim().split(/\s+/);
const WHITE = T(`00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100`);
const WHITE_UP = T(`11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011`);
const BLACK = T(`0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111 000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111`);
const BLACK_UP = T(`0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101`);
const EXTRA = T(`00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 000000011100 000000011101 000000011110 000000011111`);
const VERTICAL: Record<number, string> = { 0: '1', 1: '011', 2: '000011', 3: '0000011', [-1]: '010', [-2]: '000010', [-3]: '0000010' };

class Bits {
  private buf = new Uint8Array(1 << 16);
  private pos = 0;
  put(code: string): void {
    if ((this.pos >> 3) + 4 >= this.buf.length) {
      const next = new Uint8Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    for (let i = 0; i < code.length; i++, this.pos++) if (code.charCodeAt(i) === 49) this.buf[this.pos >> 3] |= 128 >> (this.pos & 7);
  }
  run(len: number, black: boolean): void {
    let n = len;
    while (n >= 2560) {
      this.put(EXTRA[12]);
      n -= 2560;
    }
    if (n >= 1792) {
      const k = (n - 1792) >> 6;
      this.put(EXTRA[k]);
      n -= 1792 + k * 64;
    } else if (n >= 64) {
      const k = n >> 6;
      this.put((black ? BLACK_UP : WHITE_UP)[k - 1]);
      n -= k * 64;
    }
    this.put((black ? BLACK : WHITE)[n]);
  }
  done(): Uint8Array {
    return this.buf.slice(0, (this.pos + 7) >> 3);
  }
}

/** ink: 1 — чёрная точка, 0 — белая */
export function encodeG4(ink: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Bits();
  let ref = new Uint8Array(width);
  // Ближайшая смена цвета правее from
  const change = (row: Uint8Array, from: number, color: number) => {
    let i = from;
    while (i < width && row[i] === color) i++;
    return i;
  };
  for (let y = 0; y < height; y++) {
    const row = ink.subarray(y * width, (y + 1) * width);
    let a0 = -1;
    let color = 0;
    while (a0 < width) {
      const start = Math.max(a0, 0);
      const a1 = change(row, start, color);
      // b1 — первая смена на противоположный цвет в прошлой строке правее a0
      let b1 = a0 < 0 ? 0 : a0 + 1;
      const prev = (i: number) => (i <= 0 ? 0 : ref[i - 1]);
      while (b1 < width && !(ref[b1] !== prev(b1) && ref[b1] !== color)) b1++;
      const b2 = b1 < width ? change(ref, b1, ref[b1]) : width;
      if (b2 < a1) {
        out.put('0001');
        a0 = b2;
        continue;
      }
      const d = a1 - b1;
      if (d >= -3 && d <= 3) {
        out.put(VERTICAL[d]);
        a0 = a1;
        color ^= 1;
      } else {
        const a2 = change(row, a1, color ^ 1);
        out.put('001');
        out.run(a1 - start, color === 1);
        out.run(a2 - a1, color === 0);
        a0 = a2;
      }
      if (a0 >= width) break;
    }
    ref = row.slice();
  }
  out.put('000000000001000000000001');
  return out.done();
}

/** Чёрно-белую картинку вставить однобитной */
export function embedBits(doc: PDFDocument, r: Raster, level = 128): { ref: PDFRef; width: number; height: number } {
  const ink = new Uint8Array(r.width * r.height);
  for (let i = 0, p = 0; i < ink.length; i++, p += 4) ink[i] = r.data[p] < level && r.data[p + 3] > 127 ? 1 : 0;
  return { ref: bitsStream(doc, ink, r.width, r.height, false), width: r.width, height: r.height };
}

/** mask: чёрное закрашивает, белое прозрачно */
export function bitsStream(doc: PDFDocument, ink: Uint8Array, width: number, height: number, mask: boolean): PDFRef {
  const { context } = doc;
  return context.register(
    context.stream(encodeG4(ink, width, height), {
      Type: 'XObject', Subtype: 'Image', Width: width, Height: height, BitsPerComponent: 1,
      ...(mask ? { ImageMask: true } : { ColorSpace: 'DeviceGray' }),
      Filter: 'CCITTFaxDecode', DecodeParms: { K: -1, Columns: width, Rows: height } as never,
    }),
  );
}
