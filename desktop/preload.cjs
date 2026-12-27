// Мост между окном и программой. Типы и смысл каждой функции: src/app/desktop.ts
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const ask = async (name, ...args) => {
  const r = await ipcRenderer.invoke(name, ...args);
  if (r && r.failed) throw new Error(r.failed);
  return r && r.value;
};
let closing = null;
ipcRenderer.on('closing', async () => {
  try { await closing?.(); } catch { /* закрываемся всё равно */ }
  ipcRenderer.send('closed');
});

const given = (name) => process.argv.find((a) => a.startsWith(`--listo-${name}=`))?.split('=')[1] ?? '';

contextBridge.exposeInMainWorld('listo', {
  version: given('version'),
  lang: given('lang'),
  store: !!given('store'),
  pathOf(file) {
    const p = webUtils.getPathForFile(file);
    // Человек сам перетащил или выбрал этот файл, значит, к нему есть доступ
    if (p) ipcRenderer.send('dropped', p);
    return p;
  },
  openFiles: () => ask('openFiles'),
  readFile: (path) => ask('readFile', path),
  saveAs: (name, bytes) => ask('saveAs', name, bytes),
  writeFile: (path, bytes) => ask('writeFile', path, bytes),
  chooseFolder: () => ask('chooseFolder'),
  saveMany: (folder, files) => ask('saveMany', folder, files),
  listFolder: (folder) => ask('listFolder', folder),
  urlToPdf: (url, o) => ask('urlToPdf', url, o),
  print: (name, bytes) => ask('print', name, bytes),
  fonts: () => ask('fonts'),
  async fetchFile(url, on) {
    const hear = (_e, share) => on(share);
    ipcRenderer.on('fetched', hear);
    try { return await ask('fetchFile', url); } finally { ipcRenderer.off('fetched', hear); }
  },
  stopFetch: () => ask('stopFetch'),
  stampTime: (server, query) => ask('stampTime', server, query),
  explorer: () => ask('explorer'),
  setExplorer: (menu) => ask('setExplorer', menu),
  opener: () => ask('opener'),
  setOpener: () => ask('setOpener'),
  command: () => ask('command'),
  setCommand: (on) => ask('setCommand', on),
  phoneOpen: (o) => ask('phoneOpen', o),
  phoneClose: () => ask('phoneClose'),
  latest: () => ask('latest'),
  async update(on) {
    const hear = (_e, share) => on(share);
    ipcRenderer.on('updated', hear);
    try { await ask('update'); } finally { ipcRenderer.off('updated', hear); }
  },
  stopUpdate: () => ask('stopUpdate'),
  restart: () => ask('restart'),
  async scanners(on) {
    const hear = (_e, list) => on(list);
    ipcRenderer.on('scanners', hear);
    try { return await ask('scanners'); } finally { ipcRenderer.off('scanners', hear); }
  },
  scannerAt: (address) => ask('scannerAt', address),
  scannerLook: (id) => ask('scannerLook', id),
  scan: (id, o) => ask('scan', id, o),
  nextPage: () => ask('nextPage'),
  stopScan: () => ask('stopScan'),
  onPhone(cb) {
    const hear = (_e, x) => cb(x);
    ipcRenderer.on('phone', hear);
    return () => ipcRenderer.off('phone', hear);
  },
  reveal: (path) => ipcRenderer.send('reveal', path),
  progress: (value) => ipcRenderer.send('progress', value),
  look: (o) => ipcRenderer.send('look', o),
  keepWorkflows: (text) => ask('keepWorkflows', text),
  onOpen(cb) {
    ipcRenderer.on('open-files', (_e, files, act) => cb(files, act));
    ipcRenderer.send('ready');
  },
  onMenu(cb) { ipcRenderer.on('menu', (_e, what) => cb(what)); },
  onClose(cb) { closing = cb; },
});
