import { create } from 'zustand';
import { guessLang, lang, setLang, type Lang } from '@/i18n';
import { FIRST_LANGS } from '@/services/langs';
import { desktop } from './desktop';
import { defaultWorkers, pool } from '@/worker/client';

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  /** Пока человек не выбрал сам, язык подсказывает браузер */
  lang?: Lang;
  /** Имя для пометок и подписей */
  author: string;
  /** Куда вернуть подписанное: попадает в запрос на подпись */
  email?: string;
  /** Пока человек не выбрал сам, распознаём на языке программы */
  ocrLangs?: string[];
  workers: number;
  /** Помнить файлы на столе между запусками */
  remember: boolean;
  /** Программа сама узнаёт о новых версиях */
  news: boolean;
  /** Предложение поставить сайт как программу закрыли */
  noTip?: boolean;
  favorites: string[];
  recentTools: string[];
  /** Последние настройки каждого инструмента */
  options: Record<string, Record<string, unknown>>;
  /** Папка для результатов в приложении */
  folder: string;
  /** Языковая модель для пересказа и вопросов */
  model?: string;
}

const KEY = 'listo.settings';
const initial: Settings = {
  theme: 'system',
  author: '',
  workers: defaultWorkers,
  remember: true,
  news: true,
  favorites: [],
  recentTools: [],
  options: {},
  folder: '',
};

function load(): Settings {
  try {
    return { ...initial, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return initial;
  }
}

export const useSettings = create<Settings>()(() => load());

export const ocrLangs = (): string[] => useSettings.getState().ocrLangs ?? [...FIRST_LANGS];

export function setSettings(patch: Partial<Settings>): void {
  useSettings.setState(patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(useSettings.getState()));
  } catch {
    /* хранилище закрыто: настройки проживут до закрытия вкладки */
  }
  if (patch.theme) applyTheme();
  if (patch.lang && patch.lang !== lang()) void applyLang();
  if (patch.workers) pool.resize(patch.workers);
  if (patch.workers || patch.ocrLangs) tellWindow();
}

const dark = typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-color-scheme: dark)');

export function applyTheme(): void {
  const { theme } = useSettings.getState();
  document.documentElement.dataset.theme = theme === 'system' ? (dark?.matches ? 'dark' : 'light') : theme;
  // Полоса браузера на телефоне следует за выбранной темой, а не только за системной
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')) m.content = (theme === 'system' ? m.media.includes('dark') : theme === 'dark') ? '#000000' : '#f5f5f7';
  tellWindow();
}

export async function applyLang(): Promise<void> {
  // Окно узнаёт язык первым: экран перерисуется сразу, как он сменится, и спросит окно о меню Проводника
  tellWindow();
  await setLang(useSettings.getState().lang ?? desktop?.lang ?? guessLang());
  document.documentElement.lang = lang();
}

/** Рамка окна программы и её меню следуют за темой и языком страницы, а команда в терминале за остальным */
function tellWindow(): void {
  const { theme, lang, workers, ocrLangs } = useSettings.getState();
  desktop?.look({ theme, lang: lang ?? desktop.lang, chosen: !!lang, workers, ocrLangs });
}

export function startSettings(): void {
  applyTheme();
  // Настройки поменяли в другой вкладке или на сайте
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY && e.key !== null) return;
    useSettings.setState(load(), true);
    applyTheme();
    pool.resize(useSettings.getState().workers);
    if ((useSettings.getState().lang ?? guessLang()) !== lang()) void applyLang();
  });
  dark?.addEventListener('change', applyTheme);
  pool.resize(useSettings.getState().workers);
}

export function rememberTool(id: string): void {
  const { recentTools } = useSettings.getState();
  setSettings({ recentTools: [id, ...recentTools.filter((x) => x !== id)].slice(0, 6) });
}

export function toggleFavorite(id: string): void {
  const { favorites } = useSettings.getState();
  setSettings({ favorites: favorites.includes(id) ? favorites.filter((x) => x !== id) : [...favorites, id] });
}
