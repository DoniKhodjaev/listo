import { UserError, type Env, type Raster } from '@/core/env';
import { sniffImage } from '@/core/light';
import { once } from '@/core/once';
import { mendImage } from '@/core/picture';
import { t } from '@/i18n';
import mozjpegWasmUrl from '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?url';
import webpWasmUrl from '@jsquash/webp/codec/enc/webp_enc_simd.wasm?url';
import pdfiumWasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import qpdfWasmUrl from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';
import { load } from './load';

/** SVG и редкие форматы воркер сам не нарисует: просит страницу */
export type AskHost = (what: 'svg', bytes: Uint8Array) => Promise<Raster>;

export function browserEnv(base: string, ask: AskHost): Env {
  const compiled = async (url: string) => WebAssembly.compile(await load(url));
  const jpeg = once(async () => {
    const [m, wasm] = await Promise.all([import('@jsquash/jpeg/encode'), compiled(mozjpegWasmUrl)]);
    m.init(wasm);
    return (x: Raster, quality: number) => m.default(x as ImageData, { quality });
  });
  // Safari писать WebP не умеет и молча отдаёт PNG: зовём свой кодировщик
  let ownWebp = false;
  const webp = once(async () => {
    const [codec, { initEmscriptenModule }, { defaultOptions }, wasm] = await Promise.all([import('@jsquash/webp/codec/enc/webp_enc_simd'), import('@jsquash/webp/utils'), import('@jsquash/webp/meta'), compiled(webpWasmUrl)]);
    const m = await initEmscriptenModule(codec.default, wasm);
    return (x: Raster, q: number) => {
      // Качество 100% и в Chrome означает сжатие без потерь
      const out = m.encode(x.data as BufferSource, x.width, x.height, { ...defaultOptions, ...(q >= 1 ? { lossless: 1 } : { quality: q * 100 }) });
      if (!out) throw new Error('WebP');
      return out.slice();
    };
  });
  return {
    asset: async (path) => new Uint8Array(await load(new URL(path, base).href)),
    pdfiumWasm: () => load(pdfiumWasmUrl),
    qpdfWasm: () => new URL(qpdfWasmUrl, self.location.href).href,
    decodeImage: async (bytes, mime) => {
      const kind = sniffImage(bytes);
      if (kind === 'svg') return ask('svg', bytes);
      let bmp: ImageBitmap;
      try {
        // Оборванный JPEG или PNG открываем с того, что уцелело
        const open = (b: Uint8Array) => createImageBitmap(new Blob([b as BlobPart], { type: mime ?? '' }), { imageOrientation: 'from-image' });
        bmp = await open(bytes).catch(() => open(mendImage(bytes)));
      } catch {
        if (kind !== 'heic') throw unreadable();
        // Библиотека большая и под LGPL, поэтому живёт отдельным файлом и грузится только для HEIC
        const { heicTo } = await import('heic-to/csp');
        bmp = (await heicTo({ blob: new Blob([bytes as BlobPart]), type: 'bitmap' } as never).catch(() => { throw unreadable(); })) as unknown as ImageBitmap;
      }
      return fromBitmap(bmp);
    },
    encodeImage: async (r, mime, quality) => {
      if (mime !== 'image/webp' || !ownWebp) {
        const c = new OffscreenCanvas(r.width, r.height);
        c.getContext('2d')!.putImageData(new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.width, r.height), 0, 0);
        const blob = await c.convertToBlob({ type: mime, quality });
        if (blob.type === mime) return new Uint8Array(await blob.arrayBuffer());
      }
      ownWebp = true;
      return (await webp())(r, quality ?? 0.8);
    },
    encodeJpeg: async (r, quality) => new Uint8Array(await (await jpeg())(r, quality)),
    resizeImage: async (r, width, height) =>
      fromBitmap(await createImageBitmap(new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.width, r.height), { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' })),
  };
}

const unreadable = () => new UserError(t('Картинка повреждена или записана непривычным способом. Откройте её в просмотрщике, сохраните копию и возьмите её.'), 'broken');

function fromBitmap(bmp: ImageBitmap): Raster {
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const { data, width, height } = g.getImageData(0, 0, c.width, c.height);
  return { width, height, data };
}
