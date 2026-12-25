import { t } from '@/i18n';
import { quietly } from './db';

/** Файлы, которые положили на сайте или прислали из другой программы: приложение заберёт их, когда откроется */
type Parcel = { name: string; bytes: Uint8Array }[];

export async function leave(files: File[]): Promise<boolean> {
  const list: Parcel = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
  return !!(await quietly((d) => d.put('kv', list, 'incoming')));
}

/** Присланное через «Поделиться»: сложил sw.js, пока приложение ещё не открылось */
async function shared(): Promise<Parcel> {
  if (typeof caches === 'undefined' || !(await caches.has('ottisk-share').catch(() => false))) return [];
  const box = await caches.open('ottisk-share');
  const list: Parcel = [];
  for (const key of await box.keys()) {
    const r = (await box.match(key))!;
    list.push({ name: decodeURIComponent(r.headers.get('X-Name') ?? t('Файл')), bytes: new Uint8Array(await r.arrayBuffer()) });
  }
  await caches.delete('ottisk-share');
  return list;
}

export async function takeIncoming(): Promise<void> {
  const left = (await quietly(async (d) => {
    const x = await d.get('kv', 'incoming');
    if (x) await d.delete('kv', 'incoming');
    return x;
  })) as Parcel | undefined;
  const list = [...(left ?? []), ...(await shared().catch(() => []))];
  if (!list.length) return;
  const { addBytes } = await import('./desk');
  addBytes(list);
}
