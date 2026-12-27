import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { summary, makeStep, presets, scenarioFromFile } from '@/app/scenarios';
import { redactLabels } from '@/app/labels';
import { silentCtx as ctx } from '@/core/env';
import * as deco from '@/core/ops/decorate';
import { pageNumbers } from '@/core/ops/decorate';
import { mailMerge } from '@/core/ops/forms';
import { paper } from '@/core/ops/convert-in';
import { smartName } from '@/core/ops/text';
import { parsePages, humanSize, pagesWord } from '@/core/pages';
import { rank } from '@/app/find';
import { colon, dayStamp, guessLang, inline, LANGS, lang, langTitle, locale, num, plural, quoted, setLang, t, tapped, texts, weekStart, type Lang } from '@/i18n';
import { PLACES, toolById, TOOLS } from '@/tools/registry';
import { dictionary, verify } from '../../scripts/i18n.mjs';
import { installNodeEnv } from './node-env';
import { inspect, makePdf } from './fixtures';

beforeAll(installNodeEnv);
afterEach(async () => {
  vi.unstubAllGlobals();
  await setLang('ru');
});

const CYRILLIC = /[а-яё]/i;
/** Все языки, кроме русского: русский текст служит ключом, словаря у него нет */
const OTHERS = LANGS.map(([code]) => code).filter((code) => code !== 'ru');
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
const browser = (...languages: string[]) => vi.stubGlobal('navigator', { language: languages[0], languages });

describe('языки программы', () => {
  it('их шесть, и каждый назван по-своему', () => {
    expect(LANGS).toEqual([['en', 'English'], ['de', 'Deutsch'], ['es', 'Español'], ['fr', 'Français'], ['pt', 'Português'], ['ru', 'Русский']]);
  });

  it.each(OTHERS)('у каждой строки программы есть перевод, лишних и сломанных нет: %s', (code) => {
    const r = verify(dictionary(code), code);
    expect({ todo: r.todo, loose: r.loose, extra: r.extra, wrong: r.wrong }).toEqual({ todo: [], loose: [], extra: [], wrong: [] });
    expect(r.keys.size).toBeGreaterThan(2000);
  });

  it('проверка замечает чужие кавычки, потерянные метки и формы слова', () => {
    const en = dictionary('en');
    const spoil = (code: string, change: Record<string, string>) => verify({ ...dictionary(code), ...change }, code).wrong.join('\n');
    const plain = Object.keys(en).find((k) => en[k].includes('“') && !k.includes('{'))!;
    const marked = Object.keys(en).find((k) => en[k].includes('{total}'))!;
    expect(spoil('de', { [plain]: '“Datei”' })).toContain('кавычки');
    expect(spoil('fr', { [plain]: '„Fichier“' })).toContain('кавычки');
    expect(spoil('es', { [plain]: '«Archivo»' })).toContain('кавычки');
    expect(spoil('pt', { [marked]: 'Página {página} de {total}' })).toContain('метки');
    expect(spoil('de', { 'файл|файла|файлов': 'Datei' })).toContain('формы');
  });

  it.each([
    ['en', 'Click the page. Double-click to finish or click it again. Clickable links.', 'Tap the page. Double-tap to finish or tap it again. Clickable links.'],
    ['es', 'Haz clic en la página. Haz doble clic para terminar o haz clic en el primer punto. Haz clic en él. Haz clic donde quieras. Se abre con un clic.', 'Toca la página. Toca dos veces para terminar o toca el primer punto. Toca en él. Toca donde quieras. Se abre con un toque.'],
    ['de', 'Klicken Sie auf die Seite. Doppelklicken Sie, um zu beenden, oder klicken Sie auf den ersten Punkt. Es öffnet sich mit einem Klick. Links anklickbar machen.', 'Tippen Sie auf die Seite. Tippen Sie doppelt, um zu beenden, oder tippen Sie auf den ersten Punkt. Es öffnet sich mit einem Fingertipp. Links anklickbar machen.'],
    ['fr', 'Cliquez sur la page. Double-cliquez pour terminer ou cliquez sur le premier point. Elle s’ouvre d’un clic. Liens cliquables.', 'Appuyez sur la page. Appuyez deux fois pour terminer ou appuyez sur le premier point. Elle s’ouvre d’un appui. Liens cliquables.'],
    ['pt', 'Clique na página. Clique duas vezes para terminar ou clique no primeiro ponto. Abre com um clique. Links clicáveis.', 'Toque na página. Toque duas vezes para terminar ou toque no primeiro ponto. Abre com um toque. Links clicáveis.'],
  ] as [Lang, string, string][])('там, где нажимают пальцем, про мышь не говорим: %s', (code, mouse, finger) => {
    expect(tapped({ a: mouse }, code)).toEqual({ a: finger });
  });

  it.each(OTHERS)('после замены о щелчках нигде не остаётся ни слова: %s', (code) => {
    const en = dictionary('en');
    // Правая кнопка и двойной щелчок по файлу встречаются только в разговоре о Проводнике и Finder: пальцем там не работают
    const mouse = Object.keys(en).filter((k) => !/right-click|double-click(ing)? (a|any) PDF|double[- ]click(?! to)|Finder|“\.pdf”/i.test(en[k]));
    const left = Object.entries(tapped(dictionary(code), code)).filter(([k, v]) => mouse.includes(k) && /(?<!\p{L})(click|clic|klicken|\p{L}*klick|cliquez|clique)(?!\p{L})/iu.test(v));
    expect(left).toEqual([]);
  });

  it('перед двоеточием по-французски стоит пробел, и строку по нему не рвут', async () => {
    const said: Record<string, string> = {};
    for (const [code] of LANGS) {
      await setLang(code);
      said[code] = colon('Listo', 5);
    }
    expect(said).toEqual({ en: 'Listo: 5', de: 'Listo: 5', es: 'Listo: 5', fr: 'Listo\u00a0: 5', pt: 'Listo: 5', ru: 'Listo: 5' });
  });

  it('подпись со значением склеивает только colon(): своё «: » в коде потеряет французский пробел', () => {
    // Эти две строки читает разработчик, а не человек
    const inner = ['src/services/office.ts', 'src/worker/load.ts'];
    const glued = sources('src').filter((f) => !/^src\/(?:i18n|landing|phone)\//.test(f) && !inner.includes(f)).flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((line, i) => {
      // Готовые фразы t`…` переводят целиком, вместе с двоеточием
      const own = line.replace(/\bt`(?:[^`$]|\$\{[^{}`]*\}|\$(?!\{))*`/g, '');
      return /[}`]: \$\{|\)\}: </.test(own) ? [`${f}:${i + 1}`] : [];
    }));
    expect(glued).toEqual([]);
  });

  it('переводит строки, подстановки и уточнения', async () => {
    expect(t`Выбрано ${2} из ${5}`).toBe('Выбрано 2 из 5');
    expect(t('Вид||линии')).toBe('Вид');
    await setLang('en');
    expect(t('Вид||линии')).toBe('Type');
    expect(t('Вид')).toBe('Appearance');
  });

  it('пока словарь едет, язык могут сменить ещё раз: остаётся последний выбранный', async () => {
    const slow = setLang('es');
    const quick = setLang('ru');
    await Promise.all([slow, quick]);
    expect([lang(), t('Скачать')]).toEqual(['ru', 'Скачать']);
    // Два одинаковых запроса подряд: оба ждут словарь, а не только первый
    const [a, b] = [setLang('fr'), setLang('fr')];
    await b;
    expect(t('Скачать')).toBe('Télécharger');
    await a;
  });

  it('таблицы меняются на месте и возвращаются обратно', async () => {
    const table = texts([['a', 'Скачать'], ['b', 'Word']] as const);
    await setLang('en');
    expect(table[0][1]).toBe('Download');
    expect(table[1][1]).toBe('Word');
    expect(toolById('merge')!.title).toBe('Merge');
    await setLang('ru');
    expect(table[0][1]).toBe('Скачать');
    expect(toolById('merge')!.title).toBe('Объединить');
  });

  it.each(OTHERS)('в реестре не остаётся русских букв, включая значения по умолчанию: %s', async (code) => {
    await setLang(code);
    // Слова для поиска общие: инструмент находится по запросу на любом языке
    const list = TOOLS.map(({ words: _, ...x }) => x);
    const found: string[] = [];
    const seen = new Set<unknown>();
    const walk = (x: unknown, path: string): void => {
      if (typeof x === 'string') { if (CYRILLIC.test(x) || x.includes('||')) found.push(`${path}: ${x}`); return; }
      if (!x || typeof x !== 'object' || seen.has(x)) return;
      seen.add(x);
      for (const [k, v] of Object.entries(x)) walk(v, `${path}.${k}`);
    };
    list.forEach((x) => walk(x, x.id));
    expect(found).toEqual([]);
    expect(presets().filter((p) => CYRILLIC.test(p.name + JSON.stringify(p.steps)))).toEqual([]);
  });

  it('числа, даты, кавычки и формы слов следуют языку', async () => {
    const day = new Date(2026, 11, 5);
    expect([num(1.5), quoted('a'), dayStamp(day), plural(2, 'файл', 'файла', 'файлов'), pagesWord(5), humanSize(1_500_000)]).toEqual(['1,5', '«a»', '05.12.2026', 'файла', '5 страниц', '1,4 МБ']);
    await setLang('en');
    expect([num(1.5), quoted('a'), dayStamp(day), plural(2, 'файл', 'файла', 'файлов'), plural(1, 'файл', 'файла', 'файлов'), pagesWord(1), pagesWord(21), humanSize(1_500_000)]).toEqual(['1.5', '“a”', '2026-12-05', 'files', 'file', '1 page', '21 pages', '1.4 MB']);
    expect(langTitle('de')).toBe('German');
  });

  it.each([
    ['es', { num: '1,5', quoted: '“a”', files: ['0 archivos', '1 archivo', '2 archivos'], size: '1,4 MB', german: 'alemán' }],
    ['de', { num: '1,5', quoted: '„a“', files: ['0 Dateien', '1 Datei', '2 Dateien'], size: '1,4 MB', german: 'Deutsch' }],
    ['fr', { num: '1,5', quoted: '«\u00a0a\u00a0»', files: ['0 fichier', '1 fichier', '2 fichiers'], size: '1,4 Mo', german: 'allemand' }],
    ['pt', { num: '1,5', quoted: '“a”', files: ['0 arquivo', '1 arquivo', '2 arquivos'], size: '1,4 MB', german: 'alemão' }],
  ] as const)('числа, кавычки и формы слов следуют языку: %s', async (code, want) => {
    browser('ru-RU');
    await setLang(code);
    expect({ num: num(1.5), quoted: quoted('a'), files: [0, 1, 2].map((n) => `${n} ${plural(n, 'файл', 'файла', 'файлов')}`), size: humanSize(1_500_000), german: langTitle('de') }).toEqual(want);
    expect(dayStamp(new Date(2026, 11, 5))).toBe('2026-12-05');
  });

  it('страну берём у браузера: в Мексике и Швейцарии дробь пишут через точку', async () => {
    browser('es-MX', 'es');
    await setLang('es');
    expect([locale(), num(1.5)]).toEqual(['es-MX', '1.5']);
    browser('de-CH');
    await setLang('de');
    expect([locale(), num(1.5)]).toEqual(['de-CH', '1.5']);
    browser('en-US', 'de');
    expect([locale(), num(1.5)]).toEqual(['de-DE', '1,5']);
    await setLang('pt');
    expect(locale()).toBe('pt-BR');
    browser('pt-PT');
    expect(locale()).toBe('pt-PT');
    await setLang('en');
    expect([locale(), num(1.5)]).toEqual(['en-GB', '1.5']);
  });

  it('календарь начинает неделю так, как в стране человека', async () => {
    const starts: string[] = [];
    for (const [code, place] of [['en', 'en-GB'], ['es', 'es-ES'], ['en', 'en-US'], ['de', 'de-DE'], ['es', 'es-MX'], ['fr', 'fr-FR'], ['pt', 'ru-RU'], ['fr', 'fr-CA'], ['ru', 'en-US']] as [Lang, string][]) {
      browser(place);
      await setLang(code);
      starts.push(weekStart());
      expect(toolById('paper')!.defaults.week, place).toBe(weekStart());
    }
    expect(starts).toEqual(['mon', 'mon', 'sun', 'mon', 'sun', 'mon', 'sun', 'sun', 'mon']);
  });

  it('по-французски знаки и кавычки стоят через неразрывный пробел, проценты тоже', async () => {
    await setLang('fr');
    expect(t('Что нужно сделать?')).toMatch(/\S\u00a0\?$/);
    expect(t`«${'Acte.pdf'}» в библиотеке`).toBe('«\u00a0Acte.pdf\u00a0» est dans la bibliothèque');
    const loose = Object.keys(dictionary('fr')).filter((k) => /[«] | [»:;!?%]/.test(t(k)));
    expect(loose).toEqual([]);
    await setLang('de');
    expect(t`меньше на ${40}%`).toBe('40\u00a0% kleiner');
  });

  it('имя со своими кавычками вторых не получает, а кавычки внутри имени становятся другими', async () => {
    const say = (...names: string[]) => names.map((name) => [t`«${name}» в библиотеке`, quoted(name)]);
    expect(say('«Ромашка»', '"Ромашка"', 'ООО «Ромашка»', 'ООО „Ромашка“', '«Мастерская „Лист“»', 'ООО «Мастерская „Лист“»', '«Лист» и «Клён»', 'Acme “Paper” Ltd', 'Акт.pdf')).toEqual([
      ['«Ромашка» в библиотеке', '«Ромашка»'],
      ['«Ромашка» в библиотеке', '«Ромашка»'],
      ['«ООО „Ромашка“» в библиотеке', '«ООО „Ромашка“»'],
      ['«ООО „Ромашка“» в библиотеке', '«ООО „Ромашка“»'],
      ['«Мастерская „Лист“» в библиотеке', '«Мастерская „Лист“»'],
      ['«ООО „Мастерская «Лист»“» в библиотеке', '«ООО „Мастерская «Лист»“»'],
      ['«„Лист“ и „Клён“» в библиотеке', '«„Лист“ и „Клён“»'],
      ['«Acme “Paper” Ltd» в библиотеке', '«Acme “Paper” Ltd»'],
      ['«Акт.pdf» в библиотеке', '«Акт.pdf»'],
    ]);
    await setLang('en');
    expect(say('“Acme”', 'Acme “Paper” Ltd', 'ООО «Ромашка»')).toEqual([
      ['“Acme” in the library', '“Acme”'],
      ['“Acme ‘Paper’ Ltd” in the library', '“Acme ‘Paper’ Ltd”'],
      ['“ООО «Ромашка»” in the library', '“ООО «Ромашка»”'],
    ]);
  });

  it.each([
    ['es', ['“Acme ‘Paper’ Ltd”', '“Acme”']],
    ['de', ['„Acme ‚Paper‘ Ltd“', '„Acme“']],
    ['fr', ['«\u00a0Acme “Paper” Ltd\u00a0»', '«\u00a0Acme\u00a0»']],
    ['pt', ['“Acme ‘Paper’ Ltd”', '“Acme”']],
  ] as [Lang, string[]][])('кавычки внутри имени: %s', async (code, want) => {
    await setLang(code);
    const own = { es: ['Acme “Paper” Ltd', '“Acme”'], de: ['Acme „Paper“ Ltd', '„Acme“'], fr: ['Acme «\u00a0Paper\u00a0» Ltd', '«\u00a0Acme\u00a0»'], pt: ['Acme “Paper” Ltd', '“Acme”'] }[code as 'es'];
    for (const names of [['Acme “Paper” Ltd', '“Acme”'], own]) {
      expect(names.map(quoted)).toEqual(want);
      for (const [i, name] of names.entries()) expect(t`«${name}» в библиотеке`).toContain(want[i]);
    }
  });

  it('название настройки в середине фразы пишется с маленькой буквы, сокращения не трогает', () => {
    expect(['Текст', 'PDF целиком', 'Image quality', 'ID number'].map(inline)).toEqual(['текст', 'PDF целиком', 'image quality', 'ID number']);
  });

  it('по-немецки название настройки не трогаем: существительные пишутся с большой буквы', async () => {
    await setLang('de');
    expect(inline('Qualität der Bilder')).toBe('Qualität der Bilder');
    await setLang('fr');
    expect(inline('Qualité des images')).toBe('qualité des images');
    await setLang('en');
    expect(['Russian passport', 'German ID', 'French', 'Spanish'].map(inline)).toEqual(['Russian passport', 'German ID', 'French', 'Spanish']);
  });

  it('язык подсказывает браузер', () => {
    expect(guessLang(['en-US', 'ru'])).toBe('ru');
    expect(guessLang([])).toBe('en');
    expect(guessLang(['ja-JP'])).toBe('en');
    // Первый язык браузера, на котором Listo умеет говорить
    expect([['de-DE', 'en'], ['es-419', 'en'], ['fr-CA', 'en-CA'], ['pt-PT'], ['it-IT', 'fr', 'en'], ['de', 'ru']].map(guessLang)).toEqual(['de', 'es', 'fr', 'pt', 'fr', 'de']);
    // Близкий по стране язык понятнее английского
    expect([['ca-ES'], ['gl'], ['eu-ES', 'es'], ['kk-KZ'], ['be']].map(guessLang)).toEqual(['es', 'es', 'es', 'ru', 'ru']);
    expect(lang()).toBe('ru');
  });

  it('пересказ шага на английском', async () => {
    await setLang('en');
    expect(summary(makeStep('ocr'))).toMatch(/^English/);
    expect(summary(makeStep('watermark', { text: 'DRAFT' }))).toBe('Text, “DRAFT”');
  });

  it('сценарий, сохранённый прежней версией, открывается', () => {
    const old = new TextEncoder().encode(JSON.stringify({ ottisk: 'сценарий', name: 'Старый', steps: [{ tool: 'compress', opts: {} }] }));
    expect(scenarioFromFile(old)?.name).toBe('Старый');
  });
});

describe('поиск инструмента на каждом языке', () => {
  const list = () => [...PLACES, ...TOOLS].map((x) => ({ title: x.title, lead: x.lead, words: x.words ?? '' }));

  it.each(OTHERS)('слова из подсказки «попробуйте одно слово» и правда что-то находят: %s', async (code) => {
    await setLang(code);
    for (const key of ['Ничего не нашлось. Попробуйте одно слово: «повернуть», «таблица», «пароль».', 'Ничего не нашлось. Попробуйте одно слово: «пароль», «сжать», «печать».']) {
      const words = [...t(key).matchAll(/[“„«]\s?([^“”„«»]+?)\s?[”“»]/g)].map((m) => m[1]);
      expect(words).toHaveLength(3);
      for (const word of words) expect(rank(list(), word), word).not.toEqual([]);
    }
  });

  it.each([
    ['es', { unir: 'merge', juntar: 'merge', dividir: 'split', comprimir: 'compress', girar: 'rotate', contraseña: 'protect', contrasena: 'protect', 'marca de agua': 'watermark', traducir: 'translate', 'reconocer texto': 'ocr' }],
    ['de', { zusammenfügen: 'merge', zusammenfugen: 'merge', verbinden: 'merge', aufteilen: 'split', komprimieren: 'compress', drehen: 'rotate', passwort: 'protect', wasserzeichen: 'watermark', übersetzen: 'translate', texterkennung: 'ocr' }],
    ['fr', { fusionner: 'merge', assembler: 'merge', diviser: 'split', compresser: 'compress', pivoter: 'rotate', tourner: 'rotate', 'mot de passe': 'protect', filigrane: 'watermark', traduire: 'translate', 'reconnaître le texte': 'ocr' }],
    ['pt', { juntar: 'merge', unir: 'merge', dividir: 'split', comprimir: 'compress', girar: 'rotate', senha: 'protect', "marca d'água": 'watermark', 'marca d’agua': 'watermark', traduzir: 'translate', 'reconhecer texto': 'ocr' }],
  ] as [Lang, Record<string, string>][])('обычные слова приводят к нужному инструменту, даже без значков над буквами: %s', async (code, want) => {
    await setLang(code);
    expect(Object.fromEntries(Object.entries(want).map(([word, id]) => [word, rank(list(), word).slice(0, 3).some((x) => x.title === toolById(id)!.title) ? id : rank(list(), word).slice(0, 3).map((x) => x.title)]))).toEqual(want);
  });

  it.each([['ru', 'в'], ['en', 'to'], ['es', 'a'], ['de', 'in'], ['fr', 'en'], ['pt', 'para']] as [Lang, string][])('порядок слов важен: «word в pdf» и «pdf в word» это разные инструменты: %s', async (code, to) => {
    await setLang(code);
    expect([rank(list(), `word ${to} pdf`)[0]?.title, rank(list(), `pdf ${to} word`)[0]?.title]).toEqual([toolById('office-to-pdf')!.title, toolById('to-word')!.title]);
  });

  it('народные слова на каждом языке', async () => {
    const lost: string[] = [];
    for (const [code, words] of Object.entries({
      es: { subrayar: 'view', firmar: 'sign', escanear: 'scan', censurar: 'redact', resumen: 'summary', 'borrar páginas': 'delete-pages' },
      de: { zusammenführen: 'merge', unterschreiben: 'stamp', scannen: 'scan', schwärzen: 'redact', vorlesen: 'read-aloud', 'seiten löschen': 'delete-pages' },
      fr: { surligner: 'view', signer: 'sign', scanner: 'scan', caviarder: 'redact', signets: 'bookmarks', 'supprimer des pages': 'delete-pages' },
      pt: { destacar: 'view', assinar: 'sign', escanear: 'scan', tarjar: 'redact', resumo: 'summary', 'excluir páginas': 'delete-pages' },
    })) {
      await setLang(code as Lang);
      for (const [word, id] of Object.entries(words)) {
        const title = [...PLACES, ...TOOLS].find((x) => x.id === id)!.title;
        if (!rank(list(), word).slice(0, 4).some((x) => x.title === title)) lost.push(`${code}: ${word} → ${id}`);
      }
    }
    expect(lost).toEqual([]);
  });
});

describe('документы на других языках', () => {
  it('страницы понимает словами на всех языках программы', () => {
    for (const odd of ['odd', 'нечёт', 'impares', 'ungerade', 'impaires', 'ímpares']) expect(parsePages(odd, 5), odd).toEqual([0, 2, 4]);
    for (const even of ['even', 'чет', 'pares', 'gerade', 'paires', 'par']) expect(parsePages(even, 5), even).toEqual([1, 3]);
    for (const last of ['last', 'последняя', 'última', 'ultima', 'letzte', 'dernière', 'derniere']) expect(parsePages(last, 5), last).toEqual([4]);
    for (const first of ['first', 'первая', 'primera', 'erste', 'première', 'primeira']) expect(parsePages(first, 5), first).toEqual([0]);
    for (const all of ['all', 'все', 'todas', 'alle', 'toutes']) expect(parsePages(all, 3), all).toEqual([0, 1, 2]);
    expect(parsePages('1, 4-última', 6)).toEqual([0, 3, 4, 5]);
    expect(parsePages('4-letzte', 6)).toEqual([3, 4, 5]);
    expect(() => parsePages('первомай-', 5)).toThrow();
    expect(() => parsePages('pears', 5)).toThrow();
  });

  it('имя файла и номера собирает по английским словам', async () => {
    await setLang('en');
    const f = await makePdf({ pages: 2, name: 'Report.pdf', text: () => ['Invoice No. 48', 'from Linden Paper Workshop'] });
    expect(await smartName(f, { template: '{file} {number:3}, {pages} p., {text:Invoice No\\. (\\d+)}', index: 6 })).toBe('Report 007, 2 p., 48');
    const [r] = await pageNumbers(f, { ...toolById('page-numbers')!.defaults, template: 'Page {n} of {total}' } as unknown as Parameters<typeof pageNumbers>[1]);
    const seen = await inspect(r.bytes);
    expect(seen.text[1]).toContain('Page 2 of 2');
  });

  it('письма по списку принимают {file} и {number}, но столбец с таким именем важнее', async () => {
    const f = await makePdf({ pages: 1, name: 'Card.pdf', text: () => ['Dear {{Name}}'] });
    const table = (s: string) => ({ name: 'list.csv', bytes: new TextEncoder().encode(s) });
    const names = async (csv: string) => (await mailMerge(f, { table: table(csv), output: 'files', fileName: '{file} {number} {Name}', flatten: true } as Parameters<typeof mailMerge>[1], ctx)).map((x) => x.name);
    expect(await names('Name;City\nAnna;Leeds\nPeter;York\n')).toEqual(['Card 1 Anna.pdf', 'Card 2 Peter.pdf']);
    expect(await names('Name;number\nAnna;17\n')).toEqual(['Card 17 Anna.pdf']);
  });

  it.each([
    ['phone', 'Call (415) 555-2671 or 415-555-2672, +44 20 7946 0958', ['(415) 555-2671', '415-555-2672', '+44 20 7946 0958']],
    ['ssn', 'SSN 536-22-1234, order 000-12-3456', ['536-22-1234']],
    ['iban', 'IBAN GB29 NWBK 6016 1331 9268 19 or DE89370400440532013000', ['GB29 NWBK 6016 1331 9268 19', 'DE89370400440532013000']],
    ['date', 'Signed 2026-12-24, December 5, 2026 and 5th Jan 2027', ['2026-12-24', 'December 5, 2026', '5th Jan 2027']],
    ['sum', 'Total $1,234.56 or €99, 12 USD', ['$1,234.56', '€99', '12 USD']],
    // Разряды отделяют точкой, запятой, пробелом и апострофом. Закрыть нужно всё число, а не его хвост.
    ['sum', 'Gesamt 1.234,56 €, total 1 234 567,89 €, R$ 1.234,56, CHF 1’250.50, 1,234.56 USD', ['1.234,56 €', '1 234 567,89 €', 'R$ 1.234,56', 'CHF 1’250.50', '1,234.56 USD']],
    ['date', '5. Dezember 2026, 1er janvier 2027, 5 décembre 2026, 24 de diciembre de 2026, 3 de março de 2027', ['5. Dezember 2026', '1er janvier 2027', '5 décembre 2026', '24 de diciembre de 2026', '3 de março de 2027']],
    ['phone', '+33 1 23 45 67 89, +49 30 12345678, +34 91 123 45 67, +55 11 91234-5678', ['+33 1 23 45 67 89', '+49 30 12345678', '+34 91 123 45 67', '+55 11 91234-5678']],
    ['dni', 'DNI 12345678Z, NIE X-1234567-L, CIF B12345678, pedido 12345678', ['12345678Z', 'X-1234567-L', 'B12345678']],
    ['steuer', 'Steuer-ID: 12 345 678 901, IdNr. 12345678901, SV-Nummer 65 170839 J 003, Rechnung 12345678901', ['12 345 678 901', '12345678901', '65 170839 J 003']],
    ['nir', 'N° SS 1 85 05 78 006 084 36 ou 285052A00608436, facture 185', ['1 85 05 78 006 084 36', '285052A00608436']],
    ['cpf', 'CPF 123.456.789-09, CNPJ 12.345.678/0001-95, pedido 123.456.789', ['123.456.789-09', '12.345.678/0001-95']],
  ])('находит личные данные: %s', (key, text, want) => {
    expect(deco.personal([key]).flatMap((re) => text.match(re) ?? [])).toEqual(want);
  });

  it.each([
    ['fr', 'Tél. 01 23 45 67 89 ou 06.12.34.56.78', ['01 23 45 67 89', '06.12.34.56.78']],
    ['de', 'Tel. 030 12345678, (030) 123456, 0171/1234567', ['030 12345678', '(030) 123456', '0171/1234567']],
    ['es', 'Tel. 612 345 678, 91 123 45 67', ['612 345 678', '91 123 45 67']],
    ['pt', 'Tel. (11) 91234-5678, 11 3123-4567', ['(11) 91234-5678', '11 3123-4567']],
  ] as [Lang, string, string[]][])('номера без кода страны узнаёт там, где на этом языке говорят: %s', async (code, text, want) => {
    const seen = () => deco.personal(['phone']).flatMap((re) => text.match(re) ?? []);
    expect(seen()).not.toEqual(want);
    await setLang(code);
    expect(seen()).toEqual(want);
  });

  it('у каждого шаблона личных данных есть подпись', async () => {
    expect(redactLabels().map(([k]) => k).sort()).toEqual(Object.keys(deco.REDACT_PATTERNS).sort());
    // Номера своей страны стоят выше чужих
    for (const [code, own] of [['ru', 'snils'], ['en', 'ssn'], ['es', 'dni'], ['de', 'steuer'], ['fr', 'nir'], ['pt', 'cpf']] as [Lang, string][]) {
      await setLang(code);
      const list = redactLabels().map(([k]) => k);
      for (const foreign of ['snils', 'ssn', 'dni', 'steuer', 'nir', 'cpf'].filter((k) => k !== own)) expect(list.indexOf(own), `${code}: ${own}, ${foreign}`).toBeLessThan(list.indexOf(foreign));
    }
  });

  it('календарь может начинаться с воскресенья', async () => {
    await setLang('en');
    const o = { ...toolById('paper')!.defaults, kind: 'calendar', month: '2026-11' };
    const text = async (week: string) => (await inspect((await paper({ ...o, week } as unknown as Parameters<typeof paper>[0]))[0].bytes)).text[0].replace(/\s+/g, ' ');
    const [sun, mon] = [await text('sun'), await text('mon')];
    expect(sun).toContain('November');
    expect(sun.search(/Sun/)).toBeLessThan(sun.search(/Mon/));
    expect(mon.search(/Mon/)).toBeLessThan(mon.search(/Sun/));
  });

  it.each([
    ['es', 'Calendario enero 2027.pdf', 'Enero', ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom']],
    ['de', 'Kalender Januar 2027.pdf', 'Januar', ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']],
    ['fr', 'Calendrier janvier 2027.pdf', 'Janvier', ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim']],
    ['pt', 'Calendário janeiro 2027.pdf', 'Janeiro', ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom']],
    ['ru', 'Календарь январь 2027.pdf', 'Январь', ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']],
  ] as [Lang, string, string, string[]][])('на узком листе дни недели сокращаются так, как принято: %s', async (code, name, month, days) => {
    await setLang(code);
    const [file] = await paper({ ...toolById('paper')!.defaults, kind: 'calendar', month: '2027-01', paper: 'A6' } as unknown as Parameters<typeof paper>[0]);
    const text = (await inspect(file.bytes)).text[0].replace(/\s+/g, ' ');
    expect(file.name).toBe(name);
    expect(text).toContain(month);
    expect(days.filter((d) => !text.includes(d))).toEqual([]);
  });
});
