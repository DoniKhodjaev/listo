// Языки программы и сайта. Отдельным файлом без импортов: его читают ещё сборщик сайта и съёмка экранов.

/** Каждый язык назван по-своему: своё название человек узнает, на каком бы языке ни открылась программа */
export const LANGS = [['en', 'English'], ['de', 'Deutsch'], ['es', 'Español'], ['fr', 'Français'], ['pt', 'Português'], ['ru', 'Русский']] as const;
export type Lang = (typeof LANGS)[number][0];

/** Языки, с которых Listo начинает для тех, чьего языка он не знает: в этих странах его понимают лучше английского */
export const NEAR: Record<string, Lang> = { be: 'ru', kk: 'ru', ky: 'ru', ca: 'es', gl: 'es', eu: 'es' };
