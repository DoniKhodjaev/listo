// Оттиск для Windows: окно с той же программой, что и в браузере, плюс доступ к диску, шрифтам, печати и сайтам.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, screen, session, shell } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Access } from './access.mjs';
import { Explorer } from './explorer.mjs';
import { systemFonts } from './fonts.mjs';
import { Phone } from './phone.mjs';
import { fetchFile, stopFetch, urlToPdf } from './web.mjs';
import { guess, lang, say, speak } from './words.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const dist = path.join(root, 'dist');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
// npm run desktop:dev показывает страницу с сервера Vite, собранная программа только свою
const HOME = (!app.isPackaged && process.env.OTTISK_URL) || 'app://ottisk/app.html';
const BASE = HOME.slice(0, HOME.lastIndexOf('/') + 1);

app.setAppUserModelId('ru.ottisk.app');
/** Программа из архива держит свои данные рядом с собой, на той же флешке. Установленную узнаём по программе удаления. */
function ownFolder() {
  const home = path.join(app.getPath('appData'), app.isPackaged ? 'Ottisk' : 'Ottisk dev');
  const beside = path.dirname(process.execPath);
  if (!app.isPackaged || readdirSync(beside).some((n) => /^Uninstall .+\.exe$/i.test(n))) return home;
  const near = path.join(beside, 'ottisk-data');
  try {
    mkdirSync(near, { recursive: true });
    writeFileSync(path.join(near, 'readme.txt'), 'Ottisk keeps your files and settings here. Delete this folder and Ottisk forgets everything: files on the desk, library, workflows and settings.\r\n\r\nЗдесь файлы и настройки Оттиска. Удалите эту папку, чтобы он забыл всё: файлы на столе, библиотеку, сценарии и настройки.\r\n');
    return near;
  } catch {
    // Архив распаковали туда, куда писать нельзя
    return home;
  }
}
const data = process.env.OTTISK_DATA || ownFolder();
mkdirSync(data, { recursive: true });
app.setPath('userData', data);

if (!app.requestSingleInstanceLock()) app.exit();

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } }]);

const access = new Access(path.join(data, 'access.json'));
let win = null;
let ready = false;
/** Что открыть, как только окно загрузится, и каким инструментом */
let waiting = [];
let act = '';
let gather = null;

/* ---------- Вид окна ---------- */

const lookFile = path.join(data, 'window.json');
/** Место окна, тема и язык с прошлого раза: по ним окно открывается сразу таким, каким его оставили */
let look = {};
try { look = JSON.parse(readFileSync(lookFile, 'utf8')); } catch { /* первый запуск */ }
const keep = (patch) => {
  look = { ...look, ...patch };
  try { writeFileSync(lookFile, JSON.stringify(look)); } catch { /* диск полон: в следующий раз откроемся по умолчанию */ }
};
const dark = () => nativeTheme.shouldUseDarkColors;
const back = () => (dark() ? '#000000' : '#f5f5f7');
/** Кнопки окна лежат поверх шапки страницы, своей полосы у них нет. Высота та же, что у --top. */
const controls = () => ({ color: '#00000000', symbolColor: dark() ? '#f5f5f7' : '#1d1d1f', height: 52 });

/** Пока человек не выбрал язык сам, программа говорит на языке Windows */
const tongue = () => look.lang ?? guess(app.getPreferredSystemLanguages());

function wear({ theme, lang }) {
  if (['system', 'light', 'dark'].includes(theme)) nativeTheme.themeSource = theme;
  if (lang) speak(lang);
}
nativeTheme.on('updated', () => {
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(back());
  win.setTitleBarOverlay(controls());
});

/* ---------- Файлы программы ---------- */

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8' };

/** Страница исполняет только свои файлы. Наружу ходит за одним: словарями распознавания. */
function policy(html, evals) {
  const own = [...(html ?? '').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  return [
    "default-src 'none'",
    `script-src 'self' blob: 'wasm-unsafe-eval' ${evals ? "'unsafe-eval'" : own.join(' ')}`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob: data:",
    "font-src 'self' blob: data:",
    // Языки распознавания и перевода лежат на jsDelivr, Ollama отвечает с этого же компьютера
    "connect-src 'self' blob: data: https://cdn.jsdelivr.net http://127.0.0.1:11434",
    "frame-src 'self' blob:",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

async function serve(request) {
  const url = new URL(request.url);
  const file = path.normalize(path.join(dist, decodeURIComponent(url.pathname)));
  if (url.host !== 'ottisk' || !file.startsWith(dist + path.sep)) return new Response('Not found', { status: 404 });
  try {
    const bytes = await readFile(file);
    const html = file.endsWith('.html');
    return new Response(bytes, {
      headers: {
        'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        'Content-Length': String(bytes.length),
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Resource-Policy': 'same-origin',
        // LibreOffice собирает часть функций из строк. Ему это можно: он живёт в своём потоке, страницы не касается
        'Content-Security-Policy': policy(html ? bytes.toString('utf8') : '', /^\/(vendor\/libreoffice\/|office-worker\.js$)/.test(url.pathname)),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

/* ---------- Открыть файлы ---------- */

const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };
const fromArgs = (argv, cwd) => argv.slice(1).filter((a) => !a.startsWith('-')).map((a) => path.resolve(cwd, a)).filter(isFile);

async function take(paths) {
  const out = [];
  for (const p of paths) {
    try {
      out.push({ name: path.basename(p), path: p, bytes: new Uint8Array(await readFile(p)) });
      access.allow('files', p);
      if (!process.env.OTTISK_TEST) app.addRecentDocument(p);
    } catch (e) {
      dialog.showErrorBox(say().notOpened, `${p}\n\n${why(e)}`);
    }
  }
  return out;
}

/** Действие из меню Проводника: explorer.mjs */
const wanted = (argv) => /^--do=([a-z\d-]{2,40})$/.exec(argv.find((a) => a.startsWith('--do=')) ?? '')?.[1] ?? '';

function open(paths, todo = '') {
  if (!paths.length) return;
  waiting.push(...paths);
  if (todo) act = todo;
  hand();
}

/** Отдать файлы окну. Проводник запускает программу отдельно на каждый выбранный файл: ждём, пока соберутся все. */
function hand() {
  clearTimeout(gather);
  if (!ready || !waiting.length) return;
  gather = setTimeout(async () => {
    const [list, todo] = [waiting, act];
    waiting = [];
    act = '';
    if (todo) list.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const files = await take(list);
    win?.webContents.send('open-files', files, todo);
  }, act ? 400 : 0);
}

/* ---------- Запись ---------- */

function why(e) {
  if (['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) return say().busy;
  if (e.code === 'ENOENT') return say().gone;
  if (e.code === 'ENOSPC') return say().full;
  return e.message;
}

/** Сначала пишем рядом, потом подменяем: если свет погаснет посередине, старый файл уцелеет */
async function put(file, bytes) {
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, bytes);
  try {
    await rename(temp, file);
  } catch (e) {
    await rm(temp, { force: true });
    throw e;
  }
}

const safeName = (name) => String(name).split(/[\\/]/).pop().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || say().file;

function freePath(folder, name) {
  const { name: stem, ext } = path.parse(safeName(name));
  for (let n = 1; ; n++) {
    const p = path.join(folder, n === 1 ? stem + ext : `${stem} (${n})${ext}`);
    if (!existsSync(p)) return p;
  }
}

const all = () => ({ name: say().all, extensions: ['*'] });

const api = {
  async openFiles() {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: say().documents, extensions: 'pdf jpg jpeg png webp gif bmp tif tiff heic svg doc docx rtf odt xls xlsx ods csv ppt pptx odp txt md html htm eml epub fb2'.split(' ') }, { name: 'PDF', extensions: ['pdf'] }, all()],
    });
    return r.canceled ? [] : take(r.filePaths);
  },
  async readFile(p) {
    return new Uint8Array(await readFile(fontFiles.has(p) ? p : access.check(p)));
  },
  async saveAs(name, bytes) {
    const ext = path.extname(name).slice(1).toLowerCase();
    const r = await dialog.showSaveDialog(win, { defaultPath: safeName(name), filters: ext ? [{ name: say().kinds[ext] ?? ext.toUpperCase(), extensions: [ext] }, all()] : [all()] });
    if (r.canceled || !r.filePath) return null;
    await put(r.filePath, bytes);
    access.allow('files', r.filePath);
    return r.filePath;
  },
  writeFile: (p, bytes) => put(access.check(p), bytes),
  async chooseFolder() {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return null;
    access.allow('folders', r.filePaths[0]);
    return r.filePaths[0];
  },
  async saveMany(folder, files) {
    const to = access.checkFolder(folder);
    const out = [];
    for (const f of files) {
      const p = freePath(to, f.name);
      await put(p, f.bytes);
      out.push(p);
    }
    return out;
  },
  async listFolder(folder) {
    const from = access.checkFolder(folder);
    const list = (await readdir(from, { withFileTypes: true })).filter((e) => e.isFile());
    const out = await Promise.all(list.map((e) => stat(path.join(from, e.name)).then((s) => ({ name: e.name, size: s.size, time: s.mtimeMs }), () => null)));
    return out.filter(Boolean);
  },
  urlToPdf,
  fetchFile: (url) => fetchFile(url, (share) => { if (win && !win.isDestroyed()) win.webContents.send('fetched', share); }),
  stopFetch,
  async fonts() {
    const list = await systemFonts();
    fontFiles = new Set(list.map((f) => f.file));
    return list;
  },
  print,
  // В проверках слушаем только себя: иначе брандмауэр Windows спросит разрешение у человека за компьютером
  phoneOpen: (o) => phone.open({ ...o, list: process.env.OTTISK_TEST ? [{ name: 'test', address: '127.0.0.1' }] : undefined }),
  phoneClose: () => phone.close(),
  // Запомненные путь и язык нужны, чтобы переписать меню, когда программу перенесли или сменили язык
  explorer: async () => ({ can: app.isPackaged || !!process.env.OTTISK_TEST, on: !!look.menu && await explorer.on(), stale: look.menu?.exe !== process.execPath || look.menu?.lang !== lang() }),
  async setExplorer(menu) {
    await explorer.set(process.execPath, say().brand, menu);
    keep({ menu: menu ? { exe: process.execPath, lang: lang() } : undefined });
  },
};
let fontFiles = new Set();
// Проверки пишут в файл, а не в реестр человека за компьютером
const explorer = new Explorer(path.join(app.getPath('temp'), 'ottisk-menu.reg'), process.env.OTTISK_TEST ? async ([what, file]) => {
  const log = path.join(data, 'registry.reg');
  if (what === 'import') await copyFile(file, log);
  else if (!(await readFile(log, 'utf16le')).includes('--do=')) throw new Error('пусто');
} : undefined);
const phone = new Phone(dist, (e) => { if (win && !win.isDestroyed()) win.webContents.send('phone', e); });

/** Документ уходит на принтер как есть: его показывает и печатает встроенный просмотр PDF */
async function print(name, bytes) {
  const folder = path.join(app.getPath('temp'), 'ottisk-print');
  mkdirSync(folder, { recursive: true });
  const file = freePath(folder, name);
  await writeFile(file, bytes);
  const w = new BrowserWindow({ parent: win, width: 900, height: 1000, title: say().printing(name), icon: path.join(here, 'icon.ico'), autoHideMenuBar: true, webPreferences: { plugins: true, sandbox: true, contextIsolation: true, spellcheck: false } });
  w.removeMenu();
  w.on('page-title-updated', (e) => e.preventDefault());
  w.on('closed', () => void rm(file, { force: true }).catch(() => {}));
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await w.loadFile(file);
  if (process.env.OTTISK_TEST) return;
  // Просмотру нужно мгновение, чтобы разложить страницы. Если диалог закрыть, кнопка печати остаётся в окне.
  setTimeout(() => { if (!w.isDestroyed()) w.webContents.print({}, () => {}); }, 900);
}

const mine = (e) => e.sender === win?.webContents && e.senderFrame?.url.startsWith(BASE);
for (const [name, fn] of Object.entries(api)) {
  ipcMain.handle(name, async (e, ...args) => {
    if (!mine(e)) return { failed: say().noAccess };
    try {
      return { value: await fn(...args) };
    } catch (x) {
      return { failed: why(x) };
    }
  });
}
ipcMain.on('dropped', (e, p) => { if (mine(e) && isFile(p)) access.allow('files', p); });
ipcMain.on('reveal', (e, p) => { if (mine(e)) try { shell.showItemInFolder(access.folders.has(access.key(path.dirname(p))) ? path.resolve(p) : access.check(p)); } catch { /* файл уже убрали */ } });
ipcMain.on('look', (e, { theme, lang, chosen }) => {
  if (!mine(e)) return;
  wear({ theme, lang });
  keep({ theme, lang: chosen ? lang : undefined });
});
ipcMain.on('progress', (e, value) => {
  if (!mine(e)) return;
  win.setProgressBar(typeof value === 'number' ? value : -1);
  // Работа закончилась, а человек в другом окне: кнопка в панели задач мигнёт
  if (value === null && !win.isFocused()) win.flashFrame(true);
});
ipcMain.on('ready', (e) => {
  if (!mine(e)) return;
  ready = true;
  hand();
});

/* ---------- Окно ---------- */

function place() {
  const { theme: _t, lang: _l, menu: _m, ...s } = look;
  if (s.width) {
    // Монитор могли отключить: окно не должно открыться за краем
    const seen = screen.getAllDisplays().some(({ workArea: a }) => s.x < a.x + a.width - 80 && s.x + s.width > a.x + 80 && s.y >= a.y - 10 && s.y < a.y + a.height - 60);
    return seen ? s : { width: s.width, height: s.height, max: s.max };
  }
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  return { width: Math.min(1440, width), height: Math.min(940, height) };
}

function create() {
  const { max, ...bounds } = place();
  win = new BrowserWindow({
    ...bounds, minWidth: 380, minHeight: 480, show: false, title: 'Ottisk', icon: path.join(here, 'icon.ico'),
    titleBarStyle: 'hidden', titleBarOverlay: controls(), backgroundColor: back(),
    webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, additionalArguments: [`--ottisk-version=${version}`, `--ottisk-lang=${tongue()}`] },
  });
  win.removeMenu();
  if (max) win.maximize();
  win.once('ready-to-show', () => { if (!process.env.OTTISK_HIDDEN) win.show(); });

  // Перед закрытием окно дописывает черновики. Больше трёх секунд не ждём.
  let asked = false;
  win.on('close', (e) => {
    keep({ ...win.getNormalBounds(), max: win.isMaximized() });
    if (asked || !ready || win.webContents.isCrashed()) return;
    e.preventDefault();
    asked = true;
    const bye = () => { if (win && !win.isDestroyed()) win.close(); };
    ipcMain.once('closed', bye);
    setTimeout(bye, 3000);
    win.webContents.send('closing');
  });
  win.on('closed', () => { win = null; ready = false; phone.close(); });
  // Страница перезагрузилась: окна с кодом на ней уже нет
  win.webContents.on('did-start-loading', () => phone.close());
  win.webContents.on('will-prevent-unload', (e) => {
    const leave = dialog.showMessageBoxSync(win, { type: 'question', message: say().leave, detail: say().leaveWhy, buttons: say().leaveButtons, defaultId: 1, cancelId: 1, noLink: true }) === 0;
    if (leave) e.preventDefault();
    else asked = false;
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return;
    ready = false;
    const again = dialog.showMessageBoxSync(win, { type: 'error', message: say().crashed, detail: say().crashedWhy, buttons: say().crashedButtons, defaultId: 0, noLink: true }) === 0;
    if (again) win.loadURL(HOME);
    else app.exit();
  });
  // Правая кнопка в полях ввода и на выделенном тексте
  win.webContents.on('context-menu', (_e, p) => {
    if (!p.isEditable && !p.selectionText.trim()) return;
    const item = (role, enabled) => ({ label: say()[role], role, enabled });
    Menu.buildFromTemplate([
      ...(p.isEditable ? [item('undo', p.editFlags.canUndo), { type: 'separator' }, item('cut', p.editFlags.canCut)] : []),
      item('copy', p.editFlags.canCopy),
      ...(p.isEditable ? [item('paste', p.editFlags.canPaste), { type: 'separator' }, item('selectAll', p.editFlags.canSelectAll)] : []),
    ]).popup({ window: win });
  });
  win.on('focus', () => win.flashFrame(false));
  win.loadURL(HOME);
}

// Окно не уходит со своей страницы: ссылки открываются в браузере человека
app.on('web-contents-created', (_e, c) => {
  const out = (url) => { if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url); };
  c.on('will-attach-webview', (e) => e.preventDefault());
  if (c.session !== session.defaultSession) return;
  c.on('will-navigate', (e, url) => {
    if (url.startsWith(BASE)) return;
    e.preventDefault();
    out(url);
  });
  c.setWindowOpenHandler(({ url }) => {
    // Лицензии показываем в своём окне, остальное уходит в браузер
    if (url === `${BASE}licenses.txt`) return { action: 'allow', overrideBrowserWindowOptions: { width: 820, height: 860, title: say().licenses, autoHideMenuBar: true, icon: path.join(here, 'icon.ico') } };
    out(url);
    return { action: 'deny' };
  });
});

app.on('second-instance', (_e, argv, cwd) => {
  if (!win) create();
  else {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
  open(fromArgs(argv, cwd), wanted(argv));
});
app.on('window-all-closed', () => app.quit());

void app.whenReady().then(() => {
  // Копии документов, которые печатали в прошлый раз
  void rm(path.join(app.getPath('temp'), 'ottisk-print'), { recursive: true, force: true }).catch(() => {});
  protocol.handle('app', serve);
  wear({ theme: look.theme, lang: tongue() });
  // Камера нужна сканеру, буфер обмена редактору. Остальное программе ни к чему.
  const fine = new Set(['media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'persistent-storage', 'local-fonts']);
  session.defaultSession.setPermissionRequestHandler((_w, p, done, d) => done(fine.has(p) && !(p === 'media' && d.mediaTypes?.includes('audio'))));
  session.defaultSession.setPermissionCheckHandler((_w, p) => fine.has(p));
  open(fromArgs(process.argv, process.cwd()), wanted(process.argv));
  create();
});
