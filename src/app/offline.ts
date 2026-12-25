import { create } from 'zustand';
import { useDesk } from './desk';
import { desktop } from './desktop';

/** Что уже скачано для работы без интернета. null — браузер так не умеет или это приложение, где всё внутри. */
export const useOffline = create<{ state: { done: number; total: number; office: boolean; busy: boolean } | null }>()(() => ({ state: null }));

const ask = (fill: 'main' | 'office') => navigator.serviceWorker.controller?.postMessage({ fill });
export const fetchOffice = () => ask('office');

export async function startOffline(): Promise<void> {
  if (!import.meta.env.PROD || desktop || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    if (e.data?.offline) useOffline.setState({ state: { done: e.data.done, total: e.data.total, office: e.data.office, busy: e.data.busy } });
  });
  try {
    await navigator.serviceWorker.register('./sw.js');
  } catch {
    return;
  }
  const ready = () => {
    // Общую память для LibreOffice браузер даёт только после перезагрузки. Делаем её сразу, пока человек ничего не начал.
    if (!crossOriginIsolated && !sessionStorage.getItem('ottisk.isolated') && !useDesk.getState().files.length && performance.now() < 8000) {
      sessionStorage.setItem('ottisk.isolated', '1');
      location.reload();
      return;
    }
    const saver = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    if (!saver) setTimeout(() => ask('main'), 2500);
  };
  if (navigator.serviceWorker.controller) ready();
  else navigator.serviceWorker.addEventListener('controllerchange', ready, { once: true });
}
