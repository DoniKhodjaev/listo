import { kindOf } from '@/core/kinds';
import { desktop } from './desktop';

/** Файл, который принесли в окно. handle — его место на диске, если браузер о нём рассказал: туда можно сохранить правки. */
export interface Brought {
  file: File;
  handle?: FileSystemFileHandle;
}

type Item = DataTransferItem & { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> };
type Folder = FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> };

/** Из одной охапки берём не больше: каждый файл целиком лежит в памяти */
const MANY = 500;
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const sorted = <T extends { name: string }>(list: T[]) => list.sort((a, b) => names.compare(a.name, b.name));
/** Из папки берём то, что умеем открыть. Служебное и замки Word вида «~$Договор.docx» не трогаем. */
const ours = (name: string) => !/^(\.|~\$)/.test(name) && (kindOf(name) !== 'other' || /\.zip$/i.test(name));

/** Место на диске нужно только для записи поверх. Не ответил браузер сразу — обойдёмся без него. */
const soon = (p?: Promise<FileSystemHandle | null>) => (p ? Promise.race([p.catch(() => null), new Promise<null>((ok) => setTimeout(() => ok(null), 1500))]) : null);

async function* inFolder(dir: Folder): AsyncGenerator<Brought> {
  const all: FileSystemHandle[] = [];
  for await (const h of dir.values()) all.push(h);
  for (const h of sorted(all)) {
    if (h.kind === 'directory') { if (!h.name.startsWith('.')) yield* inFolder(h as Folder); }
    else if (ours(h.name)) yield { file: await (h as FileSystemFileHandle).getFile(), handle: h as FileSystemFileHandle };
  }
}

/** То же самое для браузеров, которые места на диске не показывают */
async function* inEntry(dir: FileSystemDirectoryEntry): AsyncGenerator<Brought> {
  const reader = dir.createReader();
  const all: FileSystemEntry[] = [];
  // Содержимое приходит порциями, последняя пустая
  for (let part: FileSystemEntry[] | null = null; !part || part.length;) all.push(...(part = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no))));
  for (const e of sorted(all)) {
    if (e.isDirectory) { if (!e.name.startsWith('.')) yield* inEntry(e as FileSystemDirectoryEntry); }
    else if (ours(e.name)) yield { file: await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no)) };
  }
}

export interface Drop {
  list: Brought[];
  /** Сколько среди брошенного было папок */
  folders: number;
  /** Взяли не всё: файлов слишком много */
  cut: boolean;
}

/** Что бросили в окно. Папки раскрываются со всем, что внутри. Вызывать прямо из события: потом браузер брошенное прячет. */
export async function brought(data: DataTransfer): Promise<Drop> {
  const items = [...data.items].filter((i) => i.kind === 'file').map((i: Item) => ({ file: i.getAsFile(), entry: i.webkitGetAsEntry?.(), place: desktop ? null : soon(i.getAsFileSystemHandle?.()) }));
  const out: Drop = { list: [], folders: 0, cut: false };
  const add = async (from: AsyncIterable<Brought>) => {
    for await (const x of from) {
      if (out.list.length >= MANY) return void (out.cut = true);
      out.list.push(x);
    }
  };
  for (const { file, entry, place } of items) {
    const handle = await place;
    if (!entry?.isDirectory) {
      if (file) out.list.push({ file, handle: handle?.kind === 'file' ? (handle as FileSystemFileHandle) : undefined });
      continue;
    }
    out.folders++;
    const before = out.list.length;
    if (handle) await add(inFolder(handle as Folder)).catch(() => { out.list.length = before; });
    if (out.list.length === before) await add(inEntry(entry as FileSystemDirectoryEntry));
  }
  return out;
}
