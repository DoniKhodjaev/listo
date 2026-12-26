/**
 * Строка меню macOS. В Windows и Linux её нет: всё нужное есть в самом окне.
 * Без меню «Правка» в macOS не работают ⌘C и ⌘V в полях ввода, поэтому оно обязательно.
 */
import { say } from './words.mjs';

/** Пункты, которым нечего делать, пока нет открытого документа */
export const EDITOR = ['save', 'saveAs', 'print', 'zoomIn', 'zoomOut', 'zoomFit'];

/**
 * @param {(what: string) => void} tell передать странице, что выбрали: src/app/menu.ts
 * @param {(kind: 'site' | 'news' | 'problem') => void} visit открыть страницу Listo в браузере
 */
export function template(tell, visit) {
  const w = say().menu;
  const line = { type: 'separator' };
  const role = (name) => ({ role: name, label: w[name] });
  const own = (what, accelerator) => ({ id: what, label: w[what], accelerator, enabled: !EDITOR.includes(what), click: () => tell(what) });
  return [
    { label: say().brand, submenu: [role('about'), line, own('settings', 'Cmd+,'), line, role('services'), line, role('hide'), role('hideOthers'), role('unhide'), line, role('quit')] },
    {
      label: w.file,
      submenu: [own('open', 'Cmd+O'), { ...role('recentDocuments'), submenu: [role('clearRecentDocuments')] }, line, { ...role('close'), accelerator: 'Cmd+W' }, own('save', 'Cmd+S'), own('saveAs', 'Shift+Cmd+S'), line, own('print', 'Cmd+P')],
    },
    {
      label: w.edit,
      submenu: [own('undo', 'Cmd+Z'), own('redo', 'Shift+Cmd+Z'), line, { role: 'cut', label: say().cut }, { role: 'copy', label: say().copy }, { role: 'paste', label: say().paste }, own('selectAll', 'Cmd+A')],
    },
    { label: w.view, submenu: [own('find', 'Cmd+K'), line, own('zoomIn', 'Cmd+Plus'), own('zoomOut', 'Cmd+-'), own('zoomFit', 'Cmd+0'), line, role('togglefullscreen')] },
    { role: 'window', label: w.window, submenu: [role('minimize'), role('zoom'), line, role('front')] },
    { role: 'help', label: w.help, submenu: ['site', 'news', 'problem'].map((kind) => ({ label: w[kind], click: () => visit(kind) })) },
  ];
}
