import { create } from 'zustand';
import { notesOf } from '@/author';
import { t } from '@/i18n';
import { desktop, type Release } from './desktop';
import { useSettings } from './settings';
import { toast } from './toast';
import { startUpdate } from './update';

/** Новая версия программы. Номер узнаёт сама программа (desktop/latest.mjs), здесь решаем, когда спросить и что показать. */

const KEY = 'listo.news';
const DAY = 86_400_000;

interface News {
  /** Когда спрашивали в последний раз */
  at: number;
  found: Release | null;
  /** О какой версии уже сказали сообщением: второй раз не повторяем, в настройках она видна и так */
  told?: string;
}

function load(): News {
  try {
    return { at: 0, found: null, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { at: 0, found: null };
  }
}

const useStore = create<News>()(() => load());
const keep = (patch: Partial<News>) => {
  useStore.setState(patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(useStore.getState()));
  } catch {
    /* хранилище закрыто: спросим ещё раз при следующем запуске */
  }
};

export function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('-')[0].split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  // Стоит пробная версия, а готовая с тем же номером уже вышла
  return b.includes('-') && !a.includes('-');
}

/** Версия новее той, что стоит. После обновления сама станет не новее и пропадёт. */
const fresh = (found: Release | null) => (desktop && found && newer(found.version, desktop.version) ? found : null);
export const useNews = (): Release | null => useStore((s) => fresh(s.found));

export const getRelease = (r: Release) => void window.open(r.file);
export const readRelease = (r: Release) => void window.open(r.page);

/** Спросить сейчас. Возвращает версию, если она новее нашей */
export async function askNews(): Promise<Release | null> {
  const found = await desktop!.latest();
  keep({ at: Date.now(), found });
  return fresh(found);
}

async function look(): Promise<void> {
  // Часы компьютера могли спешить, а потом их поправили: прошлый раз окажется в будущем
  if (!useSettings.getState().news || Math.abs(Date.now() - useStore.getState().at) < DAY) return;
  // Нет интернета или GitHub занят: не беда, спросим через час
  const r = await askNews().catch(() => null);
  if (!r || r.version === useStore.getState().told) return;
  keep({ told: r.version });
  const act = r.self ? { label: t('Обновить'), run: () => void startUpdate(r) } : { label: t('Скачать'), run: () => getRelease(r) };
  toast(t`Вышла новая версия: Listo ${r.version}`, { action: act, ms: 20_000 });
}

/** Программу обновили: говорим об этом один раз */
function sayRenewed(): void {
  const now = desktop!.version;
  let was: string | null;
  try {
    was = localStorage.getItem('listo.version');
    localStorage.setItem('listo.version', now);
  } catch {
    return;
  }
  if (was && newer(now, was)) toast(t`Listo обновлён до версии ${now}`, { kind: 'good', action: { label: t('Что нового'), run: () => void window.open(notesOf(now)) }, ms: 12_000 });
}

export function startNews(): void {
  if (!desktop) return;
  sayRenewed();
  if (desktop.store) return;
  // Сначала пусть откроется то, ради чего человек пришёл
  setTimeout(() => void look(), 5000);
  setInterval(() => void look(), 3_600_000);
}
