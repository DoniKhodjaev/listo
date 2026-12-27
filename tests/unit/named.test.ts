import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error модуль главного процесса без типов
import { Named } from '../../desktop/named.mjs';

const windows = process.platform === 'win32';
let dir = '';
const at = (...p: string[]) => path.join(dir, ...p);
const make = (name: string, text = name) => {
  fs.mkdirSync(path.dirname(at(name)), { recursive: true });
  fs.writeFileSync(at(name), text);
};
const read = (p: string) => fs.readFileSync(p, 'utf8');
const bytes = (s: string) => new TextEncoder().encode(s);
const names = (list: { name: string }[]) => list.map((x) => x.name);

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'listo-named-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('исходные файлы', () => {
  it('файл находится от текущей папки и по полному пути', async () => {
    make('Договор 1.pdf');
    make('сканы/a.pdf');
    const n = new Named(['Договор 1.pdf', at('сканы', 'a.pdf'), 'нет.pdf'], dir);
    expect(await n.find('Договор 1.pdf')).toEqual([{ path: at('Договор 1.pdf'), name: 'Договор 1.pdf', chosen: true }]);
    expect(names(await n.find(at('сканы', 'a.pdf')))).toEqual(['a.pdf']);
    expect(await n.find('нет.pdf')).toEqual([]);
    expect(new TextDecoder().decode(await n.read(at('Договор 1.pdf')))).toBe('Договор 1.pdf');
  });

  it('маску раскрывает сама: командная строка Windows этого не умеет', async () => {
    for (const f of ['скан10.pdf', 'скан2.pdf', 'Скан1.PDF', 'письмо.docx', '.скрытый.pdf', 'папка.pdf/x.pdf', 'b/1.pdf', 'c/2.pdf', '[1].pdf']) make(f);
    const n = new Named(['*.pdf', 'скан?.pdf', '*/*.pdf', '[1].pdf', 'b*', '*.txt'], dir);
    // По порядку номеров, а не букв: иначе десятый скан встанет перед вторым
    const all = await n.find('*.pdf');
    expect(names(all)).toEqual(windows ? ['[1].pdf', 'Скан1.PDF', 'скан2.pdf', 'скан10.pdf'] : ['[1].pdf', 'скан2.pdf', 'скан10.pdf']);
    expect(all.every((x: { chosen: boolean }) => !x.chosen)).toBe(true);
    expect(names(await n.find('скан?.pdf'))).toEqual(windows ? ['Скан1.PDF', 'скан2.pdf'] : ['скан2.pdf']);
    expect((await n.find('*/*.pdf')).map((x: { path: string }) => path.relative(dir, x.path).replaceAll('\\', '/'))).toEqual(['b/1.pdf', 'c/2.pdf', 'папка.pdf/x.pdf']);
    // Скобки в имени бывают часто, и маской они не считаются
    expect(names(await n.find('[1].pdf'))).toEqual(['[1].pdf']);
    // Маска, под которую попала папка, берёт файлы из неё не сама: их надо назвать
    expect(await n.find('b*')).toEqual([]);
    expect(await n.find('*.txt')).toEqual([]);
  });

  it('папка значит файлы в ней, но не во вложенных', async () => {
    for (const f of ['сканы/2.pdf', 'сканы/10.pdf', 'сканы/.DS_Store', 'сканы/старые/1.pdf']) make(f);
    const n = new Named(['сканы', '.'], dir);
    expect(names(await n.find('сканы'))).toEqual(['2.pdf', '10.pdf']);
    expect(await n.find('.')).toEqual([]);
  });

  it('чужого не отдаёт: ни прочитать, ни найти то, чего в команде нет', async () => {
    make('a.pdf');
    make('тайна.pdf');
    const n = new Named(['a.pdf', '--pfx=тайна.pdf'], dir);
    await expect(n.find('b.pdf')).rejects.toThrow();
    await expect(n.read(at('a.pdf'))).rejects.toThrow();
    await n.find('a.pdf');
    await n.read(at('a.pdf'));
    await expect(n.read(at('тайна.pdf'))).rejects.toThrow();
    // Значение после знака равенства тоже назвал человек
    expect(names(await n.find('тайна.pdf'))).toEqual(['тайна.pdf']);
  });
});

describe('куда писать', () => {
  it('рядом с исходным файлом и под свободным именем', async () => {
    make('д/a.pdf');
    make('д/a, сжатый.pdf', 'старый');
    const n = new Named([path.join('д', 'a.pdf')], dir);
    const [f] = await n.find(path.join('д', 'a.pdf'));
    const p = await n.save({ beside: f.path, name: 'a, сжатый.pdf' }, bytes('новый'));
    expect(p).toBe(at('д', 'a, сжатый (2).pdf'));
    expect([read(p), read(at('д', 'a, сжатый.pdf'))]).toEqual(['новый', 'старый']);
    expect(await n.save({ beside: f.path, name: 'a, сжатый.pdf', overwrite: true }, bytes('новый'))).toBe(at('д', 'a, сжатый.pdf'));
    expect(read(at('д', 'a, сжатый.pdf'))).toBe('новый');
    // Рядом с файлом, которого не называли, не пишем
    await expect(n.save({ beside: at('a.pdf'), name: 'x.pdf' }, bytes('x'))).rejects.toThrow();
  });

  it('одновременные результаты с одним именем не затирают друг друга', async () => {
    make('a.pdf');
    const n = new Named(['a.pdf'], dir);
    const [f] = await n.find('a.pdf');
    const list = await Promise.all(Array.from({ length: 12 }, (_, i) => n.save({ beside: f.path, name: 'страница.txt' }, bytes(`№ ${i}`))));
    expect(new Set(list).size).toBe(12);
    expect(new Set(list.map(read)).size).toBe(12);
    expect(fs.readdirSync(dir).filter((x) => x.endsWith('.tmp'))).toEqual([]);
  });

  it('старый файл заменяет, если велели, а только что записанный этой же командой нет', async () => {
    for (const f of ['a/x.pdf', 'b/x.pdf']) make(f);
    make('готово/x.pdf', 'старый');
    const words = [path.join('a', 'x.pdf'), path.join('b', 'x.pdf')];
    const n = new Named([...words, 'готово'], dir);
    const list: string[] = [];
    for (const w of words) list.push(await n.save({ beside: (await n.find(w))[0].path, out: 'готово', name: 'x.pdf', overwrite: true }, bytes(w[0])));
    expect(list).toEqual([at('готово', 'x.pdf'), at('готово', 'x (2).pdf')]);
    expect(list.map(read)).toEqual(['a', 'b']);
  });

  it('если команду прервали, недописанного файла не остаётся', async () => {
    const big = new Uint8Array(60_000_000);
    const cut = async (overwrite: boolean, seen: string) => {
      const n = new Named([], dir);
      const saving = n.save({ name: 'большой.bin', overwrite }, big).catch(() => {});
      for (let i = 0; i < 1e5 && !fs.readdirSync(dir).some((x) => x.endsWith(seen)); i++) await new Promise((ok) => setImmediate(ok));
      expect(n.unfinished.size).toBe(1);
      n.drop();
      await saving;
    };
    await cut(false, '.bin');
    expect(fs.readdirSync(dir)).toEqual([]);
    // Готовое остаётся, а замена, которую прервали, прежнего файла не трогает
    make('большой.bin', 'старый');
    await cut(true, '.tmp');
    expect(fs.readdirSync(dir)).toEqual(['большой.bin']);
    expect(read(at('большой.bin'))).toBe('старый');
  });

  it('после обрыва новых файлов не заводит, даже если уже собирался', async () => {
    make('старый.pdf', 'старый');
    const n = new Named(['готово'], dir);
    // Папку ещё готовят, а программу уже закрывают
    const saving = [n.save({ out: 'готово', name: 'a.pdf' }, bytes('1')), n.save({ name: 'старый.pdf', overwrite: true }, bytes('2'))].map((x) => x.catch(() => 'отказ'));
    n.drop();
    expect(await Promise.all(saving)).toEqual(['отказ', 'отказ']);
    expect(fs.readdirSync(dir, { recursive: true }).filter((x) => String(x).endsWith('.pdf'))).toEqual(['старый.pdf']);
    expect(read(at('старый.pdf'))).toBe('старый');
  });

  it('понимает, файл это или папка', async () => {
    make('готово/x.txt');
    make('есть.pdf');
    const n = new Named(['-o', 'готово', 'новая', 'новая.папка/', 'итог.pdf', 'есть.pdf', path.join('далеко', 'глубоко', 'x.pdf')], dir);
    expect(await n.target('готово')).toEqual({ folder: true, path: at('готово'), exists: true });
    expect(await n.target('новая')).toEqual({ folder: true, path: at('новая'), exists: false });
    expect(await n.target('новая.папка/')).toEqual({ folder: true, path: at('новая.папка'), exists: false });
    expect(await n.target('итог.pdf')).toEqual({ folder: false, path: at('итог.pdf'), exists: false });
    expect(await n.target('есть.pdf')).toEqual({ folder: false, path: at('есть.pdf'), exists: true });
    await expect(n.target('чужая')).rejects.toThrow();
    // Недостающие папки появляются сами
    expect(await n.save({ out: 'новая', name: 'a.pdf' }, bytes('1'))).toBe(at('новая', 'a.pdf'));
    expect(await n.save({ out: path.join('далеко', 'глубоко', 'x.pdf'), name: 'x.pdf' }, bytes('2'))).toBe(at('далеко', 'глубоко', 'x.pdf'));
    expect(read(at('далеко', 'глубоко', 'x.pdf'))).toBe('2');
  });

  it('несколько результатов под одним именем получают номера', async () => {
    const n = new Named(['лист.png'], dir);
    expect(await n.save({ out: 'лист.png', name: 'лист-01.png' }, bytes('1'))).toBe(at('лист-01.png'));
    // Имя из инструмента папку поменять не может
    expect(await n.save({ out: 'лист.png', name: '../../вон.png' }, bytes('1'))).toBe(at('вон.png'));
  });

  it('без исходных файлов пишет в текущую папку', async () => {
    const n = new Named([], dir);
    expect(await n.save({ name: 'бумага.pdf' }, bytes('1'))).toBe(at('бумага.pdf'));
  });

  it('на место, куда нельзя, говорит словами, а лишнего не оставляет', async () => {
    make('занято', 'это файл, а не папка');
    const n = new Named([path.join('занято', 'x.pdf')], dir);
    await expect(n.save({ out: path.join('занято', 'x.pdf'), name: 'x.pdf' }, bytes('1'))).rejects.toThrow();
    expect(read(at('занято'))).toBe('это файл, а не папка');
  });
});
