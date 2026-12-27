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

describe('страница в Microsoft Store', () => {
  it('есть на всех языках программы', () => expect(Object.keys(pages).sort()).toEqual(LANGS.map(([x]) => x).sort()));

  it.each(Object.keys(pages))('%s: числа совпадают с программой', (lang) => {
    const { text, features, captions } = pages[lang]!;
    const all = text.join('\n');
    for (const n of [OCR_LANGS.length, MT_FROM.length, MT_TO.length]) expect(digits(all), `${n}`).toContain(n);
    expect(digits(features.join('\n'))).toEqual([blends, OCR_LANGS.length, MT_FROM.length, MT_TO.length]);
    expect(digits(captions.at(-1)!)).toEqual([TOOLS.length]);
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

  it('на разных языках рассказано об одном и том же', () => {
    const shape = ({ text, features, captions, terms }: StorePage) => [text.length, features.length, captions.length, terms.length];
    for (const p of Object.values(pages)) expect(shape(p)).toEqual(shape(pages.ru!));
  });
});

describe('таблица Partner Center', () => {
  const blank = '\ufeffField,ID,Type (Тип),default,en-us\r\n'
    + 'Description,2,Text,,"Old, ""quoted""\r\ntext"\r\n'
    + 'Title,4,Text,,Listo PDF\r\n'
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
});
