import { create } from 'zustand';
import { UserError } from '@/core/env';
import { kindOf } from '@/core/kinds';
import { colon, t } from '@/i18n';
import { quietly } from './db';
import { desktop } from './desktop';
import { allowed, listPlace, placeName, readFrom, samePlace, writeTo, type Entry, type Place } from './folders';
import { runJob } from './jobs';
import { problems, runChain, scenarioById, takesOf } from './scenarios';
import { explain, isAbort, toast } from './toast';

/** Слежение за папкой: новый файл проходит сценарий, результат ложится в другую папку */
export interface Watch {
  from: Place;
  to: Place;
  on: boolean;
  done: number;
  failed: number;
  last?: string;
}

export const useWatch = create<{ map: Record<string, Watch> }>()(() => ({ map: {} }));
const stops = new Map<string, () => void>();
const PAUSE = 2000;

const patch = (id: string, p: Partial<Watch>) => useWatch.setState((s) => (s.map[id] ? { map: { ...s.map, [id]: { ...s.map[id], ...p } } } : s));
/** В другой вкладке могли выбрать папки для другого сценария: дописываем к записанному. gone больше не нужен. */
const persist = (gone?: string) => void quietly(async (d) => {
  const all = { ...((await d.get('kv', 'watch')) as object | undefined), ...Object.fromEntries(Object.entries(useWatch.getState().map).map(([id, w]) => [id, { from: w.from, to: w.to, on: w.on && !!desktop }])) } as Record<string, unknown>;
  if (gone) delete all[gone];
  await d.put('kv', all, 'watch');
});

/** За сценарием следит одна вкладка: две обработали бы каждый файл дважды. Место держим, пока слежение не остановят. */
const claim = (id: string, until: AbortSignal) => new Promise<boolean>((ok) => {
  if (desktop || !navigator.locks) return ok(true);
  void navigator.locks.request(`listo-watch-${id}`, { ifAvailable: true }, (lock) => {
    ok(!!lock);
    return lock && new Promise<void>((free) => until.addEventListener('abort', () => free(), { once: true }));
  });
});

/** Недокачанное и служебное не трогаем */
const junk = (name: string) => /^(~\$|\.)|\.(tmp|part|partial|crdownload|download|lnk|ini)$/i.test(name);
const keyOf = (e: Entry) => `${e.name}|${e.size}|${e.time}`;

export async function startWatch(id: string, from: Place, to: Place, old: boolean): Promise<void> {
  // После перезапуска в шагах нет паролей: без них документы ушли бы в папку открытыми
  const flow = scenarioById(id);
  const [wrong] = problems(flow?.steps ?? []).values();
  if (wrong) throw new UserError(colon(flow!.name, wrong));
  if (await samePlace(from, to)) throw new UserError(t('Выберите разные папки: иначе готовый файл снова попадёт на вход.'));
  if (!(await allowed(from, false)) || !(await allowed(to, true))) throw new UserError(t('Нет доступа к папке. Нажмите «Начать следить» ещё раз и разрешите его.'));
  const again = stops.has(id);
  stopWatch(id);
  const stop = new AbortController();
  // Своё же место после остановки освобождается не в ту же секунду
  if (!(await claim(id, stop.signal)) && !(again && (await new Promise((r) => setTimeout(r, 300)), await claim(id, stop.signal)))) throw new UserError(t('За этой папкой уже следит другая вкладка с Listo.'));
  const seen = new Set(old ? [] : (await listPlace(from)).map(keyOf));
  const fresh = new Map<string, string>();
  let timer = 0;
  useWatch.setState((s) => ({ map: { ...s.map, [id]: { from, to, on: true, done: 0, failed: 0 } } }));
  persist();

  const work = async (e: Entry) => {
    const s = scenarioById(id);
    if (!s) return stopWatch(id);
    try {
      const name = await runJob(colon(s.name, e.name), `/scenarios/${id}`, async (c) => {
        stop.signal.throwIfAborted();
        const r = await runChain(s.steps, [{ name: e.name, bytes: await readFrom(from, e.name) }], c);
        if (!r.files.length) throw new UserError(r.errors[0]?.text ?? t('Ничего не получилось'));
        for (const f of r.files) if (f.warn) toast(colon(e.name, f.warn), { kind: 'bad' });
        return (await writeTo(to, r.files))[0];
      });
      patch(id, { done: useWatch.getState().map[id].done + 1, last: name.split(/[\\/]/).pop() });
    } catch (err) {
      if (isAbort(err)) return;
      patch(id, { failed: useWatch.getState().map[id].failed + 1 });
      toast(colon(e.name, explain(err)), { kind: 'bad' });
    }
  };

  const tick = async () => {
    try {
      const takes = takesOf(scenarioById(id)?.steps ?? []);
      for (const e of await listPlace(from)) {
        const key = keyOf(e);
        if (stop.signal.aborted) return;
        if (seen.has(key) || junk(e.name) || !e.size || !takes.includes(kindOf(e.name))) continue;
        // Файл ещё копируется, пока его размер меняется между двумя взглядами
        if (fresh.get(e.name) !== key) {
          fresh.set(e.name, key);
          continue;
        }
        fresh.delete(e.name);
        seen.add(key);
        await work(e);
      }
    } catch (e) {
      stopWatch(id);
      toast(t`Папка «${placeName(from)}» больше не открывается, слежение остановлено. ${(e as Error).message}`, { kind: 'bad' });
      return;
    }
    if (!stop.signal.aborted) timer = setTimeout(tick, PAUSE) as unknown as number;
  };
  stops.set(id, () => {
    stop.abort();
    clearTimeout(timer);
  });
  void tick();
}

export function stopWatch(id: string): void {
  stops.get(id)?.();
  stops.delete(id);
  patch(id, { on: false });
  persist();
}

export function forgetWatch(id: string): void {
  stopWatch(id);
  useWatch.setState((s) => {
    const { [id]: _, ...map } = s.map;
    return { map };
  });
  persist(id);
}

/** Папки помним. В приложении слежение после перезапуска продолжается само, браузеру нужно ваше разрешение. */
export async function restoreWatch(): Promise<void> {
  const saved = (await quietly((d) => d.get('kv', 'watch'))) as Record<string, Pick<Watch, 'from' | 'to' | 'on'>> | undefined;
  for (const [id, w] of Object.entries(saved ?? {})) {
    if (useWatch.getState().map[id] || !scenarioById(id)) continue;
    useWatch.setState((s) => ({ map: { ...s.map, [id]: { ...w, on: false, done: 0, failed: 0 } } }));
    if (w.on && desktop) await startWatch(id, w.from, w.to, false).catch((e) => toast(explain(e), { kind: 'bad' }));
  }
}
