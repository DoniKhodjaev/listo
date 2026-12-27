/** Папка, где программа держит файлы со стола, библиотеку и настройки. */
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const README = 'Listo keeps your files and settings here. Delete this folder and Listo forgets everything: files on the desk, library, workflows and settings.\r\n\r\nЗдесь файлы и настройки Listo. Удалите эту папку, чтобы он забыл всё: файлы на столе, библиотеку, сценарии и настройки.\r\n';

/** До версии 1.1 программа называлась Ottisk. Её папка получает новое имя, и всё сделанное остаётся на месте. */
function take(now, before) {
  if (existsSync(now) || !existsSync(before)) return now;
  try {
    renameSync(before, now);
    return now;
  } catch {
    // Папку держит другая программа: поработаем в прежней, а переименуем в следующий раз
    return before;
  }
}

/** Здесь всё, что сделал человек: стол, библиотека, настройки и скачанные словари. Остальное Chromium соберёт заново */
const WORK = ['IndexedDB', 'Local Storage', 'WebStorage', 'dictionaries', 'window.json', 'access.json', 'workflows.json'];

/**
 * Программе из Microsoft Store нужна своя папка. Новые файлы Windows складывает ей отдельно от настоящих,
 * и если бы она делила папку с программой, поставленной с сайта, их базы испортили бы друг друга.
 * Сделанное раньше она в первый раз копирует к себе, а у той всё остаётся на месте.
 */
function own(now, before) {
  // Файл lockfile есть, пока та программа открыта: копировать базу, в которую пишут, нельзя
  if (existsSync(now) || !existsSync(before) || existsSync(path.join(before, 'lockfile'))) return now;
  const half = `${now}.new`;
  try {
    rmSync(half, { recursive: true, force: true });
    for (const name of WORK) if (existsSync(path.join(before, name))) cpSync(path.join(before, name), path.join(half, name), { recursive: true, filter: (f) => path.basename(f) !== 'LOCK' });
    renameSync(half, now);
  } catch {
    // Не хватило места или файл занят: начнём с чистого стола
    rmSync(half, { recursive: true, force: true });
  }
  return now;
}

/** Программа из архива, а не установленная: рядом с ней нет программы удаления */
export const portable = (beside, windows = process.platform === 'win32') => windows && !readdirSync(beside).some((n) => /^Uninstall .+\.exe$/i.test(n));

/**
 * Программа из архива держит свои данные рядом с собой, на той же флешке.
 * В macOS и Linux такой программы нет, а внутрь самой Listo.app писать нельзя: это портит её подпись.
 * @param {string} appData папка системы для данных программ
 * @param {string} beside папка, где лежит сама программа
 * @param {boolean} store программа из Microsoft Store
 */
export function home(appData, beside, packaged, windows = process.platform === 'win32', store = false) {
  if (store) return own(path.join(appData, 'Listo Store'), path.join(appData, 'Listo'));
  const common = () => take(path.join(appData, packaged ? 'Listo' : 'Listo dev'), path.join(appData, packaged ? 'Ottisk' : 'Ottisk dev'));
  if (!packaged || !portable(beside, windows)) return common();
  const near = take(path.join(beside, 'listo-data'), path.join(beside, 'ottisk-data'));
  try {
    mkdirSync(near, { recursive: true });
    writeFileSync(path.join(near, 'readme.txt'), README);
    return near;
  } catch {
    // Архив распаковали туда, куда писать нельзя
    return common();
  }
}
