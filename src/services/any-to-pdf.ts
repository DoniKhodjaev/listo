import { UserError, type PdfFile } from '@/core/env';
import { extOf, kindOf } from '@/core/kinds';
import { baseName } from '@/core/pages';
import { colon, t } from '@/i18n';
import type { ToolCtx } from '@/tools/types';
import { call } from '@/worker/client';
import type { Siblings } from './documents';

const BOOKS = ['epub', 'fb2'];
const SHEETS = ['csv', 'tsv', 'json', 'xml'];

/** Картинки со стола: на них могут ссылаться HTML и Markdown */
export async function nearby(): Promise<Siblings> {
  const { useDesk } = await import('@/app/desk');
  return new Map(useDesk.getState().files.filter((x) => x.kind === 'image').map((x) => [x.name.toLowerCase(), x.bytes]));
}

/** Любой файл, который мы умеем открыть, становится PDF. Готовый PDF остаётся как есть. */
export async function anyToPdf(f: PdfFile, ctx: ToolCtx, paper = 'fit'): Promise<PdfFile> {
  const kind = kindOf(f.name, f.bytes);
  const ext = extOf(f.name);
  const name = `${baseName(f.name)}.pdf`;
  if (kind === 'pdf') return f;
  if (kind === 'image') {
    const o = { paper, orientation: 'auto', margin: 0, fit: 'contain', look: 'none', perPage: 1, separate: false, name } as const;
    const [r] = await call('imagesToPdf', [[f], o as never], { signal: ctx.signal, onProgress: ctx.progress });
    return { name, bytes: r.bytes, warn: r.warn };
  }
  if (kind === 'office') {
    const { officeToPdf } = await import('./office');
    return { name, ...(await officeToPdf(f, {}, ctx)) };
  }
  if (kind === 'text' || SHEETS.includes(ext)) {
    const { documentToPdf } = await import('./documents');
    const book = BOOKS.includes(ext);
    const o = { paper: paper === 'fit' ? (book ? 'A5' : 'A4') : paper, landscape: false, margin: book ? 14 : 18, font: book ? 'ptserif' : 'arial', size: 11, numbers: book, own: true, keepFiles: true };
    const [r] = await documentToPdf(f.name, f.bytes, o as never, await nearby(), ctx);
    return { name, bytes: r.bytes, warn: r.warn };
  }
  throw new UserError(t`«${f.name}» нельзя преобразовать в PDF. Уберите этот файл и повторите.`);
}

export async function allToPdf(files: PdfFile[], ctx: ToolCtx): Promise<PdfFile[]> {
  const part = files.map(() => 0);
  return Promise.all(files.map(async (f, i) => {
    const step = (v: number, label?: string) => {
      part[i] = Math.max(part[i], v);
      ctx.progress(part.reduce((a, b) => a + b, 0) / files.length, label && colon(f.name, label));
    };
    const r = await anyToPdf(f, { signal: ctx.signal, progress: step });
    step(1);
    return r;
  }));
}
