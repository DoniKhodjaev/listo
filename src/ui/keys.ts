import { apple } from './system';

/** Клавиши на Mac: там вместо Ctrl работает ⌘, и подписывают их знаками */
const SIGNS: Record<string, string> = { Alt: '⌥', Shift: '⇧', Ctrl: '⌘', Del: '⌫', Delete: '⌫', Enter: '↩' };
/** В этом порядке знаки ставит сама macOS */
const ORDER = '⌥⇧⌘';

/** Подпись сочетания для этой системы: «Ctrl+Z» и «Ctrl Z» на Mac превращаются в «⌘Z» */
export function keyName(keys: string, onMac = apple): string {
  if (!onMac) return keys;
  const rank = (k: string) => (ORDER.includes(k) ? ORDER.indexOf(k) : ORDER.length);
  // Вернуть отменённое на Mac принято клавишами ⇧⌘Z
  return keys.replace(/^Ctrl([ +])Y$/, 'Ctrl$1Shift$1Z').split(/[ +](?=.)/).map((k) => SIGNS[k] ?? k).sort((a, b) => rank(a) - rank(b)).join('');
}
