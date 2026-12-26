import { UserError } from '@/core/env';
import { extOf } from '@/core/kinds';
import { t } from '@/i18n';
import { touch } from '@/ui/system';
import { desktop } from './desktop';
import type { Brought } from './drop';
import { allowed } from './folders';
import { isAbort } from './toast';

/**
 * Место файла на диске. В программе это путь, а в браузере ключ, который выдают Chrome и Edge вместе с открытым файлом.
 * По нему правки ложатся поверх исходного файла, а не копией в загрузки. Firefox и Safari таких ключей не дают.
 */
export interface Spot {
  path?: string;
  handle?: FileSystemFileHandle;
}

type Pickers = {
  showOpenFilePicker?(o: object): Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?(o: object): Promise<FileSystemFileHandle>;
};
const pickers = () => window as Pickers;

export const hasPlace = (f?: Spot) => !!(desktop ? f?.path : f?.handle);
/** Есть ли у браузера окно «Сохранить как» */
export const canSaveAs = () => !!desktop || !!pickers().showSaveFilePicker;

/** Отпечаток файла: длина и сумма по выборке байтов. Хватает, чтобы не перепутать версии. */
export function markOf(b: Uint8Array): string {
  let h = 2166136261;
  const step = Math.max(1, Math.floor(b.length / 8192));
  for (let i = 0; i < b.length; i += step) h = Math.imul(h ^ b[i], 16777619);
  return `${b.length}.${h >>> 0}`;
}

/** Файл на столе уже другой, а на диске всё ещё прежний. То, что мы починили сами, правкой не считаем. */
export function isUnsaved(f?: Spot & { bytes: Uint8Array; disk?: string; healed?: string }): boolean {
  if (!f?.disk || !hasPlace(f)) return false;
  const now = markOf(f.bytes);
  return now !== f.disk && now !== f.healed;
}

/** Список вида «image/*,.heic,.pdf» на языке окна выбора */
const kinds = (accept: string) => {
  const parts = accept.split(',');
  const ext = parts.filter((x) => x.startsWith('.'));
  return { ...(parts.includes('image/*') && { 'image/*': [] }), ...(ext.length && { 'application/x-listo': ext }) };
};

/** Выбрать файлы так, чтобы браузер рассказал и об их месте. null — такого окна в этом браузере нет. */
export async function pickFiles(accept = ''): Promise<Brought[] | null> {
  // На телефоне обычный выбор удобнее: в нём есть камера и галерея
  if (desktop || !pickers().showOpenFilePicker || touch) return null;
  try {
    const list = await pickers().showOpenFilePicker!({ multiple: true, ...(accept && { types: [{ accept: kinds(accept) }] }) });
    return await Promise.all(list.map(async (handle) => ({ file: await handle.getFile(), handle })));
  } catch (e) {
    if (isAbort(e)) return [];
    console.warn(e);
    return null;
  }
}

/** Спросить, куда сохранить. null — человек передумал. */
export async function askPlace(name: string): Promise<FileSystemFileHandle | null> {
  try {
    return await pickers().showSaveFilePicker!({ suggestedName: name, types: [{ accept: kinds(`.${extOf(name)}`) }] });
  } catch (e) {
    if (isAbort(e)) return null;
    throw e;
  }
}

/** Файл на диске с тех пор поменяли в другой программе. Прочитать его не вышло — разберётся сама запись. */
export async function isChanged(f: Spot & { disk?: string }): Promise<boolean> {
  if (!f.disk) return false;
  const now = await (desktop ? desktop.readFile(f.path!) : f.handle!.getFile().then((x) => x.arrayBuffer())).catch(() => null);
  return !!now && markOf(new Uint8Array(now)) !== f.disk;
}

/** Спросить разрешение на запись. Спрашиваем до работы: браузер помнит о щелчке всего несколько секунд. */
export const mayWrite = async (f: Spot) => !!desktop || (await allowed(f.handle!, true));

/** Записать поверх того, что лежит на этом месте. Возвращает, как это место назвать человеку. */
export async function writePlace(f: Spot, bytes: Uint8Array): Promise<string> {
  if (desktop) {
    await desktop.writeFile(f.path!, bytes);
    return f.path!;
  }
  try {
    // Браузер пишет во временный файл и подменяет им прежний, только когда всё дошло до диска
    const w = await f.handle!.createWritable();
    await w.write(bytes as FileSystemWriteChunkType).catch(async (e) => { await w.abort().catch(() => {}); throw e; });
    await w.close();
  } catch (e) {
    const { name } = e as Error;
    if (name === 'NotFoundError') throw new UserError(t('Файла на прежнем месте больше нет: его удалили, переименовали или перенесли. Сохраните документ как новый файл.'));
    if (name === 'NoModificationAllowedError' || name === 'InvalidStateError') throw new UserError(t('Файл занят другой программой. Закройте его там и сохраните ещё раз.'));
    throw e;
  }
  return f.handle!.name;
}
