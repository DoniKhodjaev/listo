import { t } from '@/i18n';
import { quietly, uid } from './db';
import type { DeskFile } from './desk';
import type { Brought } from './drop';

/** Файл, который положили на сайте или прислали из другой программы: приложение заберёт его, когда откроется */
interface Parcel { id: string; name: string; bytes: Uint8Array; handle?: FileSystemFileHandle; drop(): Promise<unknown> }

const LEFT = 'incoming:';

export async function leave(files: Brought[]): Promise<boolean> {
  const list = await Promise.all(files.map(async ({ file, handle }) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), handle })));
  return !!(await quietly(async (d) => {
    const tx = d.transaction('kv', 'readwrite');
    // Ключи идут по порядку, и файлы лягут на стол так же, как их выбрали
    await Promise.all([...list.map((x, i) => tx.store.put(x, `${LEFT}${Date.now()}-${String(i).padStart(4, '0')}-${uid()}`)), tx.done]);
    return true;
  }));
}

/** Оставленное на сайте */
const left = () => quietly(async (d) => {
  const keys = await d.getAllKeys('kv', IDBKeyRange.bound(LEFT, `${LEFT}\uffff`));
  return Promise.all(keys.map(async (key): Promise<Parcel> => ({ ...((await d.get('kv', key)) as Pick<Parcel, 'name' | 'bytes' | 'handle'>), id: key.split('-').pop()!, drop: () => d.delete('kv', key) })));
});

/** Присланное через «Поделиться»: сложил sw.js, пока приложение ещё не открылось */
async function shared(): Promise<Parcel[]> {
  if (typeof caches === 'undefined' || !(await caches.has('listo-share'))) return [];
  const box = await caches.open('listo-share');
  const list = await Promise.all((await box.keys()).map(async (key): Promise<Parcel[]> => {
    const r = await box.match(key);
    return r ? [{ id: key.url.split('/').pop()!, name: decodeURIComponent(r.headers.get('X-Name') ?? t('Файл')), bytes: new Uint8Array(await r.arrayBuffer()), drop: () => box.delete(key) }] : [];
  }));
  return list.flat();
}

/** Присланное уходит из хранилища, только когда оно уже лежит на столе и сохранено: страницу в эту минуту могут перезагрузить. Возвращает то, чем поделились. */
export async function takeIncoming(): Promise<DeskFile[]> {
  const sent = await shared().catch(() => []);
  const list = [...((await left()) ?? []), ...sent];
  if (!list.length) return [];
  const { addBytes, fileById, whenStored } = await import('./desk');
  addBytes(list.filter((x) => !fileById(x.id)));
  await whenStored();
  await Promise.all(list.map((x) => x.drop().catch(() => {})));
  return sent.flatMap((x) => fileById(x.id) ?? []);
}
