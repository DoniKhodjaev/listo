// Запуск. Если Listo уже открыт, второй экземпляр отдаёт ему свой файл (событие second-instance) и сразу закрывается.
import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { home } from './home.mjs';

// Программе из Microsoft Store имя даёт сам пакет
if (!process.windowsStore) app.setAppUserModelId('io.github.donikhodjaev.listo');
const data = process.env.LISTO_DATA || home(app.getPath('appData'), path.dirname(process.execPath), app.isPackaged, undefined, process.windowsStore);
mkdirSync(data, { recursive: true });
app.setPath('userData', data);

if (app.requestSingleInstanceLock()) await import('./main.mjs');
else app.quit();
