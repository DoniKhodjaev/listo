import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error модуль главного процесса без типов
import { home } from '../../desktop/home.mjs';

let dir = '';
const at = (...x: string[]) => path.join(dir, ...x);
const put = (...x: string[]) => {
  mkdirSync(at(...x.slice(0, -1)), { recursive: true });
  writeFileSync(at(...x), x.join('/'));
};
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'listo-home-'));
  mkdirSync(at('data'));
  mkdirSync(at('app'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('папка с данными программы', () => {
  it('у установленной лежит среди данных Windows, у программы из архива рядом с ней', () => {
    expect(home(at('data'), at('app'), true, true)).toBe(at('app', 'listo-data'));
    expect(readFileSync(at('app', 'listo-data', 'readme.txt'), 'utf8')).toContain('Здесь файлы и настройки Listo');
    put('app', 'Uninstall Listo.exe');
    expect(home(at('data'), at('app'), true, true)).toBe(at('data', 'Listo'));
    expect(home(at('data'), at('app'), false, true)).toBe(at('data', 'Listo dev'));
  });

  it('папка прежнего имени переезжает целиком, а новую не подменяет', () => {
    put('app', 'Uninstall Listo.exe');
    put('data', 'Ottisk', 'IndexedDB', 'files.db');
    expect(home(at('data'), at('app'), true, true)).toBe(at('data', 'Listo'));
    expect(readdirSync(at('data'))).toEqual(['Listo']);
    expect(readFileSync(at('data', 'Listo', 'IndexedDB', 'files.db'), 'utf8')).toBe('data/Ottisk/IndexedDB/files.db');
    put('data', 'Ottisk', 'late.txt');
    expect(home(at('data'), at('app'), true, true)).toBe(at('data', 'Listo'));
    expect(readdirSync(at('data')).sort()).toEqual(['Listo', 'Ottisk']);
  });

  it('то же у программы из архива', () => {
    put('app', 'ottisk-data', 'window.json');
    expect(home(at('data'), at('app'), true, true)).toBe(at('app', 'listo-data'));
    expect(readdirSync(at('app'))).toEqual(['listo-data']);
    expect(readdirSync(at('app', 'listo-data')).sort()).toEqual(['readme.txt', 'window.json']);
  });

  it('в macOS и Linux программа рядом с собой ничего не пишет', () => {
    expect(home(at('data'), at('app'), true, false)).toBe(at('data', 'Listo'));
    expect(readdirSync(at('app'))).toEqual([]);
  });
});
