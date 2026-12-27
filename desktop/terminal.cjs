// Мост между невидимой страницей и терминалом. Смысл каждой функции: src/terminal/io.ts
const { contextBridge, ipcRenderer } = require('electron');

const { version, lang, ...about } = ipcRenderer.sendSync('terminal');
const ask = async (name, ...args) => {
  const r = await ipcRenderer.invoke('terminal', name, ...args);
  if (r.failed) throw new Error(r.failed);
  return r.value;
};
const all = (...names) => Object.fromEntries(names.map((name) => [name, (...args) => ask(name, ...args)]));

let last = 0;
contextBridge.exposeInMainWorld('terminal', {
  ...about, ...all('find', 'read', 'input', 'target', 'save', 'print', 'complain', 'workflows'),
  progress(share, label) {
    const now = Date.now();
    if (!about.screen.err || now - last < 100) return;
    last = now;
    ipcRenderer.send('terminal-progress', share, label);
  },
  exit: (code) => ipcRenderer.send('terminal-exit', code),
});
// Инструментам, которые работают только в программе, нужны эти двери
contextBridge.exposeInMainWorld('listo', { version, lang, store: false, ...all('urlToPdf', 'stampTime') });
