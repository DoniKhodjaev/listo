/** Запись файлов так, чтобы не потерять ни старый файл, ни новый. */
import { existsSync } from 'node:fs';
import { access, chmod, constants, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { say } from './words.mjs';

const windows = process.platform === 'win32';
let seq = 0;

/**
 * Windows не даёт подменить файл, пока его кто-нибудь читает: антивирус, поиск или OneDrive. Они отпускают его за доли
 * секунды, поэтому пробуем ещё. Кто держит дольше, тот открыл документ всерьёз, и об этом надо сказать.
 */
async function swap(temp, to) {
  const end = Date.now() + (windows ? 2000 : 0);
  for (let pause = 20; ; pause = Math.min(pause * 2, 250)) {
    try {
      return await rename(temp, to);
    } catch (e) {
      if (Date.now() >= end || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
    }
    await new Promise((ok) => setTimeout(ok, pause));
  }
}

/**
 * Сначала пишем рядом, потом подменяем: если свет погаснет посередине, старый файл уцелеет
 * @param {Set<string>} [unfinished] сюда попадает имя файла, который ещё пишется
 */
export async function put(file, bytes, unfinished) {
  // Ссылка на файл остаётся ссылкой: меняем то, на что она указывает
  const to = windows ? file : await realpath(file).catch(() => file);
  const old = await stat(to).catch(() => null);
  // Подмене всё равно, что сам файл защищён от записи: проверяем это сами
  if (old) await access(to, constants.W_OK);
  const temp = path.join(path.dirname(to), `${path.basename(to).slice(0, 60)}.${process.pid}-${++seq}.tmp`);
  unfinished?.add(temp);
  try {
    await writeFile(temp, bytes);
    // На флешке прав у файлов нет, и менять там нечего
    if (old) await chmod(temp, old.mode).catch(() => {});
    await swap(temp, to);
  } catch (e) {
    await rm(temp, { force: true }).catch(() => {});
    // В папке нельзя заводить новые файлы, но этот менять можно
    if (old && !windows && ['EACCES', 'EPERM'].includes(e.code)) return writeFile(to, bytes);
    throw e;
  } finally {
    unfinished?.delete(temp);
  }
}

/** Чего не дал сделать диск, словами */
export function why(e) {
  if (['EBUSY', 'EPERM', 'EACCES', 'EROFS'].includes(e.code)) return say().busy;
  if (e.code === 'ENOENT') return say().gone;
  if (e.code === 'ENOSPC') return say().full;
  return e.message;
}

/** Linux считает длину имени в байтах, а русская буква занимает два */
const LONGEST = process.platform === 'linux' ? 240 : Infinity;

export function safeName(name, longest = LONGEST) {
  const own = String(name).split(/[\\/]/).pop().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || say().file;
  const { name: stem, ext } = path.parse(own);
  let cut = [...stem];
  while (cut.length > 1 && Buffer.byteLength(cut.join('') + ext) > longest) cut = cut.slice(0, -1);
  return cut.join('') + ext;
}

/** Свободное имя в папке: одноимённые файлы не затираем */
export function freePath(folder, name) {
  const { name: stem, ext } = path.parse(safeName(name));
  for (let n = 1; ; n++) {
    const p = path.join(folder, n === 1 ? stem + ext : `${stem} (${n})${ext}`);
    if (!existsSync(p)) return p;
  }
}
