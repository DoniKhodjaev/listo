import { describe, expect, it } from 'vitest';
import type { Lang } from '@/i18n';
import { keyName } from '@/ui/keys';
import { guessSystem } from '@/ui/system';

describe('клавиши', () => {
  it('на Mac подписаны знаками Mac', () => {
    const on = (s: string) => keyName(s, true);
    expect(['Ctrl+V', 'Ctrl Z', 'Ctrl ,', 'Ctrl +', 'Ctrl −', 'Ctrl Shift S', ']'].map(on)).toEqual(['⌘V', '⌘Z', '⌘,', '⌘+', '⌘−', '⇧⌘S', ']']);
    // Вернуть отменённое на Mac принято так
    expect(on('Ctrl Y')).toBe('⇧⌘Z');
    expect(on('Ctrl+Y')).toBe('⇧⌘Z');
  });

  it('в других системах остаются как есть', () => {
    expect(['Ctrl+V', 'Ctrl Y'].map((s) => keyName(s, false))).toEqual(['Ctrl+V', 'Ctrl Y']);
  });
  it('на других языках клавиши названы так, как подписаны на клавиатуре', () => {
    const keys = ['Ctrl+V', 'Ctrl Shift S', 'Shift Enter', 'Del', 'Delete', 'Esc', 'Ctrl +', 'F', '←'];
    const on = (code: Lang) => keys.map((s) => keyName(s, false, code));
    expect(on('de')).toEqual(['Strg+V', 'Strg Umschalt S', 'Umschalt Eingabe', 'Entf', 'Entf', 'Esc', 'Strg +', 'F', '←']);
    expect(on('es')).toEqual(['Ctrl+V', 'Ctrl Mayús S', 'Mayús Intro', 'Supr', 'Supr', 'Esc', 'Ctrl +', 'F', '←']);
    expect(on('fr')).toEqual(['Ctrl+V', 'Ctrl Maj S', 'Maj Entrée', 'Suppr', 'Suppr', 'Échap', 'Ctrl +', 'F', '←']);
    for (const code of ['pt', 'en', 'ru'] as const) expect(on(code)).toEqual(keys);
    // На Mac вместо слов стоят знаки, и они на всех языках одни
    expect(keyName('Ctrl+V', true, 'de')).toBe('⌘V');
  });

  it('систему узнаём по браузеру, телефон с компьютером не путаем', () => {
    expect(guessSystem('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
    expect(guessSystem('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('mac');
    expect(guessSystem('Linux x86_64', 'Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux');
    expect(guessSystem('Linux armv81', 'Mozilla/5.0 (Linux; Android 16; Pixel 9)')).toBe('other');
    expect(guessSystem('iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)')).toBe('other');
    expect(guessSystem('Linux x86_64', 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)')).toBe('other');
    // iPad называет себя компьютером Mac
    expect(guessSystem('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('other');
  });
});
