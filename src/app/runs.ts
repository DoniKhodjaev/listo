import { create } from 'zustand';
import type { PdfFile } from '@/core/env';
import { colon, t } from '@/i18n';
import { filesWord } from '@/tools/registry';
import type { Opts, Tool } from '@/tools/types';
import { fileById, toPdfFile, whenSettled, type DeskFile } from './desk';
import { runJob, useJobs, type JobCtx } from './jobs';
import { runTool, type RunResult } from './run';
import { isAbort, toast, toastError } from './toast';

/** Последний запуск каждого инструмента и сценария живёт вне экрана: можно уйти и вернуться к результату */
export interface Run {
  jobId: string;
  result?: RunResult;
  sources: { id: string; name: string }[];
}

export const useRuns = create<{ map: Record<string, Run | undefined> }>()(() => ({ map: {} }));

const KEEP = 8;
const put = (id: string, r: Run | undefined) =>
  useRuns.setState((s) => {
    const { [id]: _, ...rest } = s.map;
    const list = Object.entries(rest).filter(([, x]) => x).slice(-KEEP);
    return { map: Object.fromEntries(r ? [...list, [id, r]] : list) };
  });

export const dropRun = (id: string) => put(id, undefined);

/** Запустить работу над файлами со стола и сохранить результат под ключом key */
export async function startWork(key: string, title: string, href: string, files: DeskFile[], fn: (files: PdfFile[], c: JobCtx) => Promise<RunResult>): Promise<void> {
  const sources = files.map((f) => ({ id: f.id, name: f.name }));
  const work = runJob(title, href, async (c) => {
    await whenSettled();
    return fn(files.map((f) => toPdfFile(fileById(f.id) ?? f)), c);
  });
  const jobId = useJobs.getState().list[0].id;
  put(key, { jobId, sources });
  try {
    const result = await work;
    if (result.errors.length) {
      const [first] = result.errors;
      toast(result.errors.length === 1 ? first.text : t`Не получилось с файлами: ${result.errors.map((e) => e.name).join(', ')}. ${first.text}`, { kind: 'bad' });
    }
    if (useRuns.getState().map[key]?.jobId !== jobId) return;
    put(key, result.files.length ? { jobId, sources, result } : undefined);
    if (result.files.length && !location.hash.startsWith(`#${href}`)) toast(t`Готово: ${title}`, { kind: 'good', action: { label: t('Открыть'), run: () => (location.hash = href) } });
  } catch (e) {
    if (useRuns.getState().map[key]?.jobId === jobId) put(key, undefined);
    if (!isAbort(e)) toastError(e);
  }
}

export function startRun(tool: Tool, files: DeskFile[], opts: Opts): Promise<void> {
  const title = tool.mode === 'none' ? tool.title : colon(tool.title, files.length === 1 ? files[0].name : filesWord(files.length));
  return startWork(tool.id, title, `/t/${tool.id}`, files, (list, c) => runTool(tool, list, opts, c));
}
