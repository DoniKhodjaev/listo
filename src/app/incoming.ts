import { t } from '@/i18n';
import { awake, quietly, uid } from './db';
import type { DeskFile } from './desk';
import type { Brought } from './drop';

/** Файл, который положили на сайте или прислали из другой программы: приложение заберёт его, когда откроется */
interface Parcel { id: string; name: string; bytes: Uint8Array; handle?: FileSystemFileHandle; drop(): Promise<unknown> }

const LEFT = 'incoming:';

export async function leave(files: Brought[]): Promise<boolean> {
  const list = await Promise.all(files.map(async ({ file, handle }) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), handle })));
  return (await awake()) && !!(await quietly(async (d) => {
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

/** Положить посылки на стол. Из хранилища они уходят, только когда лежат на столе и сохранены: страницу в эту минуту могут перезагрузить. */
async function unpack(list: Parcel[]): Promise<DeskFile[]> {
  if (!list.length) return [];
  const { addBytes, fileById, whenStored } = await import('./desk');
  addBytes(list.filter((x) => !fileById(x.id)));
  void whenStored().then(() => list.forEach((x) => void x.drop().catch(() => {})));
  return list.flatMap((x) => fileById(x.id) ?? []);
}

/** Возвращает то, чем поделились: это сразу открываем */
export async function takeIncoming(): Promise<DeskFile[]> {
  const site = left().then((list) => unpack(list ?? []));
  // Хранилище молчит или едва поворачивается: оставленное на сайте ляжет на стол, когда придёт
  if (await awake()) await site;
  return unpack(await shared().catch(() => []));
}
