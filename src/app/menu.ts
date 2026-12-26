import { openDialog } from './desk';
import { toastError } from './toast';

/**
 * Строка меню macOS (desktop/menu.mjs). У каждого её пункта на странице уже есть клавиши,
 * поэтому выбор из меню равен их нажатию: второй раз описывать действия не нужно.
 */
export const KEYS: Record<string, [code: string, shift?: boolean]> = {
  settings: ['Comma'], open: ['KeyO'], save: ['KeyS'], saveAs: ['KeyS', true], print: ['KeyP'], find: ['KeyK'],
  undo: ['KeyZ'], redo: ['KeyZ', true], selectAll: ['KeyA'], zoomIn: ['Equal'], zoomOut: ['Minus'], zoomFit: ['Digit0'],
};

export function fromMenu(what: string): void {
  const at = document.activeElement;
  // Пока человек печатает, правка относится к полю, а не к документу
  if (['undo', 'redo', 'selectAll'].includes(what) && at?.closest('input, textarea, [contenteditable="true"]')) return void document.execCommand(what);
  const [code, shiftKey = false] = KEYS[what] ?? [];
  if (!code) return;
  const free = (at ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { code, shiftKey, metaKey: true, bubbles: true, cancelable: true }));
  if (what === 'open' && free && !document.querySelector('dialog[open]')) void openDialog().catch(toastError);
}
