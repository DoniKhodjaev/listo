import { create } from 'zustand';
import { deskLasts } from './desk';
import { desktop } from './desktop';

/** done и total в байтах, rest: сколько байт LibreOffice и моделей распознавания можно докачать по просьбе, full: на диске кончилось место */
interface Kept { done: number; total: number; rest: { office: number; nets: number }; busy: boolean; full: boolean }

/** Что уже скачано для работы без интернета. null — браузер так не умеет или это приложение, где всё внутри. */
export const useOffline = create<{ state: Kept | null }>()(() => ({ state: null }));

let wish: 'main' | 'all' = 'main';
const ask = () => navigator.serviceWorker.controller?.postMessage({ fill: wish });
export function fetchRest(): void {
  wish = 'all';
  ask();
}

const FIRST = 5000;
let pause = FIRST;
let timer: ReturnType<typeof setTimeout> | undefined;
const lacks = () => {
  const s = useOffline.getState().state;
  return !!s && (s.done < s.total || (wish === 'all' && s.rest.office + s.rest.nets > 0));
};

/**
 * Файлы качает работник sw.js, и он может не закончить: пропала связь или браузер его остановил, а Chrome делает это через пять минут.
 * Тогда просим ещё раз: после ошибки с каждым разом реже, а если работник просто замолчал, через полминуты.
 * Когда на диске нет места, повторять незачем: то же самое скачалось бы снова и снова.
 */
function hear(s: Kept): void {
  if (s.done > (useOffline.getState().state?.done ?? 0)) pause = FIRST;
  useOffline.setState({ state: s });
  clearTimeout(timer);
  if (!lacks() || s.full) return;
  timer = setTimeout(ask, s.busy ? 30_000 : pause);
  if (!s.busy) pause = Math.min(pause * 2, 300_000);
}

/** desk исполнится, когда на столе будет всё, что лежало в прошлый раз, и всё присланное */
export async function startOffline(desk: Promise<unknown>): Promise<void> {
  if (!import.meta.env.PROD || desktop || !('serviceWorker' in navigator)) return;
  let started = false;
  for (const e of ['pointerdown', 'keydown', 'drop']) addEventListener(e, () => { started = true; }, { once: true, capture: true });
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    // Работник прежней версии о rest не знает, а скоро его сменит новый
    if (e.data?.offline && e.data.rest) hear({ done: e.data.done, total: e.data.total, rest: e.data.rest, busy: e.data.busy, full: !!e.data.full });
  });
  addEventListener('online', () => {
    pause = FIRST;
    if (lacks()) ask();
  });
  const worker = await navigator.serviceWorker.register('./sw.js').catch(() => null);
  if (!worker) return;
  let met = false;
  const ready = async () => {
    if (met) return;
    met = true;
    await desk.catch(() => {});
    // Общую память для LibreOffice браузер даёт только после перезагрузки. Делаем её сразу, пока человек ничего не начал, и только если всё со стола вернётся.
    if (!crossOriginIsolated && !sessionStorage.getItem('listo.isolated') && !started && deskLasts()) {
      sessionStorage.setItem('listo.isolated', '1');
      location.reload();
      return;
    }
    const saver = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    if (saver) return;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(soon);
      soon = setTimeout(ask, 2500);
    };
    later();
    // Новая версия сайта сменяет работника, когда успеет: просьба, с которой обратились к прежнему, до него не дошла
    navigator.serviceWorker.addEventListener('controllerchange', later);
  };
  if (navigator.serviceWorker.controller) return void ready();
  navigator.serviceWorker.addEventListener('controllerchange', () => void ready(), { once: true });
  if (!worker.active) return;
  // Мог включиться, пока эта страница ещё ехала с сервера: такую он сам не заметит
  worker.active.postMessage({ claim: true });
  // А Safari её не отдаст, сколько ни проси: там помогает только перезагрузка
  setTimeout(() => void ready(), 1500);
}
