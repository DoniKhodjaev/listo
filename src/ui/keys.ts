import { lang, type Lang } from '@/i18n';
import { apple } from './system';

/** Клавиши на Mac: там вместо Ctrl работает ⌘, и подписывают их знаками */
const SIGNS: Record<string, string> = { Alt: '⌥', Shift: '⇧', Ctrl: '⌘', Del: '⌫', Delete: '⌫', Enter: '↩' };
/** В этом порядке знаки ставит сама macOS */
const ORDER = '⌥⇧⌘';

/** Так подписаны клавиши на клавиатурах этих стран. На остальных языках названия английские. */
const WORDS: Partial<Record<Lang, Record<string, string>>> = {
  de: { Ctrl: 'Strg', Shift: 'Umschalt', Del: 'Entf', Delete: 'Entf', Enter: 'Eingabe' },
  es: { Shift: 'Mayús', Del: 'Supr', Delete: 'Supr', Enter: 'Intro' },
  fr: { Shift: 'Maj', Del: 'Suppr', Delete: 'Suppr', Enter: 'Entrée', Esc: 'Échap' },
};

/** Подпись сочетания для этой системы: «Ctrl+Z» и «Ctrl Z» на Mac превращаются в «⌘Z», а на немецком языке в «Strg+Z» и «Strg Z» */
export function keyName(keys: string, onMac = apple, code = lang()): string {
  if (!onMac) return keys.replace(/\p{L}{2,}/gu, (k) => WORDS[code]?.[k] ?? k);
  const rank = (k: string) => (ORDER.includes(k) ? ORDER.indexOf(k) : ORDER.length);
  // Вернуть отменённое на Mac принято клавишами ⇧⌘Z
  return keys.replace(/^Ctrl([ +])Y$/, 'Ctrl$1Shift$1Z').split(/[ +](?=.)/).map((k) => SIGNS[k] ?? k).sort((a, b) => rank(a) - rank(b)).join('');
}
