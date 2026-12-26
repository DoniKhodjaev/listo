import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error модуль главного процесса без типов
import { Access } from '../../desktop/access.mjs';
// @ts-expect-error модуль главного процесса без типов
import { freePath, put, safeName } from '../../desktop/disk.mjs';
// @ts-expect-error модуль главного процесса без типов
import { systemFonts } from '../../desktop/fonts.mjs';

let dir = '';
const at = (...x: string[]) => path.join(dir, ...x);
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'listo диск ')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const windows = process.platform === 'win32';

describe('запись на диск', () => {
  it('новый файл появляется, старый заменяется, временных не остаётся', async () => {
    await put(at('Акт.pdf'), Buffer.from('один'));
    await put(at('Акт.pdf'), Buffer.from('два'));
    expect(readFileSync(at('Акт.pdf'), 'utf8')).toBe('два');
    expect(readdirSync(dir)).toEqual(['Акт.pdf']);
  });

  it('файл, защищённый от записи, остаётся прежним', async () => {
    writeFileSync(at('Архив.pdf'), 'старый');
    chmodSync(at('Архив.pdf'), 0o444);
    await expect(put(at('Архив.pdf'), Buffer.from('новый'))).rejects.toMatchObject({ code: expect.stringMatching(/^E(PERM|ACCES)$/) });
    expect(readFileSync(at('Архив.pdf'), 'utf8')).toBe('старый');
    expect(readdirSync(dir)).toEqual(['Архив.pdf']);
    chmodSync(at('Архив.pdf'), 0o666);
  });

  it('файл, который в этот миг читает другая программа, всё равно записывается', async () => {
    writeFileSync(at('Акт.pdf'), 'старый');
    const reader = await open(at('Акт.pdf'));
    setTimeout(() => void reader.close(), 300);
    await put(at('Акт.pdf'), Buffer.from('новый'));
    expect(readFileSync(at('Акт.pdf'), 'utf8')).toBe('новый');
    expect(readdirSync(dir)).toEqual(['Акт.pdf']);
  });

  it.runIf(windows)('если файл так и не отпустили, прежний остаётся целым', async () => {
    writeFileSync(at('Акт.pdf'), 'старый');
    const reader = await open(at('Акт.pdf'));
    await expect(put(at('Акт.pdf'), Buffer.from('новый'))).rejects.toMatchObject({ code: 'EPERM' });
    await reader.close();
    expect(readFileSync(at('Акт.pdf'), 'utf8')).toBe('старый');
    expect(readdirSync(dir)).toEqual(['Акт.pdf']);
  });

  it.skipIf(windows)('права и ссылки на файл сохраняются', async () => {
    writeFileSync(at('Общий.pdf'), 'старый');
    chmodSync(at('Общий.pdf'), 0o640);
    mkdirSync(at('стол'));
    symlinkSync(at('Общий.pdf'), at('стол', 'ссылка.pdf'));
    await put(at('стол', 'ссылка.pdf'), Buffer.from('новый'));
    expect(lstatSync(at('стол', 'ссылка.pdf')).isSymbolicLink()).toBe(true);
    expect(readFileSync(at('Общий.pdf'), 'utf8')).toBe('новый');
    expect(statSync(at('Общий.pdf')).mode & 0o777).toBe(0o640);
  });

  it.skipIf(windows)('в файл из закрытой папки пишем напрямую', async () => {
    mkdirSync(at('закрыто'));
    writeFileSync(at('закрыто', 'Акт.pdf'), 'старый');
    chmodSync(at('закрыто'), 0o555);
    await put(at('закрыто', 'Акт.pdf'), Buffer.from('новый'));
    chmodSync(at('закрыто'), 0o755);
    expect(readFileSync(at('закрыто', 'Акт.pdf'), 'utf8')).toBe('новый');
    expect(readdirSync(at('закрыто'))).toEqual(['Акт.pdf']);
  });

  it('имя файла годится для любой системы, занятое получает номер', () => {
    expect(safeName('../../a:b?.pdf')).toBe('a_b_.pdf');
    writeFileSync(at('Акт.pdf'), '');
    expect(freePath(dir, 'Акт.pdf')).toBe(at('Акт (2).pdf'));
    expect(existsSync(at('Акт (2).pdf'))).toBe(false);
  });

  it('длинное русское имя укорачивается по буквам, расширение остаётся', () => {
    const name = `${'Договор поставки бумаги и картона '.repeat(8)}.pdf`;
    const cut = safeName(name, 240);
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(240);
    expect(Buffer.byteLength(cut)).toBeGreaterThan(236);
    expect(cut).toMatch(/^Договор поставки [а-яА-Я ]+\.pdf$/);
    expect(safeName(name, Infinity)).toBe(name);
  });
});

describe('доступ к файлам', () => {
  const file = () => at('access.json');
  it('в Linux «Акт» и «акт» это разные файлы, в Windows и macOS один', () => {
    const strict = new Access(file(), true);
    strict.allow('files', at('Акт.pdf'));
    expect(strict.check(at('Акт.pdf'))).toBe(at('Акт.pdf'));
    expect(() => strict.check(at('акт.pdf'))).toThrow();
    const loose = new Access(file(), false);
    loose.allow('files', at('Акт.pdf'));
    expect(loose.check(at('акт.pdf'))).toBe(at('акт.pdf'));
  });

  it('имя с «й» находится, даже если macOS записала его двумя знаками', () => {
    const a = new Access(file(), false);
    a.allow('folders', at('Мой стол'.normalize('NFD')));
    expect(a.checkFolder(at('Мой стол'.normalize('NFC')))).toBe(at('Мой стол'));
    expect(() => a.checkFolder(at('Чужой стол'))).toThrow();
  });
});

describe('шрифты системы', () => {
  it('находятся и во вложенных папках, а сломанный файл не мешает остальным', async () => {
    mkdirSync(at('truetype', 'своё'), { recursive: true });
    const [name] = readdirSync('public/fonts/pdf').filter((n) => /\.ttf$/i.test(n));
    writeFileSync(at('truetype', 'своё', 'Свой.TTF'), readFileSync(path.join('public/fonts/pdf', name)));
    writeFileSync(at('truetype', 'сломан.ttf'), 'не шрифт');
    const list = await systemFonts([dir, at('нет такой папки')]);
    expect(list).toHaveLength(1);
    expect(list[0].file).toBe(at('truetype', 'своё', 'Свой.TTF'));
    expect(list[0].family.length).toBeGreaterThan(3);
  });
});
