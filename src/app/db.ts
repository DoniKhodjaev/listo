import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { t } from '@/i18n';

export interface StoredFile {
  id: string;
  name: string;
  bytes: Uint8Array;
  added: number;
  path?: string;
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
  db ??= openDB<Schema>('ottisk', 1, {
    upgrade(d) {
      d.createObjectStore('files', { keyPath: 'id' });
      d.createObjectStore('assets', { keyPath: 'id' });
      d.createObjectStore('kv');
    },
  });
  return db;
}

/** Личный режим браузера может запретить хранилище: приложение должно жить и без него */
export async function quietly<T>(fn: (d: IDBPDatabase<Schema>) => Promise<T>): Promise<T | undefined> {
  try {
    return await fn(await database());
  } catch (e) {
    console.warn(t('Хранилище недоступно'), e);
    return undefined;
  }
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
