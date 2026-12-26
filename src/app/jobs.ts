import { create } from 'zustand';
import { t } from '@/i18n';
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

/** Доля сделанного во всём, что сейчас идёт. null: ничего не идёт */
function share(list: Job[]): number | null {
  const run = list.filter((j) => j.state === 'run');
  return run.length ? run.reduce((s, j) => s + j.done, 0) / run.length : null;
}

// Сколько осталось, видно на кнопке программы в панели задач, а в браузере в названии вкладки, пока человек смотрит другую
if (desktop) useJobs.subscribe(({ list }, old) => {
  const now = share(list);
  if (now !== null || share(old.list) !== null) desktop!.progress(now);
});
else if (typeof document !== 'undefined') {
  let own = '';
  let shown = '';
  const title = (mark = '') => {
    // Экран за это время мог сменить название сам
    if (document.title !== shown) own = document.title;
    shown = mark && `(${mark}) ${own}`;
    if (document.title !== (shown || own)) document.title = shown || own;
  };
  let busy = false;
  const show = () => {
    const { list } = useJobs.getState();
    const now = share(list);
    if (document.hidden && (now !== null || busy)) title(now !== null ? `${Math.round(now * 100)} %` : list[0]?.state === 'fail' ? t('не получилось') : t('готово'));
    else if (shown) title();
    busy = document.hidden && (now !== null || busy);
  };
  let lock: Promise<WakeLockSentinel | null> | null = null;
  /** Телефон гасит экран, и работа замирает. Пока она идёт, просим не гасить. Мелкие дела этого не стоят. */
  const wake = () => {
    const long = useJobs.getState().list.some((j) => j.state === 'run' && Date.now() - j.started > 2000);
    if (long && !document.hidden) lock ??= navigator.wakeLock?.request('screen').catch(() => null) ?? null;
    else if (lock) { void lock.then((x) => x?.release()); lock = null; }
  };
  useJobs.subscribe(() => { show(); wake(); });
  document.addEventListener('visibilitychange', () => { show(); wake(); });
}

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
