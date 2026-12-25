import type { OutFile, PdfFile } from '@/core/env';
import type { BlankOptions } from '@/core/blanks';
import { ocrLangs } from '@/app/settings';
import { call } from '@/worker/client';
import type { Ctx } from './ocr';

/** Поставить поля на пустые места бланка. Бумажный бланк со сканера сначала читаем и выпрямляем: без текста у полей не было бы имён. */
export async function fillable(input: PdfFile, o: BlankOptions & { pages?: string }, ctx: Ctx): Promise<OutFile[]> {
  let file = input;
  const { scans } = await call('findFields', [file, { ...o, lines: false, cells: false, checks: false }], { signal: ctx.signal });
  if (scans.length) {
    const { ocr } = await import('./ocr');
    const [r] = await ocr(file, { langs: ocrLangs(), force: false, dpi: 300, clean: true, turn: true, deskew: true, pages: scans.map((i) => i + 1).join(','), output: 'pdf' }, { ...ctx, progress: (d, l) => ctx.progress(d * 0.7, l) });
    file = { name: input.name, bytes: r.bytes };
  }
  const from = scans.length ? 0.7 : 0;
  return call('makeFillable', [file, o], { signal: ctx.signal, onProgress: (d, l) => ctx.progress(from + d * (1 - from), l) });
}
