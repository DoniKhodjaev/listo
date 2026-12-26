import { create } from 'zustand';
import { apple, system } from '@/ui/system';
import { desktop } from './desktop';

/** Сайт ставится как программа: свой значок, своё окно, PDF по двойному щелчку. Как его поставить, зависит от браузера. */

type Offer = Event & { prompt(): Promise<unknown>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

/**
 * ask: браузер поставит сам, стоит попросить.
 * share: iPhone и iPad, кнопка «Поделиться». dock: Safari на Mac. menu: пункт в меню браузера на Android.
 */
export type Way = 'ask' | 'share' | 'dock' | 'menu';

export const useInstall = create<{ offer: Offer | null; done: boolean }>()(() => ({ offer: null, done: false }));

/** Открыт сайт, а не программа */
const web = !desktop && typeof document !== 'undefined';

/** Страница уже открыта как программа */
export const asApp = web && (['standalone', 'window-controls-overlay', 'minimal-ui'].some((m) => matchMedia(`(display-mode: ${m})`).matches) || !!(navigator as { standalone?: boolean }).standalone);

export function wayFor(agent: string, mac: boolean, touch: boolean): Way | null {
  if (/android/i.test(agent)) return 'menu';
  if (touch) return 'share';
  // Chrome, Edge и другие браузеры на Mac тоже называют себя Safari
  const version = /version\/(\d+)[\d.]* safari/i.exec(agent);
  return mac && version && +version[1] >= 17 ? 'dock' : null;
}

const other = web ? wayFor(navigator.userAgent, system === 'mac', apple && system === 'other') : null;
/** Каким способом можно поставить. null: никаким, или уже стоит */
export const useWay = (): Way | null => useInstall((s) => (!web || asApp || s.done ? null : s.offer ? 'ask' : other));

if (web) {
  addEventListener('beforeinstallprompt', (e) => {
    // Своя полоса браузера поверх работы ни к чему: предложим сами, там, где это не мешает
    e.preventDefault();
    useInstall.setState({ offer: e as Offer });
  });
  addEventListener('appinstalled', () => useInstall.setState({ offer: null, done: true }));
}

export async function install(): Promise<void> {
  const { offer } = useInstall.getState();
  if (!offer) return;
  await offer.prompt();
  // Второй раз тем же предложением воспользоваться нельзя: передумает — браузер пришлёт новое
  await offer.userChoice.catch(() => {});
  useInstall.setState({ offer: null });
}
