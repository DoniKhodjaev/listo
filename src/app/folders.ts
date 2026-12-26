import { desktop } from './desktop';

/** Папка: путь в приложении или папка, к которой человек дал доступ браузеру */
export type Place = string | FileSystemDirectoryHandle;
export interface Entry {
  name: string;
  size: number;
  time: number;
}

type Asks = {
  queryPermission(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
};
type Handle = FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> };

export const canPickFolder = () => !!desktop || 'showDirectoryPicker' in window;
export const placeName = (p: Place) => (typeof p === 'string' ? p.split(/[\\/]/).filter(Boolean).pop() ?? p : p.name);
export const samePlace = async (a: Place, b: Place) => (typeof a === 'string' || typeof b === 'string' ? a === b : a.isSameEntry(b));

export async function choosePlace(write: boolean): Promise<Place | null> {
  if (desktop) return desktop.chooseFolder();
  try {
    return await (window as unknown as { showDirectoryPicker(o: object): Promise<FileSystemDirectoryHandle> }).showDirectoryPicker({ mode: write ? 'readwrite' : 'read' });
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null;
    throw e;
  }
}

/** После перезагрузки страницы браузер просит подтвердить доступ ещё раз */
export async function allowed(p: Place | FileSystemFileHandle, write: boolean): Promise<boolean> {
  if (typeof p === 'string') return true;
  const mode = { mode: write ? 'readwrite' : 'read' } as const;
  const ask = p as unknown as Asks;
  return (await ask.queryPermission(mode)) === 'granted' || (await ask.requestPermission(mode)) === 'granted';
}

export async function listPlace(p: Place): Promise<Entry[]> {
  if (typeof p === 'string') return desktop!.listFolder(p);
  const out: Entry[] = [];
  for await (const h of (p as Handle).values()) {
    if (h.kind !== 'file') continue;
    const f = await (h as FileSystemFileHandle).getFile();
    out.push({ name: f.name, size: f.size, time: f.lastModified });
  }
  return out;
}

export async function readFrom(p: Place, name: string): Promise<Uint8Array> {
  if (typeof p === 'string') return new Uint8Array(await desktop!.readFile(`${p}/${name}`));
  return new Uint8Array(await (await (await p.getFileHandle(name)).getFile()).arrayBuffer());
}

async function freeName(p: FileSystemDirectoryHandle, name: string): Promise<string> {
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 1; ; n++) {
    const next = n === 1 ? name : `${stem} (${n})${ext}`;
    try {
      await p.getFileHandle(next);
    } catch (e) {
      if ((e as Error).name === 'NotFoundError') return next;
      if ((e as Error).name !== 'TypeMismatchError') throw e;
    }
  }
}

/** Записать файлы. Одноимённые не затираем: новый получает номер. Возвращает, куда легло. */
export async function writeTo(p: Place, files: { name: string; bytes: Uint8Array }[]): Promise<string[]> {
  if (typeof p === 'string') return desktop!.saveMany(p, files.map((f) => ({ name: f.name, bytes: f.bytes })));
  const out: string[] = [];
  for (const f of files) {
    const name = await freeName(p, f.name);
    const w = await (await p.getFileHandle(name, { create: true })).createWritable();
    await w.write(f.bytes as FileSystemWriteChunkType);
    await w.close();
    out.push(name);
  }
  return out;
}
