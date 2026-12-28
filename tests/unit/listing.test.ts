import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANGS } from '@/i18n';
import { OCR_LANGS } from '@/services/langs';
import { MT_FROM, MT_TO } from '@/services/mt-langs';
import { BLENDS } from '@/tools/blends';
import { TOOLS } from '@/tools/registry';
import { fill, PICTURES, table, type StorePage } from '../../scripts/listing.mjs';

const pages = JSON.parse(readFileSync('desktop/store/listing.json', 'utf8')) as Record<string, StorePage>;
const blends = BLENDS.flatMap((g) => g.options).length;
const digits = (s: string) => [...s.matchAll(/\d+/g)].map((m) => +m[0]);
const manifest = readFileSync('desktop/store/AppxManifest.xml', 'utf8');
/** Имя, которое закреплено за программой в Partner Center. «Listo» в магазине занято другими */
const NAME = 'OpenListo';

describe('пакет для Microsoft Store', () => {
  it('в магазине, в меню «Пуск» и в подсказке настроек программу зовут одинаково', () => {
    expect(/<DisplayName>([^<]*)</.exec(manifest)?.[1]).toBe(NAME);
    expect(/<uap:VisualElements DisplayName="([^"]*)"/.exec(manifest)?.[1]).toBe(NAME);
    expect(/nameInWindows = desktop\?\.store \? '([^']*)'/.exec(readFileSync('src/app/desktop.ts', 'utf8'))?.[1]).toBe(NAME);
  });

  /** Имя семейства пакетов. Windows выводит его из имени пакета и отпечатка издателя, и Partner Center показывает его рядом с ними */
  const family = (name: string, publisher: string) => {
    const bits = [...createHash('sha256').update(Buffer.from(publisher, 'utf16le')).digest().subarray(0, 8)].map((x) => x.toString(2).padStart(8, '0')).join('');
    return `${name}_${`${bits}0`.match(/.{5}/g)!.map((x) => '0123456789abcdefghjkmnpqrstvwxyz'[parseInt(x, 2)]).join('')}`;
  };

  // Пакет с другими значениями магазин не примет, а ошибка в любом знаке меняет имя семейства
  it('имя и издатель те самые, что выдал магазин', () => {
    expect(family('Microsoft.WindowsStore', 'CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US')).toBe('Microsoft.WindowsStore_8wekyb3d8bbwe');
    const [, name, publisher] = /<Identity Name="([^"]*)" Publisher="([^"]*)"/.exec(manifest)!;
    expect(family(name!, publisher!)).toBe('DoniyorKhodjaev.OpenListo_dz8388bd0a3gt');
    expect(/<PublisherDisplayName>([^<]*)</.exec(manifest)?.[1]).toBe('Doniyor Khodjaev');
  });
});

describe('страница в Microsoft Store', () => {
  it('есть на всех языках программы', () => expect(Object.keys(pages).sort()).toEqual(LANGS.map(([x]) => x).sort()));

  it.each(Object.keys(pages))('%s: числа совпадают с программой', (lang) => {
    const { text, features, captions } = pages[lang]!;
    const all = text.join('\n');
    for (const n of [OCR_LANGS.length, MT_FROM.length, MT_TO.length]) expect(digits(all), `${n}`).toContain(n);
    expect(digits(features.join('\n'))).toEqual([blends, OCR_LANGS.length, MT_FROM.length, MT_TO.length]);
    expect(digits(captions.at(-1)!)).toEqual([TOOLS.length]);
  });

  it.each(Object.keys(pages))('%s: первая же строка говорит, что это и есть Listo', (lang) => {
    expect(pages[lang]!.text[0]).toMatch(new RegExp(`\\bListo\\b.*\\b${NAME}\\b`));
  });

  // Поля магазина длиннее не бывают: https://learn.microsoft.com/windows/apps/publish/publish-your-app/msix/add-and-edit-store-listing-info
  it.each(Object.keys(pages))('%s: тексты помещаются в поля', (lang) => {
    const { short, text, features, captions, terms } = pages[lang]!;
    expect(short.length).toBeLessThanOrEqual(270);
    expect(text.join('\n').length).toBeLessThanOrEqual(10_000);
    expect(features.length).toBeLessThanOrEqual(20);
    for (const f of [...features, ...captions]) expect(f.length, f).toBeLessThanOrEqual(200);
    expect(captions).toHaveLength(PICTURES.length);
    expect(terms.length).toBeLessThanOrEqual(7);
    for (const x of terms) expect(x.length, x).toBeLessThanOrEqual(40);
    expect(terms.join(' ').split(' ').length).toBeLessThanOrEqual(21);
  });

  // Правило 11.16 магазина: если отвечает генеративный ИИ, это говорят в описании и дают адрес, куда пожаловаться на ответ
  const AI: Record<string, RegExp> = { en: /generative AI/, ru: /генеративный ИИ/, es: /IA generativa/, de: /generative KI/, fr: /IA générative/, pt: /IA generativa/ };
  it.each(Object.keys(pages))('%s: сказано, что на вопросы о документе отвечает ИИ и куда писать о плохом ответе', (lang) => {
    const about = pages[lang]!.text.filter((x) => AI[lang]!.test(x));
    expect(about).toHaveLength(1);
    expect(about[0]).toContain('Ollama');
    expect(about[0]).toMatch(/https:\/\/openlisto\.com\/help\.html$/);
  });

  it('на разных языках рассказано об одном и том же', () => {
    const shape = ({ text, features, captions, terms }: StorePage) => [text.length, features.length, captions.length, terms.length];
    for (const p of Object.values(pages)) expect(shape(p)).toEqual(shape(pages.ru!));
  });
});

describe('таблица Partner Center', () => {
  const blank = '\ufeffField,ID,Type (Тип),default,en-us\r\n'
    + 'Description,2,Text,,"Old, ""quoted""\r\ntext"\r\n'
    + 'Title,4,Text,,Listo PDF\r\n'
    + 'AdditionalLicenseTerms,13,Text,,\r\n'
    + 'DesktopScreenshot1,100,Relative path,,\r\n'
    + 'DesktopScreenshot9,108,Relative path,,\r\n'
    + 'Feature1,700,Text,,\r\n'
    + 'Feature20,719,Text,,old\r\n'
    + 'SearchTerm2,901,Text,,\r\n';

  it('читает кавычки, запятые и переносы строк внутри ячеек', () => {
    expect(table(blank)[1]).toEqual(['Description', '2', 'Text', '', 'Old, "quoted"\r\ntext']);
  });

  it('вписывает тексты и кадры, а чужие столбцы, номера и название не трогает', () => {
    const { csv, missing } = fill(blank, { en: pages.en!, ru: pages.ru! });
    expect(csv.startsWith('\ufeff')).toBe(true);
    const rows = table(csv);
    expect(rows[0]).toEqual(['Field', 'ID', 'Type (Тип)', 'default', 'en-us', 'ru-ru']);
    const row = (name: string) => rows.find(([x]) => x === name)!;
    expect(row('Description').slice(0, 4)).toEqual(['Description', '2', 'Text', '']);
    expect(row('Description')[5]).toBe(pages.ru!.text.join('\r\n'));
    expect(row('Title')).toEqual(['Title', '4', 'Text', '', 'Listo PDF', '']);
    // Одну ссылку магазин показывает ссылкой. Без неё он обещал бы людям свои условия, а Listo выпущен по лицензии MIT
    expect(row('AdditionalLicenseTerms').slice(4)).toEqual(['https://openlisto.com/terms.html', 'https://openlisto.com/terms.html']);
    expect(row('DesktopScreenshot1').slice(4)).toEqual([`store/en/${PICTURES[0]}.png`, `store/ru/${PICTURES[0]}.png`]);
    // Лишние строки остаются пустыми, а прежнее из них уходит
    expect(row('DesktopScreenshot9').slice(4)).toEqual(['', '']);
    expect(row('Feature20').slice(4)).toEqual(['', '']);
    expect(row('SearchTerm2')[4]).toBe(pages.en!.terms[1]);
    // О полях, которых в таблице не нашлось, говорит: молча потерять текст нельзя
    expect(missing).toContain('ShortDescription');
    expect(missing).toContain('Feature2');
    expect(missing).not.toContain('Feature1');
  });

  // Настоящая таблица кончается двумя десятками строк из одних запятых
  it('пустые строки в конце таблицы оставляет пустыми', () => {
    const { csv } = fill(`${blank}${',,,,\r\n'.repeat(3)}`, { en: pages.en! });
    expect(table(csv).slice(-3)).toEqual(Array(3).fill(['', '', '', '', '']));
    expect(table(csv).find(([x]) => x === 'Feature1')?.[4]).toBe(pages.en!.features[0]);
  });
});
