import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { t } from '@/i18n';

export interface StoredFile {
  id: string;
  name: string;
  bytes: Uint8Array;
  added: number;
  /** Откуда файл: путь в программе или ключ, который дал браузер, и отпечаток того, что там лежит. Подробно: disk.ts */
  path?: string;
  handle?: FileSystemFileHandle;
  disk?: string;
  healed?: string;
}

export interface Asset {
  id: string;
  type: 'signature' | 'stamp' | 'clip' | 'image' | 'font' | 'certificate';
  name: string;
  bytes: Uint8Array;
  mime: string;
  /** Размер по умолчанию на странице, пункты */
  width: number;
  height: number;
  added: number;
  /** Чем сделано, чтобы можно было поправить: настройки печати или подписи */
  spec?: unknown;
}

interface Schema extends DBSchema {
  files: { key: string; value: StoredFile };
  assets: { key: string; value: Asset };
  kv: { key: string; value: unknown };
}

let db: Promise<IDBPDatabase<Schema>> | null = null;

export function database(): Promise<IDBPDatabase<Schema>> {
  db ??= openDB<Schema>('listo', 1, {
    upgrade(d) {
      d.createObjectStore('files', { keyPath: 'id' });
      d.createObjectStore('assets', { keyPath: 'id' });
      d.createObjectStore('kv');
    },
  }).then((d) => bring(d as unknown as IDBPDatabase).catch(console.warn).then(() => d));
  return db;
}

/** До версии 1.1 программа называлась Ottisk. Файлы, библиотека и сценарии переезжают под новое имя при первом запуске. */
async function bring(to: IDBPDatabase): Promise<void> {
  const before = 'ottisk';
  if (!(await indexedDB.databases?.())?.some((x) => x.name === before)) return;
  const from = await openDB(before);
  for (const store of from.objectStoreNames) for (const key of await from.getAllKeys(store)) {
    // По одному: на столе могут лежать сотни мегабайт. Рядом может переезжать и вторая вкладка.
    const value: unknown = await from.get(store, key);
    if (value !== undefined && (await to.getKey(store, key)) === undefined) await to.put(store, value, store === 'kv' ? key : undefined);
    await from.delete(store, key);
  }
  from.close();
  // Прежняя версия, открытая в другой вкладке, задержит удаление. Ждать её незачем.
  void deleteDB(before).catch(() => {});
}

let shut = false;
/** Всё стёрли в другой вкладке: до перезагрузки сюда ничего больше не попадёт */
export const closeDb = () => void (shut = true);

/** Личный режим браузера может запретить хранилище: приложение должно жить и без него */
export async function quietly<T>(fn: (d: IDBPDatabase<Schema>) => Promise<T>): Promise<T | undefined> {
  if (shut) return undefined;
  try {
    return await fn(await database());
  } catch (e) {
    console.warn(t('Хранилище недоступно'), e);
    return undefined;
  }
}

/* ---------- Когда хранилище молчит ---------- */

/**
 * В Safari до версии 27 хранилище держит вкладка, которая уснула посреди записи: остальным не отвечает ничего, даже чтение,
 * и так до получаса (bugs.webkit.org/315804). Столько человек ждать не должен. Где без сохранённого можно обойтись,
 * ждём недолго и работаем дальше, а прочитанное с опозданием ложится на своё место.
 */
const PATIENCE = 4000;
let silent = false;
/** Последний вопрос к хранилищу остался без ответа */
export const isSilent = () => silent;

/** Ответ хранилища, если он придёт вовремя */
export const soon = <T>(answer: Promise<T>): Promise<T | undefined> => new Promise((ok) => {
  // Уже ясно, что оно молчит: ждать ещё раз незачем
  const timer = setTimeout(() => { silent = true; ok(undefined); }, silent ? 0 : PATIENCE);
  void answer.then((x) => { clearTimeout(timer); silent = false; ok(x); });
});

let asking: Promise<boolean> | null = null;
/** Отвечает ли оно сейчас. Спрашиваем о пустяке: если хранилище никто не держит, это миллисекунды. */
export const awake = (): Promise<boolean> => (asking ??= soon(quietly((d) => d.getKey('kv', 'order')).then(() => true)).then((x) => !!x).finally(() => { asking = null; }));

let asked = false;
/** Просим браузер не стирать стол и библиотеку, когда на диске станет тесно. Firefox спросил бы об этом самого человека, поэтому его не трогаем. */
export function stay(): void {
  if (asked || typeof navigator === 'undefined' || /firefox/i.test(navigator.userAgent)) return;
  asked = true;
  void navigator.storage?.persist?.().catch(() => {});
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
