// Запуск. Если Listo уже открыт, второй экземпляр отдаёт ему свой файл (событие second-instance) и сразу закрывается.
import { app } from 'electron';
import { spawn } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { home } from './home.mjs';

// Программе из Microsoft Store имя даёт сам пакет
if (!process.windowsStore) app.setAppUserModelId('io.github.donikhodjaev.listo');
const data = process.env.LISTO_DATA || home(app.getPath('appData'), path.dirname(process.execPath), app.isPackaged, undefined, process.windowsStore);
mkdirSync(data, { recursive: true });
app.setPath('userData', data);

// После двух дефисов стоят слова команды: их добавляет команда listo, desktop/win/Command.cs и desktop/unix/listo
const dash = process.argv.indexOf('--');
const words = dash > 0 ? process.argv.slice(dash + 1) : null;
if (words && forWindow(words)) {
  openWindow(words);
  app.exit();
} else if (words) (await import('./terminal.mjs')).terminal(words, data);
else if (app.requestSingleInstanceLock()) await import('./main.mjs');
else app.quit();

/** listo без слов и listo договор.pdf открывают обычное окно. В именах команд нет ни точек, ни косых черт, с файлом их не спутать */
function forWindow(list) {
  const seen = process.platform !== 'linux' || process.env.DISPLAY || process.env.WAYLAND_DISPLAY;
  return !!seen && list.every((w) => /[./\\]/.test(w) && statSync(w, { throwIfNoEntry: false })?.isFile());
}

/** Окно живёт дольше команды, поэтому открывает его отдельный процесс. Экран, без которого обходится команда, ему нужен */
function openWindow(files) {
  const bundle = app.isPackaged && /^(.+\.app)\/Contents\/MacOS\//.exec(process.execPath)?.[1];
  const [exe, before] = bundle ? ['open', ['-a', bundle]] : [process.env.APPIMAGE ?? process.execPath, process.argv.slice(1, dash).filter((x) => !x.startsWith('--ozone-platform='))];
  spawn(exe, [...before, ...files], { detached: true, stdio: 'ignore' }).unref();
}
