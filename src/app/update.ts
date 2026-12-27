import { create } from 'zustand';
import { t } from '@/i18n';
import { desktop, type Release } from './desktop';
import { useJobs } from './jobs';
import { askNews } from './news';
import { toast } from './toast';

/**
 * Обновление одной кнопкой. Качает и сверяет файл сама программа (desktop/update.mjs), здесь ход и то, что видит человек.
 * Что пошло не так, она объясняет сразу понятными словами (desktop/words.mjs).
 */
interface Updating {
  release: Release;
  /** Качается, ждёт конца чужой работы, готово, закрываемся, не вышло */
  stage: 'load' | 'wait' | 'ready' | 'go' | 'fail';
  share: number;
  error?: string;
  /** Пока окно на экране, программа перезапустится сама: оно об этом говорит. Спрятали окно, значит, сначала спросим */
  shown: boolean;
}

export const useUpdate = create<{ now: Updating | null }>()(() => ({ now: null }));
const patch = (p: Partial<Updating>) => useUpdate.setState((s) => (s.now ? { now: { ...s.now, ...p } } : s));
const state = () => useUpdate.getState().now;

export async function startUpdate(release: Release): Promise<void> {
  const was = state();
  if (was?.stage === 'load') return patch({ shown: true });
  if (was?.stage === 'ready') return restart();
  const mine: Updating = { release, stage: 'load', share: 0, shown: true };
  useUpdate.setState({ now: mine });
  const gone = () => state()?.stage !== 'load';
  try {
    // Со вчера могла выйти ещё одна версия
    const fresh = (await askNews()) ?? release;
    if (gone()) return;
    patch({ release: fresh });
    await desktop!.update((share) => patch({ share }));
  } catch (e) {
    if (!gone()) patch({ stage: 'fail', error: (e as Error).message, shown: true });
    return;
  }
  patch({ stage: 'ready', share: 1 });
  if (state()?.shown) return restart();
  toast(t`Listo ${state()!.release.version} загружен`, { action: { label: t('Обновить'), run: () => void restart() }, ms: 20_000 });
}

export async function restart(): Promise<void> {
  patch({ stage: 'wait', shown: true });
  // Начатую работу доделываем: перезапуск оборвал бы её на середине
  while (useJobs.getState().list.some((j) => j.state === 'run')) {
    await new Promise<void>((ok) => { const off = useJobs.subscribe(() => { off(); ok(); }); });
    if (state()?.stage !== 'wait') return;
  }
  patch({ stage: 'go' });
  try {
    await desktop!.restart();
    patch({ stage: 'ready', shown: false });
  } catch (e) {
    patch({ stage: 'fail', error: (e as Error).message });
  }
}

/** Убрать окно. Загрузка идёт дальше, а перезапуск ждёт, пока его попросят */
export function hideUpdate(): void {
  if (state()?.stage === 'fail') useUpdate.setState({ now: null });
  else patch({ shown: false, ...(state()?.stage === 'wait' ? { stage: 'ready' } : {}) });
}

export function stopUpdate(): void {
  useUpdate.setState({ now: null });
  void desktop!.stopUpdate();
}
