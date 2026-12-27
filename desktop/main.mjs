// Listo для Windows, macOS и Linux: окно с той же программой, что и в браузере, плюс доступ к диску, шрифтам, печати и сайтам.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, protocol, screen, session, shell, systemPreferences } from 'electron';
import { createHash } from 'node:crypto';
import { accessSync, constants, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { Access } from './access.mjs';
import { freePath, put, safeName } from './disk.mjs';
import { Explorer } from './explorer.mjs';
import { Opener, storeId } from './opener.mjs';
import { systemFonts } from './fonts.mjs';
import { portable } from './home.mjs';
import { fileFor, latest } from './latest.mjs';
import { EDITOR, template } from './menu.mjs';
import { Phone } from './phone.mjs';
import { Sane } from './sane.mjs';
import { Scanners } from './scan.mjs';
import { Update } from './update.mjs';
import { fetchFile, stampTime, stopFetch, urlToPdf } from './web.mjs';
import { Wia } from './wia.mjs';
import { guess, knows, lang, say, speak } from './words.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const dist = path.join(root, 'dist');
const { version, homepage, repository } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const repo = repository.replace('github:', '');
const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
/** Программа из Microsoft Store: обновляет её магазин, а её записи в реестре другим программам не видны */
const store = !!process.windowsStore || !!(process.env.LISTO_TEST && process.env.LISTO_STORE);
// В macOS значок окна не показывается, его берут из самой программы
const icon = path.join(here, windows ? 'icon.ico' : 'icons/256x256.png');
// Адрес остался от прежнего имени программы: под ним Chromium хранит файлы и настройки с версии 1.0. Человек его не видит.
const HOST = 'ottisk';
// npm run desktop:dev показывает страницу с сервера Vite, собранная программа только свою
const HOME = (!app.isPackaged && process.env.LISTO_URL) || `app://${HOST}/app.html`;
const BASE = HOME.slice(0, HOME.lastIndexOf('/') + 1);

/** Папку выбрал start.mjs */
const data = app.getPath('userData');

// Без этого Chromium в Linux не видит голосов системы, и читать вслух некому
if (process.platform === 'linux') app.commandLine.appendSwitch('enable-speech-dispatcher');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } }]);

const access = new Access(path.join(data, 'access.json'));
let win = null;
let ready = false;
/** Что открыть, как только окно загрузится, и каким инструментом */
let waiting = [];
let act = '';
let gather = null;
/** macOS: программу завершают, а не просто закрывают окно. Без окна она остаётся в доке, как там принято. */
let quitting = false;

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

/** Язык, который человек выбрал в окне установщика Windows: его записал installer.nsh */
let picked;
try { picked = readFileSync(path.join(process.resourcesPath, 'lang'), 'utf8').trim(); } catch { /* установщик оставил язык системы */ }
/** Пока человек не выбрал язык в настройках, программа говорит на языке установщика, а без него на языке системы */
const tongue = () => look.lang ?? (knows(picked) ? picked : guess(app.getPreferredSystemLanguages()));

function wear({ theme, lang }) {
  if (['system', 'light', 'dark'].includes(theme)) nativeTheme.themeSource = theme;
  if (!lang) return;
  speak(lang);
  if (!mac) return;
  Menu.setApplicationMenu(Menu.buildFromTemplate(template(tell, visit)));
  dim();
}

/* Меню macOS. У пунктов правки и вида те же клавиши, что и на странице: сначала их получает она, меню достаётся остальное. */
let told = '';
function tell(what) {
  told = what;
  show();
  if (!ready) return;
  win.webContents.send('menu', told);
  told = '';
}
const visit = (kind) => void shell.openExternal({ site: homepage, news: `https://github.com/${repo}/releases`, problem: `https://github.com/${repo}/issues` }[kind]);
function dim() {
  const on = !!win && /#\/(editor|view)/.test(win.webContents.getURL());
  for (const id of EDITOR) Menu.getApplicationMenu().getMenuItemById(id).enabled = on;
}
nativeTheme.on('updated', () => {
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(back());
  // Кнопки macOS перекрашивает сама система
  if (!mac) win.setTitleBarOverlay(controls());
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
  if (url.host !== HOST || !file.startsWith(dist + path.sep)) return new Response('Not found', { status: 404 });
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
/** Проводник передаёт обычный путь, программы Linux и адрес вида file:// */
const toPath = (a, cwd) => { try { return a.startsWith('file://') ? fileURLToPath(a) : path.resolve(cwd, a); } catch { return ''; } };
const fromArgs = (argv, cwd) => argv.slice(1).filter((a) => !a.startsWith('-')).map((a) => toPath(a, cwd)).filter(isFile);

async function take(paths) {
  const out = [];
  for (const p of paths) {
    try {
      out.push({ name: path.basename(p), path: p, bytes: new Uint8Array(await readFile(p)) });
      access.allow('files', p);
      if (!process.env.LISTO_TEST) app.addRecentDocument?.(p);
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
  if (['EBUSY', 'EPERM', 'EACCES', 'EROFS'].includes(e.code)) return say().busy;
  if (e.code === 'ENOENT') return say().gone;
  if (e.code === 'ENOSPC') return say().full;
  return e.message;
}

const all = () => ({ name: say().all, extensions: ['*'] });
/** Сообщить окну, если оно ещё открыто */
const send = (name, what) => { if (win && !win.isDestroyed()) win.webContents.send(name, what); };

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
    // Windows и macOS дописывают расширение сами, Linux нет. Под полным именем файл уже может быть, а о замене никто не спросил
    const file = ext && !path.extname(r.filePath) ? freePath(path.dirname(r.filePath), `${path.basename(r.filePath)}.${ext}`) : r.filePath;
    await put(file, bytes);
    access.allow('files', file);
    return file;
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
  fetchFile: (url) => fetchFile(url, (share) => send('fetched', share)),
  stopFetch,
  stampTime,
  async fonts() {
    const list = await systemFonts();
    fontFiles = new Set(list.map((f) => f.file));
    return list;
  },
  print,
  // В проверках слушаем только себя: иначе брандмауэр Windows спросит разрешение у человека за компьютером
  phoneOpen: (o) => phone.open({ ...o, list: process.env.LISTO_TEST ? [{ name: 'test', address: '127.0.0.1' }] : undefined }),
  phoneClose: () => phone.close(),
  scanners: () => scanners.find((list) => send('scanners', list)),
  scannerAt: (address) => scanners.at(address),
  scannerLook: (id) => scanners.look(id),
  scan(id, o) { sheets = scanners.pages(id, o); },
  nextPage: async () => (await sheets?.next())?.value ?? null,
  stopScan: () => scanners.stop(),
  async latest() {
    release = await latest(ask, repo, fileFor({
      platform: process.platform,
      // Программу для Intel запустили на чипе Apple: предложим ту, что быстрее
      arch: app.runningUnderARM64Translation ? 'arm64' : process.arch,
      portable: byHand, appImage: !!appImage,
    }));
    const { version, page, file, size, sum } = release;
    return { version, page, file, size, self: !!sum && renewable(), admin: windows && process.execPath.toLowerCase().startsWith(`${process.env.ProgramFiles}\\`.toLowerCase()) };
  },
  update: () => update.load(release, (share) => send('updated', share)),
  stopUpdate: () => update.stop(),
  async restart() {
    await update.check();
    return new Promise((ok) => {
      renew = { stay: () => ok(false) };
      win.close();
    });
  },
  // Меню переписывается, когда программу перенесли, сменили язык или обновили: обновление стирает его вместе с прежней версией
  async explorer() {
    const stale = !isDeepStrictEqual(look.menu, menuFor());
    return { can: windows && !store && (app.isPackaged || !!process.env.LISTO_TEST), on: !!look.menu && (stale || await explorer.on()), stale };
  },
  async setExplorer(menu) {
    await explorer.set(process.execPath, say().brand, menu);
    keep({ menu: menu ? menuFor() : undefined });
  },
  opener: () => opener.state(),
  async setOpener() {
    const page = await opener.set();
    if (page) await shell.openExternal(page);
  },
};
let fontFiles = new Set();
// В проверках GitHub отвечает то, что ему велели, а новая версия лежит на этом же компьютере
const { LISTO_LATEST: said, LISTO_UPDATE: copy } = process.env;
const ask = !process.env.LISTO_TEST && !said ? (url, o) => net.fetch(url, o)
  : async (url, o) => (url.startsWith('https://api.') ? new Response(said ?? '', { status: said ? 200 : 503 }) : net.fetch(copy, o));

/* Обновление одной кнопкой: в Windows его ставит установщик, а файл AppImage программа меняет сама.
   Архив, пакет deb и образ macOS ставил сам человек, поэтому он их и меняет. */
const appImage = process.env.APPIMAGE;
const byHand = portable(path.dirname(process.execPath));
function renewable() {
  if (process.env.LISTO_TEST) return !!copy;
  if (!appImage) return windows && app.isPackaged && !byHand;
  try {
    accessSync(path.dirname(appImage), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
/** Что GitHub ответил в последний раз */
let release = null;
/** Окно закрывается не насовсем: после него начнётся обновление */
let renew = null;
const update = new Update({
  get: ask, appImage,
  folder: process.env.LISTO_DATA ? path.join(data, 'update') : appImage ? path.dirname(appImage) : path.join(app.getPath('temp'), 'listo-update'),
  // Несобранной программе обновлять нечего: проверки смотрят, что она запустила бы
  start: app.isPackaged ? undefined : async (...what) => writeFile(path.join(data, 'update.json'), JSON.stringify(what)),
});
const menuFor = () => ({ exe: process.execPath, lang: lang(), version });
// Проверки пишут в файл, а не в реестр человека за компьютером
const explorer = new Explorer(app.getPath('temp'), process.env.LISTO_TEST ? async ([what, file]) => {
  const log = path.join(data, 'registry.reg');
  if (what === 'import') await copyFile(file, log);
  else if (!(await readFile(log, 'utf16le')).includes('--do=')) throw new Error('пусто');
} : undefined);
// Проверки не спрашивают и не меняют, чем человек за компьютером открывает PDF
const opener = process.env.LISTO_TEST ? { on: false, async state() { return { can: true, on: this.on }; }, async set() { this.on = true; return null; } } : new Opener(process.platform, undefined, store ? storeId(process.execPath) : '');
const phone = new Phone(dist, (e) => send('phone', e));

/* Сканеры с проводом знает сама система. В Windows с ней говорит помощник desktop/win, в Linux программа scanimage,
   а в macOS остаются сетевые. До сети и сканеров человека за компьютером проверкам дела нет: у них всё своё. */
const { LISTO_TEST: test, LISTO_SCAN: crowd, LISTO_WIA: wia, SANE_CONFIG_DIR: sane } = process.env;
const helper = test ? wia : app.isPackaged ? path.join(process.resourcesPath, 'ListoScan.exe') : path.join(here, 'win', 'bin', 'ListoScan.exe');
const jpeg = (png) => nativeImage.createFromBuffer(png).toJPEG(90);
const scanners = new Scanners({
  net: test ? { crowd: { address: '127.0.0.1', port: +crowd || 9 }, from: ['127.0.0.1'], ms: 700 } : {},
  local: windows ? helper && new Wia(helper) : !mac && (!test || sane) ? new Sane({ jpeg }) : undefined,
});
/** Страницы, которые сканер снимает сейчас */
let sheets = null;

/** Документ уходит на принтер как есть: его показывает и печатает встроенный просмотр PDF */
async function print(name, bytes) {
  const folder = path.join(app.getPath('temp'), 'listo-print');
  mkdirSync(folder, { recursive: true });
  const file = freePath(folder, name);
  await writeFile(file, bytes);
  const w = new BrowserWindow({ parent: win, width: 900, height: 1000, title: say().printing(name), icon, webPreferences: { plugins: true, sandbox: true, contextIsolation: true, spellcheck: false } });
  w.on('page-title-updated', (e) => e.preventDefault());
  w.on('closed', () => void rm(file, { force: true }).catch(() => {}));
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await w.loadFile(file);
  if (process.env.LISTO_TEST) return;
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
  // Работа закончилась, а человек в другом окне: кнопка в панели задач мигнёт, а в macOS подпрыгнет значок
  if (value === null && !win.isFocused()) win.flashFrame(true);
});
ipcMain.on('ready', (e) => {
  if (!mine(e)) return;
  ready = true;
  hand();
  if (told) tell(told);
});

/* ---------- Окно ---------- */

function place() {
  const { x, y, width: w, height: h, max } = look;
  const s = { x, y, width: w, height: h, max };
  if (w) {
    // Монитор могли отключить: окно не должно открыться за краем
    const seen = screen.getAllDisplays().some(({ workArea: a }) => s.x < a.x + a.width - 80 && s.x + s.width > a.x + 80 && s.y >= a.y - 10 && s.y < a.y + a.height - 60);
    return seen ? s : { width: s.width, height: s.height, max: s.max };
  }
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  return { width: Math.min(1440, width), height: Math.min(940, height) };
}

/** Показать окно: открыть закрытое, развернуть свёрнутое */
function show() {
  if (!win) return create();
  if (win.isMinimized()) win.restore();
  if (!process.env.LISTO_HIDDEN) win.focus();
}

function create() {
  const { max, ...bounds } = place();
  win = new BrowserWindow({
    ...bounds, minWidth: 380, minHeight: 480, show: false, title: 'Listo', icon,
    titleBarStyle: 'hidden', titleBarOverlay: controls(), trafficLightPosition: { x: 19, y: 18 }, backgroundColor: back(),
    webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, additionalArguments: [`--listo-version=${version}`, `--listo-lang=${tongue()}`, `--listo-store=${store ? 1 : ''}`] },
  });
  if (max) win.maximize();
  win.once('ready-to-show', () => { if (!process.env.LISTO_HIDDEN) win.show(); });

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
  win.on('closed', () => {
    win = null;
    ready = false;
    phone.close();
    scanners.stop();
    if (mac) dim();
    // Окно с лицензиями не должно держать обновление
    if (renew) for (const w of BrowserWindow.getAllWindows()) w.destroy();
  });
  if (mac) for (const e of ['did-navigate', 'did-navigate-in-page']) win.webContents.on(e, dim);
  // Страница перезагрузилась: ни окна с кодом, ни сканера на ней уже нет
  win.webContents.on('did-start-loading', () => {
    phone.close();
    scanners.stop();
  });
  win.webContents.on('will-prevent-unload', (e) => {
    const leave = dialog.showMessageBoxSync(win, { type: 'question', message: say().leave, detail: say().leaveWhy, buttons: say().leaveButtons, defaultId: 1, cancelId: 1, noLink: true }) === 0;
    if (leave) return e.preventDefault();
    asked = quitting = false;
    renew?.stay();
    renew = null;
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
  const out = (url) => { if (/^(https?|mailto|tel):/i.test(url)) void shell.openExternal(url); };
  c.on('will-attach-webview', (e) => e.preventDefault());
  if (c.session !== session.defaultSession) return;
  c.on('will-navigate', (e, url) => {
    if (url.startsWith(BASE)) return;
    e.preventDefault();
    out(url);
  });
  c.setWindowOpenHandler(({ url }) => {
    // Лицензии показываем в своём окне, остальное уходит в браузер
    if (url === `${BASE}licenses.txt`) return { action: 'allow', overrideBrowserWindowOptions: { width: 820, height: 860, title: say().licenses, icon } };
    out(url);
    return { action: 'deny' };
  });
});

app.on('second-instance', (_e, argv, cwd) => {
  show();
  open(fromArgs(argv, cwd), wanted(argv));
});
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', async () => {
  if (!renew) {
    if (!mac || quitting) app.quit();
    return;
  }
  renew = null;
  try {
    await update.run();
    app.quit();
  } catch (e) {
    // Антивирус или защита системы не дали запустить файл: прежняя версия на месте, возвращаемся в неё
    dialog.showErrorBox(say().notUpdated, why(e));
    create();
  }
});
// Finder отдаёт файлы событием, и первое приходит раньше, чем программа готова
app.on('open-file', (e, p) => {
  e.preventDefault();
  if (app.isReady()) show();
  open([p]);
});
// Щёлкнули по значку в доке, а окна нет
app.on('activate', (_e, seen) => { if (!seen && app.isReady()) show(); });
if (!mac) Menu.setApplicationMenu(null);

void app.whenReady().then(() => {
  // Копии документов, которые печатали в прошлый раз
  void rm(path.join(app.getPath('temp'), 'listo-print'), { recursive: true, force: true }).catch(() => {});
  // И то, чем обновились. Установщик в первую минуту ещё закрывается
  for (const ms of [0, 60_000]) setTimeout(() => void update.clean(version), ms);
  protocol.handle('app', serve);
  wear({ theme: look.theme, lang: tongue() });
  // Камера нужна сканеру, буфер обмена редактору. Остальное программе ни к чему.
  const fine = new Set(['media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'persistent-storage', 'local-fonts']);
  session.defaultSession.setPermissionRequestHandler((_w, p, done, d) => {
    const yes = fine.has(p) && !(p === 'media' && d.mediaTypes?.includes('audio'));
    // В macOS камеру даёт ещё и сама система
    if (yes && mac && p === 'media') void systemPreferences.askForMediaAccess('camera').then(done);
    else done(yes);
  });
  session.defaultSession.setPermissionCheckHandler((_w, p) => fine.has(p));
  open(fromArgs(process.argv, process.cwd()), wanted(process.argv));
  create();
});
