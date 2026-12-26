import { describe, expect, it } from 'vitest';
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
