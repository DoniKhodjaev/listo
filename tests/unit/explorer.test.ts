import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error модуль главного процесса без типов
import { Explorer, PLACES, regFile } from '../../desktop/explorer.mjs';

const EXE = 'C:\\Users\\Анна "Т"\\Listo\\Listo.exe';
const MENU = { pdf: [{ id: 'editor', title: 'Открыть в редакторе' }, { id: 'merge', title: 'Объединить' }], image: [{ id: 'images-to-pdf', title: 'Сделать PDF' }], office: [] };

/** Прочитать файл реестра так, как его читает reg.exe */
function read(text: string) {
  const made: Record<string, Record<string, string>> = {};
  const gone: string[] = [];
  let at = '';
  for (const line of text.split('\r\n').slice(1)) {
    const key = /^\[(-?)(.+)\]$/.exec(line);
    if (key?.[1]) gone.push(key[2]);
    else if (key) made[(at = key[2])] = {};
    else if (line) {
      const [, name, value] = /^(@|"\w+")="((?:[^"\\]|\\[\\"])*)"$/.exec(line)!;
      made[at][name.replaceAll('"', '')] = value.replace(/\\(.)/g, '$1');
    }
  }
  return { made, gone };
}

describe('меню Проводника', () => {
  it('записывает пункты с нужными командами', () => {
    const text = regFile(EXE, 'Listo', MENU);
    expect(text.startsWith('Windows Registry Editor Version 5.00\r\n')).toBe(true);
    const { made, gone } = read(text);
    const pdf = 'HKEY_CURRENT_USER\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell\\Listo';
    expect(made[pdf]).toEqual({ MUIVerb: 'Listo', Icon: `${EXE},0`, SubCommands: '' });
    expect(made[`${pdf}\\shell\\2-merge`]).toEqual({ MUIVerb: 'Объединить' });
    expect(made[`${pdf}\\shell\\2-merge\\command`]).toEqual({ '@': `"${EXE}" --do=merge "%1"` });
    // Единственное действие стоит в меню сразу, без вложенного списка
    const image = pdf.replace('.pdf', 'image');
    expect(made[image]).toEqual({ MUIVerb: 'Сделать PDF', Icon: `${EXE},0` });
    expect(made[`${image}\\command`]['@']).toContain('--do=images-to-pdf');
    expect(Object.keys(made).some((k) => k.includes('.docx'))).toBe(false);
    // Свои прежние ветки уходят целиком, под старым именем программы тоже. Чужие не задеты.
    expect(gone).toHaveLength(2 * Object.values(PLACES).flat().length);
    expect(gone.every((k) => /\\shell\\(Listo|Ottisk)$/.test(k))).toBe(true);
  });

  it('выключенное меню только убирает, а чужое в команду не попадает', () => {
    expect(Object.keys(read(regFile(EXE, 'Listo', null)).made)).toEqual([]);
    const { made } = read(regFile(EXE, 'Listo', { ...MENU, pdf: [{ id: 'merge" & calc', title: 'x' }, { id: 'merge', title: 'a\r\n[HKEY_CURRENT_USER\\Software\\Evil]' }] }));
    expect(Object.keys(made).every((k) => k.includes('\\shell\\Listo'))).toBe(true);
    expect(Object.values(made).filter((v) => v['@']).map((v) => v['@']).join()).not.toContain('calc');
  });

  it('программа удаления убирает те же ветки', () => {
    const nsh = readFileSync('desktop/installer.nsh', 'utf8');
    for (const place of Object.values(PLACES).flat()) expect(nsh).toContain(`SystemFileAssociations\\${place}\\shell\\Listo"`);
  });

  it('две программы, которые пишут меню одновременно, не портят его друг другу', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'listo меню '));
    const put = async (exe: string) => {
      let got = '';
      const explorer = new Explorer(folder, async ([, file]: [string, string]) => {
        await new Promise((r) => setTimeout(r, 20));
        got = (await readFile(file, 'utf16le')).slice(1);
      });
      await explorer.set(exe, 'Listo', MENU);
      return got;
    };
    const exes = ['C:\\Programs\\Listo\\Listo.exe', 'E:\\Listo\\Listo.exe', EXE];
    expect(await Promise.all(exes.map(put))).toEqual(exes.map((exe) => regFile(exe, 'Listo', MENU)));
    // Временных файлов после себя не оставляют
    expect(await readdir(folder)).toEqual([]);
    await rm(folder, { recursive: true });
  });
});
