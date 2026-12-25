import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import jpeg from 'jpeg-js';
import { decode as decodePng, toRGBA8 } from '@cantoo/pdf-lib/upng';
import { setEnv, type Raster, UserError } from '@/core/env';

const root = path.resolve(import.meta.dirname, '../..');
const nm = (p: string) => path.join(root, 'node_modules', p);

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b: Uint8Array) => {
  let c = 0xffffffff;
  for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

export function encodePng({ width, height, data }: Raster): Uint8Array {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  const chunk = (type: string, body: Uint8Array) => {
    const b = Buffer.alloc(12 + body.length);
    b.writeUInt32BE(body.length, 0);
    b.write(type, 4, 'latin1');
    Buffer.from(body).copy(b, 8);
    b.writeUInt32BE(crc(b.subarray(4, 8 + body.length)), 8 + body.length);
    return b;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 6;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

let moz: Promise<void> | undefined;

export function installNodeEnv(): void {
  setEnv({
    asset: async (p) => new Uint8Array(await fs.readFile(path.join(root, 'public', p))),
    pdfiumWasm: async () => {
      const b = await fs.readFile(nm('@embedpdf/pdfium/dist/pdfium.wasm'));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    },
    qpdfWasm: () => nm('@neslinesli93/qpdf-wasm/dist/qpdf.wasm'),
    encodeJpeg: async (r, quality) => {
      const m = await import('@jsquash/jpeg/encode');
      await (moz ??= fs.readFile(nm('@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm')).then(async (b) => m.init(await WebAssembly.compile(b))));
      return new Uint8Array(await m.default(r as ImageData, { quality }));
    },
    decodeImage: async (bytes) => {
      try {
        if (bytes[0] === 0xff) {
          const j = jpeg.decode(bytes, { useTArray: true });
          return { width: j.width, height: j.height, data: new Uint8ClampedArray(j.data) };
        }
        const png = decodePng(bytes as never);
        return { width: png.width, height: png.height, data: new Uint8ClampedArray(toRGBA8(png)[0] as ArrayBuffer) };
      } catch {
        throw new UserError('Картинка повреждена', 'broken');
      }
    },
    encodeImage: async (r, mime, q = 0.85) =>
      mime === 'image/jpeg' ? new Uint8Array(jpeg.encode({ width: r.width, height: r.height, data: Buffer.from(r.data) }, Math.round(q * 100)).data) : encodePng(r),
    resizeImage: async (r, width, height) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const s = (Math.floor((y * r.height) / height) * r.width + Math.floor((x * r.width) / width)) * 4;
          data.set(r.data.subarray(s, s + 4), (y * width + x) * 4);
        }
      }
      return { width, height, data };
    },
  });
}
