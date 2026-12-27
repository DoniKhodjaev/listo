import type { OutFile, PdfFile } from '@/core/env';
import { colon, t } from '@/i18n';
import type { Opts, Tool, ToolCtx } from '@/tools/types';
import { uniqueNames } from './names';
import { explain, isAbort } from './toast';

export interface RunResult {
  files: OutFile[];
  /** Из какого файла что получилось: одинаковый порядок с files */
  from: string[];
  errors: { name: string; text: string }[];
}

/** Запустить инструмент над набором файлов. Ошибка одного файла не останавливает остальные. */
export async function runTool(tool: Tool, files: PdfFile[], opts: Opts, ctx: ToolCtx): Promise<RunResult> {
  if (!tool.run) throw new Error(t('Инструмент без операции'));
  if (tool.mode !== 'each' || files.length <= 1) {
    const out = await tool.run(files, opts, ctx);
    return { files: uniqueNames(out), from: out.map(() => files.length === 1 ? files[0].name : ''), errors: [] };
  }
  const part = files.map(() => 0);
  const note = (i: number, v: number, label?: string) => {
    part[i] = Math.max(part[i], v);
    ctx.progress(part.reduce((a, b) => a + b, 0) / files.length, label && files.length > 1 ? colon(files[i].name, label) : label);
  };
  const results = await Promise.all(
    files.map(async (f, i) => {
      try {
        const out = await tool.run!([f], opts, { signal: ctx.signal, progress: (v, l) => note(i, v * 0.98, l) });
        note(i, 1);
        return { out, name: f.name };
      } catch (e) {
        if (isAbort(e)) throw e;
        note(i, 1);
        return { out: [], name: f.name, error: explain(e) };
      }
    }),
  );
  const out = results.flatMap((r) => r.out.map((o) => ({ o, from: r.name })));
  return {
    files: uniqueNames(out.map((x) => x.o)),
    from: out.map((x) => x.from),
    errors: results.filter((r) => r.error).map((r) => ({ name: r.name, text: r.error! })),
  };
}
