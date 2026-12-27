import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { guessLang, LANGS, type Lang } from '@/i18n';
import { words } from '@/phone/words';
// @ts-expect-error модуль главного процесса без типов
import { guess, lang, say, speak } from '../../desktop/words.mjs';

/**
 * Окно программы и страница на телефоне держат свои слова отдельно от общего словаря.
 * У каждого языка должны быть все те же слова, что у русского.
 */
const CODES = LANGS.map(([code]) => code);
const FOREIGN: Record<Lang, RegExp> = { ru: /[“”]/, en: /[а-яё«»„]/i, es: /[а-яё«»„]/i, de: /[а-яё«»”]/i, fr: /[а-яё“”„]/i, pt: /[а-яё«»„]/i };
/** Какие слова есть и что в них подставляется */
const shape = (x: unknown): unknown => (typeof x === 'function' ? String(x('_', '_', '_')).split('_').length : Array.isArray(x) ? x.map(shape) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, shape(v)])) : typeof x);
const flat = (x: unknown): string[] => (typeof x === 'function' ? [String(x('_', '_', '_'))] : typeof x === 'string' ? [x] : Object.values(x as object).flatMap(flat));

afterEach(() => speak('ru'));

describe('слова окна программы и страницы на телефоне', () => {
  it.each(CODES)('всё сказано на языке программы: %s', (code) => {
    speak(code);
    expect(lang()).toBe(code);
    for (const own of [say(), words(code)]) {
      expect(flat(own).filter((s) => FOREIGN[code].test(s) || !s.trim() || /undefined/.test(s))).toEqual([]);
      // Перед двойными знаками по-французски стоит неразрывный пробел
      if (code === 'fr') expect(flat(own).filter((s) => /[^\u00a0\d]([:;!?»%])(?!\/)|«[^\u00a0]| [:;!?»%]/.test(s))).toEqual([]);
    }
    const own = [shape(say()), shape(words(code))];
    speak('ru');
    expect(own).toEqual([shape(say()), shape(words('ru'))]);
  });

  it('у языков нет одинаковых фраз: строку не забыли перевести', () => {
    const all = CODES.map((code) => { speak(code); return [say().crashed, say().leave, say().noNetwork, say().menu.recentDocuments, words(code).lost, words(code).lead]; });
    for (let i = 0; i < all[0].length; i++) expect(new Set(all.map((x) => x[i])).size).toBe(CODES.length);
  });

  it('незнакомый язык не ломает окно', () => {
    speak('ja');
    expect(lang()).toBe('en');
    expect(words('').title).toBe(words('en').title);
  });

  it('язык системы угадывается так же, как язык браузера', () => {
    for (const list of [['ru-RU'], ['de-AT', 'en'], ['en-US', 'ru'], ['en-US', 'de'], ['es-419'], ['ca-ES'], ['pt-PT'], ['fr-CA'], ['it-IT', 'fr'], ['ja'], [], ['kk-KZ']]) expect(guess(list), list.join()).toBe(guessLang(list));
  });
});

describe('окно установщика Windows', () => {
  const code = readFileSync('desktop/installer/src/Words.cs', 'utf8');
  /** Порядок языков в Say(…): тот же, что в объявлении */
  const order = /string Say\(([^)]*)\)/.exec(code)![1].split(',').map((x) => x.trim().split(' ')[1] as Lang);
  const phrases = [...code.matchAll(/Say\(\s*((?:"(?:[^"\\]|\\.)*"(?:,\s*)?)+)\)/g)].map((m) => [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => JSON.parse(`"${x[1]}"`) as string));

  it('каждая фраза есть на всех языках программы', () => {
    expect([...order].sort()).toEqual([...CODES].sort());
    expect(phrases.length).toBeGreaterThan(65);
    expect(phrases.filter((p) => p.length !== CODES.length)).toEqual([]);
    // Подстановки одни и те же, а переносов строки поровну: под них на странице оставлено место
    const holes = (s: string) => (s.match(/\{\d\}|\n/g) ?? []).sort().join('');
    expect(phrases.filter((p) => new Set(p.map(holes)).size > 1)).toEqual([]);
  });

  it.each(CODES)('слова и знаки этого языка: %s', (lang) => {
    const own = phrases.map((p) => p[order.indexOf(lang)]);
    expect(own.filter((s) => FOREIGN[lang].test(s))).toEqual([]);
    if (lang === 'fr') expect(own.filter((s) => /[^\u00a0\d][:;!?%](?!\/)| [:;!?%]/.test(s))).toEqual([]);
  });

  it('языки в меню окна те же, что в самой программе', () => {
    const menu = /Names = \{([\s\S]*?)\};/.exec(code)![1];
    expect([...menu.matchAll(/"([^"]+)", "([^"]+)"/g)].map((m) => [m[1], m[2]])).toEqual(LANGS.map((x) => [...x]));
    // Соседние языки ведут туда же, куда в программе
    const near = [.../Near = \{([\s\S]*?)\};/.exec(code)![1].matchAll(/"(\w+)", "(\w+)"/g)].map((m) => [m[1], m[2]]);
    expect(near.map(([from]) => [from, guess([from])])).toEqual(near);
    expect(near).toHaveLength(6);
    const nsh = readFileSync('desktop/installer.nsh', 'utf8');
    for (const lang of CODES) expect(nsh, lang).toContain(`$picked == "${lang}"`);
  });

  it('сборка и пакет для магазина знают те же языки', () => {
    const yml = readFileSync('electron-builder.yml', 'utf8');
    const list = (name: string) => new RegExp(`${name}: \\[(.*?)\\]`).exec(yml)![1].split(', ').map((x) => x.slice(0, 2)).sort();
    const manifest = [...readFileSync('desktop/store/AppxManifest.xml', 'utf8').matchAll(/<Resource Language="(\w\w)-\w\w" \/>/g)].map((m) => m[1]).sort();
    for (const own of [list('electronLanguages'), list('installerLanguages'), manifest]) expect(own).toEqual([...CODES].sort());
  });
});
