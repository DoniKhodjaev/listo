/** Папка, где программа держит файлы со стола, библиотеку и настройки. */
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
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

/**
 * Программа из архива держит свои данные рядом с собой, на той же флешке. Установленную узнаём по программе удаления.
 * @param {string} appData папка Windows для данных программ
 * @param {string} beside папка, где лежит сама программа
 */
export function home(appData, beside, packaged) {
  const common = () => take(path.join(appData, packaged ? 'Listo' : 'Listo dev'), path.join(appData, packaged ? 'Ottisk' : 'Ottisk dev'));
  if (!packaged || readdirSync(beside).some((n) => /^Uninstall .+\.exe$/i.test(n))) return common();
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
