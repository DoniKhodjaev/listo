import { create } from 'zustand';
import { deskLasts } from './desk';
import { desktop } from './desktop';

/** Что уже скачано для работы без интернета. null — браузер так не умеет или это приложение, где всё внутри. */
export const useOffline = create<{ state: { done: number; total: number; office: boolean; busy: boolean } | null }>()(() => ({ state: null }));

const ask = (fill: 'main' | 'office') => navigator.serviceWorker.controller?.postMessage({ fill });
export const fetchOffice = () => ask('office');

/** desk исполнится, когда на столе будет всё, что лежало в прошлый раз, и всё присланное */
export async function startOffline(desk: Promise<unknown>): Promise<void> {
  if (!import.meta.env.PROD || desktop || !('serviceWorker' in navigator)) return;
  let started = false;
  for (const e of ['pointerdown', 'keydown', 'drop']) addEventListener(e, () => { started = true; }, { once: true, capture: true });
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    if (e.data?.offline) useOffline.setState({ state: { done: e.data.done, total: e.data.total, office: e.data.office, busy: e.data.busy } });
  });
  try {
    await navigator.serviceWorker.register('./sw.js');
  } catch {
    return;
  }
  const ready = async () => {
    await desk.catch(() => {});
    // Общую память для LibreOffice браузер даёт только после перезагрузки. Делаем её сразу, пока человек ничего не начал, и только если всё со стола вернётся.
    if (!crossOriginIsolated && !sessionStorage.getItem('ottisk.isolated') && !started && deskLasts()) {
      sessionStorage.setItem('ottisk.isolated', '1');
      location.reload();
      return;
    }
    const saver = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    if (!saver) setTimeout(() => ask('main'), 2500);
  };
  if (navigator.serviceWorker.controller) void ready();
  else navigator.serviceWorker.addEventListener('controllerchange', () => void ready(), { once: true });
}
