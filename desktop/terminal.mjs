// Listo без окна. Команду из терминала выполняет невидимая страница теми же инструментами, что и в окне: src/terminal
import { app, BrowserWindow, ipcMain, protocol, session } from 'electron';
import { createReadStream, createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { isatty, WriteStream } from 'node:tty';
import { why } from './disk.mjs';
import { here, HOST, SCHEME, serve, version } from './files.mjs';
import { Named } from './named.mjs';
import { Shelf } from './shelf.mjs';
import { stampTime, urlToPdf } from './web.mjs';
import { knows, say, speak, tongue } from './words.mjs';

/**
 * @param {string[]} words слова команды: всё, что стоит после двух дефисов
 * @param {string} data папка, где программа держит сделанное человеком
 */
export function terminal(words, data) {
  const cwd = process.cwd();
  const named = new Named(words, cwd);
  const errors = voice();
  const { out, err, width } = screen(errors);
  let win = null;

  /* ---------- Экран ---------- */

  // Программа, которая читала вывод, могла закрыться раньше: listo tools | head. Работу это не отменяет
  for (const s of [process.stdout, errors]) s.on('error', () => {});
  const write = (stream, what) => new Promise((ok) => { stream.write(what, () => ok()); });
  // До этого знака помощник для Windows вывод пропускает: там пустая строка, которую Electron печатает сам
  if (process.platform === 'win32' && process.env.LISTO_SCREEN) void write(process.stdout, '\0');
  /** В имени файла может оказаться команда для терминала: перекрасить экран или стереть его */
  const plain = (text) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '?');
  /** Сколько знаков занимает строка с ходом работы */
  let drawn = 0;
  const wipe = async () => {
    if (drawn) await write(errors, `\r${' '.repeat(drawn)}\r`);
    drawn = 0;
  };
  function progress(share, label) {
    const line = [...`${String(Math.floor(share * 100)).padStart(3)}%  ${plain(label ?? '')}`].slice(0, width).join('');
    void write(errors, `\r${line}${' '.repeat(Math.max(0, drawn - line.length))}`);
    drawn = line.length;
  }

  /* ---------- Конец ---------- */

  let over = false;
  async function leave(code) {
    if (over) return;
    over = true;
    await wipe();
    // Пустая запись ждёт, пока уйдёт всё, что написано раньше
    await Promise.all([write(process.stdout, ''), write(errors, '')]);
    app.exit(code);
  }
  function cut() {
    named.drop();
    void leave(130);
  }
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, cut);
  // В macOS и Linux эти сигналы вскоре после запуска забирает себе Electron и просит программу закрыться
  app.on('before-quit', (e) => {
    e.preventDefault();
    cut();
  });
  const fail = async (text) => {
    // Команду прервали, и страница закрылась на полуслове: это не ошибка
    if (over) return;
    await wipe();
    await write(errors, `${text}\n`);
    await leave(1);
  };

  /* ---------- Что может страница ---------- */

  const shown = (p) => {
    const near = path.relative(cwd, p);
    return near && !near.startsWith('..') && !path.isAbsolute(near) ? near : p;
  };
  const api = {
    find: (word) => named.find(word),
    read: (p) => named.read(p),
    async input() {
      const parts = [];
      // process.stdin у Electron в Windows всегда пустой
      for await (const part of createReadStream('', { fd: 0, autoClose: false })) parts.push(part);
      return new Uint8Array(Buffer.concat(parts));
    },
    target: (word) => named.target(word),
    save: async (o, bytes) => shown(await named.save(o, bytes)),
    async print(what) {
      if (out || err) await wipe();
      await write(process.stdout, typeof what === 'string' ? `${out ? plain(what) : what}\n` : Buffer.from(what.buffer, what.byteOffset, what.length));
    },
    async complain(text) {
      await wipe();
      await write(errors, `${err ? plain(text) : text}\n`);
    },
    workflows: () => readFile(path.join(data, 'workflows.json')).then((b) => new Uint8Array(b), () => null),
    urlToPdf,
    stampTime,
  };
  const mine = (e) => !over && e.sender === win?.webContents && e.senderFrame?.url.startsWith(`app://${HOST}/`);
  ipcMain.on('terminal', (e) => {
    e.returnValue = mine(e) ? { words, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('LISTO_'))), screen: { out, err, width }, version, ...look() } : null;
  });
  ipcMain.handle('terminal', async (e, name, ...args) => {
    if (!mine(e) || !Object.hasOwn(api, name)) return { failed: say().noAccess };
    try {
      return { value: await api[name](...args) };
    } catch (x) {
      return { failed: why(x) };
    }
  });
  ipcMain.on('terminal-progress', (e, share, label) => { if (mine(e) && err) progress(share, label); });
  ipcMain.on('terminal-exit', (e, code) => { if (mine(e)) void leave(code); });

  /* ---------- Невидимая страница ---------- */

  function look() {
    const { LISTO_LANG: asked } = process.env;
    let kept = {};
    try { kept = JSON.parse(readFileSync(path.join(data, 'window.json'), 'utf8')); } catch { /* окно ещё не открывали */ }
    const lang = knows(asked) ? asked : tongue(kept.lang, app.getPreferredSystemLanguages());
    speak(lang);
    return { lang, settings: { workers: kept.workers, ocrLangs: kept.ocrLangs } };
  }

  // Рядом может быть открыто окно, а может работать ещё десяток таких же команд: у каждой своя папка для временного
  const temp = path.join(app.getPath('temp'), 'listo-terminal');
  const own = path.join(temp, String(process.pid));
  mkdirSync(own, { recursive: true });
  app.setPath('userData', own);
  app.setPath('sessionData', own);
  void sweep(temp);
  app.disableHardwareAcceleration();
  protocol.registerSchemesAsPrivileged([SCHEME]);
  if (process.platform === 'darwin') app.setActivationPolicy('prohibited');

  app.on('window-all-closed', () => {});
  void app.whenReady().then(async () => {
    // Страница живёт только в памяти: ни документов, ни их следов на диске после неё нет
    const memory = session.fromPartition('terminal');
    const shelf = new Shelf(path.join(data, 'dictionaries'));
    memory.protocol.handle('app', (request) => serve(request, shelf));
    memory.setPermissionRequestHandler((_w, _p, done) => done(false));
    win = new BrowserWindow({ show: false, webPreferences: { session: memory, preload: path.join(here, 'terminal.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false } });
    win.on('close', cut);
    win.webContents.on('render-process-gone', () => void fail(say().crashed));
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    await win.loadURL(`app://${HOST}/terminal.html`);
  }).catch((e) => fail(e.message));
}

/** Свою папку Chromium держит до последнего мгновения, поэтому за прежними командами убирает следующая */
async function sweep(temp) {
  const alive = (pid) => { try { return process.kill(pid, 0); } catch (e) { return e.code === 'EPERM'; } };
  for (const name of await readdir(temp).catch(() => [])) if (/^\d+$/.test(name) && !alive(+name)) await rm(path.join(temp, name), { recursive: true, force: true }).catch(() => {});
}

/** Куда говорить об ошибках и о ходе работы. В macOS в stderr пишет и сама система, поэтому desktop/unix/listo даёт вместо него третий канал */
function voice() {
  const fd = Number(process.env.LISTO_ERRORS);
  if (!fd) return process.stderr;
  return isatty(fd) ? new WriteStream(fd) : createWriteStream('', { fd, autoClose: false });
}

/** Кто смотрит на вывод: человек с экрана или другая программа. В Windows об этом сообщает bin\listo.exe, потому что сама программа консоли не видит */
function screen(errors) {
  const told = process.env.LISTO_SCREEN?.split(',');
  const width = Number(told ? told.at(-1) : process.stdout.columns ?? errors.columns);
  return {
    out: told ? told.includes('out') : !!process.stdout.isTTY,
    err: told ? told.includes('err') : !!errors.isTTY,
    // Строка во всю ширину сама переносит курсор, и после неё в консоли Windows остаётся пустая
    width: width > 40 ? Math.min(width - 1, 120) : 80,
  };
}
