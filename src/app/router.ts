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

export const go = (path: string) => {
  location.hash = path.startsWith('/') ? path : '/' + path;
};
