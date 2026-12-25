import { UserError, type Env, type Raster } from '@/core/env';
import { sniffImage } from '@/core/light';
import { mendImage } from '@/core/picture';
import { t } from '@/i18n';
import mozjpegWasmUrl from '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?url';
import pdfiumWasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import qpdfWasmUrl from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';

/** SVG и редкие форматы воркер сам не нарисует: просит страницу */
export type AskHost = (what: 'svg', bytes: Uint8Array) => Promise<Raster>;

export function browserEnv(base: string, ask: AskHost): Env {
  const get = async (url: string) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(t`Не загрузился файл приложения: ${url}`);
    return r.arrayBuffer();
  };
  let jpeg: Promise<(r: Raster, quality: number) => Promise<ArrayBuffer>> | undefined;
  return {
    asset: async (path) => new Uint8Array(await get(new URL(path, base).href)),
    pdfiumWasm: () => get(pdfiumWasmUrl),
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
      const c = new OffscreenCanvas(r.width, r.height);
      c.getContext('2d')!.putImageData(new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.width, r.height), 0, 0);
      return new Uint8Array(await (await c.convertToBlob({ type: mime, quality })).arrayBuffer());
    },
    encodeJpeg: async (r, quality) => {
      jpeg ??= Promise.all([import('@jsquash/jpeg/encode'), get(mozjpegWasmUrl).then((b) => WebAssembly.compile(b))]).then(([m, wasm]) => {
        m.init(wasm);
        return (x, q) => m.default(x as ImageData, { quality: q });
      });
      return new Uint8Array(await (await jpeg)(r, quality));
    },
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
