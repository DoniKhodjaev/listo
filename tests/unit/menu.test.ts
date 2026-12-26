import { afterEach, describe, expect, it, vi } from 'vitest';
import { KEYS } from '@/app/menu';
// @ts-expect-error модуль главного процесса без типов
import { EDITOR, template } from '../../desktop/menu.mjs';
// @ts-expect-error модуль главного процесса без типов
import { speak } from '../../desktop/words.mjs';

interface Item { id?: string; label?: string; role?: string; type?: string; accelerator?: string; enabled?: boolean; click?: () => void; submenu?: Item[] }
const flat = (list: Item[]): Item[] => list.flatMap((x) => [x, ...flat(x.submenu ?? [])]);
const items = (lang: string, tell = vi.fn(), visit = vi.fn()) => {
  speak(lang);
  return flat(template(tell, visit) as Item[]).filter((x) => x.type !== 'separator');
};
afterEach(() => speak('en'));

describe('строка меню macOS', () => {
  it('у каждого пункта есть название на обоих языках', () => {
    const [ru, en] = ['ru', 'en'].map((l) => items(l));
    expect(ru.filter((x) => !x.label)).toEqual([]);
    expect(en.filter((x) => !x.label || /[а-яё]/i.test(x.label))).toEqual([]);
    expect(ru).toHaveLength(en.length);
    expect(ru.filter((x) => x.label !== 'Listo' && !/[а-яё]/i.test(x.label!))).toEqual([]);
  });

  it('клавиши не повторяются', () => {
    const keys = items('ru').flatMap((x) => x.accelerator ?? []);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThan(10);
  });

  it('страница понимает каждый свой пункт, а пункты редактора ждут, пока его откроют', () => {
    const tell = vi.fn();
    const visit = vi.fn();
    const own = items('ru', tell, visit).filter((x) => x.click);
    own.forEach((x) => x.click!());
    const told = tell.mock.calls.map(([what]) => what);
    expect(told.sort()).toEqual(Object.keys(KEYS).sort());
    expect(visit.mock.calls.flat()).toEqual(['site', 'news', 'problem']);
    expect(own.filter((x) => x.enabled === false).map((x) => x.id)).toEqual(EDITOR);
  });
});
