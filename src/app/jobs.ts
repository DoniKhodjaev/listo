import { create } from 'zustand';
import { uid } from './db';
import { desktop } from './desktop';
import { explain, isAbort } from './toast';

/** Фоновые задания: можно запустить сжатие, уйти в редактор и вернуться к результату */
export interface Job {
  id: string;
  title: string;
  /** Куда вернуться за результатом */
  href?: string;
  state: 'run' | 'done' | 'fail' | 'stop';
  done: number;
  label?: string;
  error?: string;
  started: number;
}

export const useJobs = create<{ list: Job[] }>()(() => ({ list: [] }));
const stops = new Map<string, AbortController>();

// На кнопке программы в панели задач видно, сколько осталось
if (desktop) useJobs.subscribe(({ list }, old) => {
  const run = list.filter((j) => j.state === 'run');
  if (run.length || old.list.some((j) => j.state === 'run')) desktop!.progress(run.length ? run.reduce((s, j) => s + j.done, 0) / run.length : null);
});

const patch = (id: string, p: Partial<Job>) => useJobs.setState((s) => ({ list: s.list.map((j) => (j.id === id ? { ...j, ...p } : j)) }));

export interface JobCtx {
  signal: AbortSignal;
  progress(done: number, label?: string): void;
}

export async function runJob<T>(title: string, href: string | undefined, fn: (c: JobCtx) => Promise<T>): Promise<T> {
  const id = uid();
  const stop = new AbortController();
  const { signal } = stop;
  // «Остановить» отвечает сразу, даже если движок ещё дочитывает файл
  const halt = new Promise<never>((_, no) => signal.addEventListener('abort', () => no(signal.reason), { once: true }));
  stops.set(id, stop);
  useJobs.setState((s) => ({ list: [{ id, title, href, state: 'run' as const, done: 0, started: Date.now() }, ...s.list].slice(0, 30) }));
  try {
    const progress = (done: number, label?: string) => { if (!signal.aborted) patch(id, { done, ...(label ? { label } : {}) }); };
    const r = await Promise.race([fn({ signal, progress }), halt]);
    patch(id, { state: 'done', done: 1, label: undefined });
    return r;
  } catch (e) {
    patch(id, isAbort(e) ? { state: 'stop' } : { state: 'fail', error: explain(e) });
    throw e;
  } finally {
    stops.delete(id);
  }
}

export const stopJob = (id: string) => stops.get(id)?.abort();
export const clearJobs = () => useJobs.setState((s) => ({ list: s.list.filter((j) => j.state === 'run') }));
