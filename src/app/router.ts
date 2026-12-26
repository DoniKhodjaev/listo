import { useSyncExternalStore } from 'react';

/** Адреса после решётки: приложение открывается с любого хостинга и с диска */
const read = () => decodeURIComponent(location.hash.replace(/^#\/?/, ''));

export function useRoute(): string[] {
  const path = useSyncExternalStore(
    (cb) => {
      addEventListener('hashchange', cb);
      return () => removeEventListener('hashchange', cb);
    },
    read,
    () => '',
  );
  return path.split('/').filter(Boolean);
}

/** Страницу прокручивает окно, а там, где есть мышь, body (app.css). Второму прокручивать нечего, и он не двигается. */
const both = () => [document.documentElement, document.body];
export const scrollPage = (by: number) => both().forEach((e) => e.scrollBy(0, by));
export const scrollTop = () => both().forEach((e) => e.scrollTo(0, 0));

export const go = (path: string) => {
  location.hash = path.startsWith('/') ? path : '/' + path;
};
