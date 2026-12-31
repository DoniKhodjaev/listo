import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scenarioToFile } from '@/app/scenarios';
import { PasswordError, UserError, type OutFile, type PdfFile } from '@/core/env';
import type { Terminal } from '@/terminal/io';
import { parse } from '@/terminal/options';
import { work } from '@/terminal/work';
import { toolById } from '@/tools/registry';
import type { Opts, ToolCtx } from '@/tools/types';

vi.hoisted(() => { (globalThis as { window?: unknown }).window = { listo: {} }; });

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const pdf = (s: string) => `%PDF-1.7 ${s}`;

/** Терминал, у которого диск и экран в памяти. Как файлы ищет настоящий, проверяет named.test.ts */
function make(files: Record<string, string>, o: { screen?: boolean; input?: string; workflows?: string } = {}) {
  const out: (string | Uint8Array)[] = [], err: string[] = [], steps: string[] = [];
  const at = (word: string) => {
    if (word.endsWith('*')) return Object.keys(files).filter((f) => f.startsWith(word.slice(0, -1)) && !f.slice(word.length - 1).includes('/'));
    return files[word] !== undefined ? [word] : Object.keys(files).filter((f) => f.startsWith(`${word}/`) && !f.slice(word.length + 1).includes('/'));
  };
  const io: Terminal = {
    words: [], env: {}, settings: {}, screen: { out: !!o.screen, err: !!o.screen, width: 80 },
    find: async (w) => at(w).map((path) => ({ path, name: path.split('/').at(-1)!, chosen: files[w] !== undefined })),
    async read(p) { steps.push(`read ${p}`); return bytes(files[p]); },
    input: async () => bytes(o.input ?? ''),
    target: async (w) => ({ folder: !/\.\w+$/.test(w), path: w, exists: files[w] !== undefined }),
    async save({ beside, out: to, name, overwrite }, b) {
      const folder = to ? (/\.\w+$/.test(to) ? to.split('/').slice(0, -1).join('/') : to) : beside?.split('/').slice(0, -1).join('/');
      const [, stem, ext] = /^(.*?)(\.\w+)?$/.exec(name)!;
      let p = folder ? `${folder}/${name}` : name;
      for (let n = 2; !overwrite && files[p] !== undefined; n++) p = `${folder ? `${folder}/` : ''}${stem} (${n})${ext ?? ''}`;
      files[p] = text(b);
      steps.push(`save ${p}`);
      return p;
    },
    async print(x) { out.push(x); },
    async complain(x) { err.push(x); },
    progress() {},
    workflows: async () => (o.workflows === undefined ? null : bytes(o.workflows)),
    exit() {},
  };
  return { io, out, err, steps, files };
}

type Run = (files: PdfFile[], o: Opts, ctx: ToolCtx) => Promise<OutFile[]>;
const one = (name: string, s: string, more: Partial<OutFile> = {}): OutFile => ({ name, bytes: bytes(s), mime: 'application/pdf', ...more });
/** Инструменты считают в своих потоках, которых здесь нет: подменяем только сам расчёт */
const real = new Map<string, Run>();
function fake(id: string, run: Run) {
  const tool = toolById(id)!;
  if (!real.has(id)) real.set(id, tool.run!);
  tool.run = run;
}
const press: Run = async ([f]) => [one(f.name.replace('.pdf', ', сжатый.pdf'), `сжато ${text(f.bytes)}`, { note: 'меньше на 10%' })];

beforeEach(() => {
  for (const [id, run] of real) toolById(id)!.run = run;
  fake('compress', press);
  fake('merge', async (files) => [one('Объединённый документ.pdf', files.map((f) => text(f.bytes)).join(' + '))]);
});

describe('результат', () => {
  it('ложится рядом с исходным файлом, а его путь печатается для следующей команды', async () => {
    const x = make({ 'д/a.pdf': pdf('a'), 'b.pdf': pdf('b') });
    expect(await work(parse(['compress', 'д/a.pdf', 'b.pdf']), x.io)).toBe(0);
    expect(x.files['д/a, сжатый.pdf']).toBe(`сжато ${pdf('a')}`);
    expect(x.out.sort()).toEqual(['b, сжатый.pdf', 'д/a, сжатый.pdf']);
    expect(x.err).toEqual([]);
  });

  it('человеку рядом с именем видно, что получилось, а с -q тихо', async () => {
    const x = make({ 'a.pdf': pdf('a') }, { screen: true });
    await work(parse(['compress', 'a.pdf']), x.io);
    expect(x.out).toEqual(['a, сжатый.pdf  (меньше на 10%)']);
    const quiet = make({ 'a.pdf': pdf('a') }, { screen: true });
    await work(parse(['compress', 'a.pdf', '-q']), quiet.io);
    expect([quiet.out, quiet.err]).toEqual([[], []]);
    expect(quiet.files['a, сжатый.pdf']).toBeTruthy();
  });

  it('идёт в папку или в файл, который назвали', async () => {
    const x = make({ 'a.pdf': pdf('a'), 'b.pdf': pdf('b') });
    await work(parse(['compress', 'a.pdf', 'b.pdf', '-o', 'готово']), x.io);
    expect(Object.keys(x.files)).toContain('готово/b, сжатый.pdf');
    await work(parse(['merge', 'a.pdf', 'b.pdf', '-o', 'итог/всё.pdf']), x.io);
    expect(x.files['итог/всё.pdf']).toBe(`${pdf('a')} + ${pdf('b')}`);
  });

  it('готовый файл не затирает без разрешения и говорит об этом до работы', async () => {
    let ran = 0;
    fake('compress', async (...a) => { ran++; return press(...a); });
    const x = make({ 'a.pdf': pdf('a'), 'c.pdf': 'старый' });
    expect(await work(parse(['compress', 'a.pdf', '-o', 'c.pdf']), x.io)).toBe(1);
    expect([ran, x.files['c.pdf']]).toEqual([0, 'старый']);
    expect(x.err[0]).toContain('--overwrite');
    expect(await work(parse(['compress', 'a.pdf', '-o', 'c.pdf', '--overwrite']), x.io)).toBe(0);
    expect(x.files['c.pdf']).toBe(`сжато ${pdf('a')}`);
  });

  it('несколько файлов в один не складывает', async () => {
    const x = make({ 'a.pdf': pdf('a'), 'b.pdf': pdf('b') });
    await expect(work(parse(['compress', 'a.pdf', 'b.pdf', '-o', 'c.pdf']), x.io)).rejects.toMatchObject({ code: 'usage' });
    expect(x.files['c.pdf']).toBeUndefined();
  });

  it('если результатов несколько, имена получают номера', async () => {
    fake('split', async () => Array.from({ length: 11 }, (_, i) => one(`часть ${i + 1}.pdf`, String(i + 1))));
    const x = make({ 'a.pdf': pdf('a') });
    await work(parse(['split', 'a.pdf', '-o', 'том.pdf']), x.io);
    expect([x.files['том-01.pdf'], x.files['том-11.pdf']]).toEqual(['1', '11']);
  });

  it('расширение говорит правду, даже если попросили другое', async () => {
    fake('to-word', async () => [one('a.docx', 'word')]);
    const x = make({ 'a.pdf': pdf('a') });
    expect(await work(parse(['to-word', 'a.pdf', '-o', 'отчёт.pdf']), x.io)).toBe(0);
    expect(x.files['отчёт.docx']).toBe('word');
    expect(x.err[0]).toContain('отчёт.docx');
    fake('image-convert', async () => [one('a.jpg', 'снимок')]);
    const y = make({ 'a.png': '\x89PNG\r\n\x1a\n' });
    await work(parse(['image-convert', 'a.png', '-o', 'b.jpeg']), y.io);
    expect(y.files['b.jpeg']).toBe('снимок');
    expect(y.err).toEqual([]);
  });

  it('с чертой отдаёт сам файл следующей программе, и ничего кроме него', async () => {
    const x = make({ 'a.pdf': pdf('a') }, { screen: true });
    expect(await work(parse(['compress', 'a.pdf', '-o', '-']), x.io)).toBe(0);
    expect(x.out.map((b) => text(b as Uint8Array))).toEqual([`сжато ${pdf('a')}`]);
    expect(x.steps.filter((s) => s.startsWith('save'))).toEqual([]);
    await expect(work(parse(['compress', 'a.pdf', 'b.pdf', '-o', '-']), make({ 'a.pdf': pdf('a'), 'b.pdf': pdf('b') }).io)).rejects.toMatchObject({ code: 'usage' });
    fake('split', async () => [one('1.pdf', '1'), one('2.pdf', '2')]);
    const y = make({ 'a.pdf': pdf('a') });
    expect(await work(parse(['split', 'a.pdf', '-o', '-']), y.io)).toBe(1);
    expect(y.out).toEqual([]);
  });

  it('о потерянном предупреждает, а о пустом результате говорит', async () => {
    fake('compress', async ([f]) => (f.name === 'a.pdf' ? [one('a2.pdf', 'x', { warn: 'подпись стала недействительной' })] : []));
    const x = make({ 'a.pdf': pdf('a'), 'b.pdf': pdf('b') });
    expect(await work(parse(['compress', 'a.pdf', 'b.pdf', '-q']), x.io)).toBe(0);
    expect(x.err.sort()).toEqual(['a2.pdf: подпись стала недействительной', 'b.pdf: результата нет']);
    // Файл забирает следующая программа, а предупреждение всё равно видит человек
    const y = make({ 'a.pdf': pdf('a') });
    expect(await work(parse(['compress', 'a.pdf', '-o', '-']), y.io)).toBe(0);
    expect([y.out.map((b) => text(b as Uint8Array)), y.err]).toEqual([['x'], ['a2.pdf: подпись стала недействительной']]);
  });
});

describe('исходные файлы', () => {
  it('ошибка в одном не мешает остальным, но код выхода о ней помнит', async () => {
    fake('compress', async (files, ...rest) => { if (files[0].name === 'b.pdf') throw new UserError('файл повреждён'); return press(files, ...rest); });
    const x = make({ 'a.pdf': pdf('a'), 'b.pdf': pdf('b'), 'c.pdf': pdf('c') });
    expect(await work(parse(['compress', 'a.pdf', 'b.pdf', 'нет.pdf', 'c.pdf']), x.io)).toBe(1);
    expect(x.out.sort()).toEqual(['a, сжатый.pdf', 'c, сжатый.pdf']);
    expect(x.err).toEqual(['нет.pdf: такого файла нет', 'b.pdf: файл повреждён']);
  });

  it('документ без одной из частей не собирает', async () => {
    const x = make({ 'a.pdf': pdf('a'), 'b.pdf': pdf('b') });
    expect(await work(parse(['merge', 'a.pdf', 'нет.pdf', 'b.pdf']), x.io)).toBe(1);
    expect(x.out).toEqual([]);
    expect(x.steps).toEqual([]);
  });

  it('если для сборки мало файлов, говорит об этом до работы', async () => {
    const x = make({ 'a.pdf': pdf('a') });
    expect(await work(parse(['merge', '*']), x.io)).toBe(1);
    expect([x.err, x.steps]).toEqual([['Нужно хотя бы 2 файла.'], []]);
  });

  it('из папки и по маске берёт только подходящие, а названный по имени негодный не пропускает молча', async () => {
    const x = make({ 'д/a.pdf': pdf('a'), 'д/b.docx': 'PK', 'д/c.txt': 'текст', 'з.docx': 'PK' });
    expect(await work(parse(['compress', 'д']), x.io)).toBe(0);
    expect(x.out).toEqual(['д/a, сжатый.pdf']);
    expect(await work(parse(['compress', 'з.docx']), x.io)).toBe(1);
    expect(x.err.at(-1)).toBe('з.docx: не подходит, здесь годятся PDF');
    expect(await work(parse(['compress', 'д/c*']), x.io)).toBe(1);
    expect(x.err.at(-1)).toBe('д/c*: подходящих файлов нет, здесь годятся PDF');
  });

  it('PDF без расширения всё равно PDF', async () => {
    const x = make({ 'скан': pdf('a') });
    expect(await work(parse(['compress', 'скан']), x.io)).toBe(0);
  });

  it('один файл дважды не считает, а в сборке повтор имеет смысл', async () => {
    const x = make({ 'a.pdf': pdf('a'), 'b.pdf': pdf('b') });
    await work(parse(['compress', 'a.pdf', '*', 'a.pdf']), x.io);
    expect(x.steps.filter((s) => s.startsWith('read'))).toEqual(['read a.pdf', 'read b.pdf']);
    const y = make({ 'обложка.pdf': pdf('о'), 'a.pdf': pdf('a') });
    await work(parse(['merge', 'обложка.pdf', '*', 'обложка.pdf']), y.io);
    expect(y.files['Объединённый документ.pdf']).toBe([pdf('о'), pdf('a'), pdf('о')].join(' + '));
  });

  it('берёт документ от предыдущей программы', async () => {
    const x = make({}, { input: pdf('поток') });
    expect(await work(parse(['compress', '-']), x.io)).toBe(0);
    expect(x.files['stdin, сжатый.pdf']).toBe(`сжато ${pdf('поток')}`);
  });

  it('защищённый файл открывает паролем, а без него подсказывает, что добавить', async () => {
    fake('compress', async ([f], ...rest) => { if (f.password !== '123') throw new PasswordError(f.name, !!f.password); return press([f], ...rest); });
    const x = make({ 'a.pdf': pdf('a') });
    expect(await work(parse(['compress', 'a.pdf']), x.io)).toBe(1);
    expect(x.err[0]).toMatch(/a\.pdf.*--password/);
    expect(await work(parse(['compress', 'a.pdf', '--password', '123']), x.io)).toBe(0);
  });

  it('файлы из параметров читает и отдаёт инструменту', async () => {
    let got: Opts = {};
    fake('attachments', async ([f], o) => { got = o; return [one(f.name, 'x')]; });
    const x = make({ 'a.pdf': pdf('a'), 'таблица.xlsx': 'PK', 'смета.pdf': pdf('с') });
    await work(parse(['attachments', 'a.pdf', '--files', 'таблица.xlsx', '--files', 'смета.pdf']), x.io);
    expect(got.files.map((f: { name: string; bytes: Uint8Array }) => [f.name, text(f.bytes)])).toEqual([['таблица.xlsx', 'PK'], ['смета.pdf', pdf('с')]]);
    const y = make({ 'a.pdf': pdf('a') });
    expect(await work(parse(['attachments', 'a.pdf', '--files', 'нет.xlsx']), y.io)).toBe(1);
    expect(y.err).toEqual(['нет.xlsx: такого файла нет']);
  });

  it('без исходных файлов результат идёт в текущую папку', async () => {
    fake('paper', async () => [one('Клетка.pdf', 'x')]);
    const x = make({});
    expect(await work(parse(['paper']), x.io)).toBe(0);
    expect(x.out).toEqual(['Клетка.pdf']);
  });
});

describe('сценарии', () => {
  const own = (name: string, ...tools: [string, Opts?][]) => ({ id: name, name, changed: 0, steps: tools.map(([tool, opts], i) => ({ id: `${name}${i}`, tool, opts: { ...toolById(tool)!.defaults, ...opts } })) });
  const list = (...all: ReturnType<typeof own>[]) => `[${all.map((s) => text(scenarioToFile(s))).join(',')}]`;

  it('свой находит по имени без оглядки на большие буквы, готовый ещё и по короткому имени', async () => {
    fake('flatten', async ([f]) => [one('x.pdf', `плоский ${text(f.bytes)}`)]);
    const x = make({ 'a.pdf': pdf('a') }, { workflows: list(own('Для почты', ['flatten'], ['compress'])) });
    expect(await work(parse(['run', 'для Почты', 'a.pdf', '-o', 'g']), x.io)).toBe(0);
    expect(x.files['g/a.pdf']).toBe(`сжато плоский ${pdf('a')}`);
    fake('redact', async ([f]) => [one('x.pdf', `скрыт ${text(f.bytes)}`)]);
    fake('sanitize', async ([f]) => [one('x.pdf', `чист ${text(f.bytes)}`)]);
    for (const name of ['ready-hide', 'Скрыть личные данные']) {
      const y = make({ 'a.pdf': pdf('a') });
      expect(await work(parse(['run', name, 'a.pdf', '-o', 'g']), y.io), name).toBe(0);
      expect(y.files['g/a.pdf']).toBe(`чист скрыт ${pdf('a')}`);
    }
  });

  it('берёт сценарий из файла, а незнакомое имя подсказывает', async () => {
    const x = make({ 'a.pdf': pdf('a'), 'почта.json': text(scenarioToFile(own('Почта', ['compress']))) });
    expect(await work(parse(['run', 'почта.json', 'a.pdf', '-o', 'g']), x.io)).toBe(0);
    expect(x.files['g/a.pdf']).toBe(`сжато ${pdf('a')}`);
    await expect(work(parse(['run', 'Для почт', 'a.pdf']), make({ 'a.pdf': pdf('a') }, { workflows: list(own('Для почты', ['compress'])) }).io)).rejects.toThrow('Для почты');
  });

  it('пароль для шага берёт из команды: в сценарии его нет', async () => {
    let got: Opts = {};
    fake('protect', async ([f], o) => { got = o; return [one(f.name, 'x')]; });
    const x = make({ 'a.pdf': pdf('a') }, { workflows: list(own('Закрыть', ['protect'])) });
    expect(await work(parse(['run', 'Закрыть', 'a.pdf', '--open-password', 'секрет', '-o', 'g']), x.io)).toBe(0);
    expect(got.openPassword).toBe('секрет');
  });

  it('пароль, который стоял в окне, просит назвать, а не отдаёт документ открытым', async () => {
    const x = make({ 'a.pdf': pdf('a') }, { workflows: list(own('Закрыть', ['protect', { openPassword: 'тайна' }])) });
    await expect(work(parse(['run', 'Закрыть', 'a.pdf']), x.io)).rejects.toThrow('--open-password');
    expect(x.steps).toEqual([]);
  });

  it('о том, что мешает, говорит до работы', async () => {
    const x = make({ 'a.pdf': pdf('a') }, { workflows: list(own('Печать', ['stamp'])) });
    expect(await work(parse(['run', 'Печать', 'a.pdf']), x.io)).toBe(1);
    expect(x.err[0]).toContain('Печать и подпись');
    expect(x.steps).toEqual([]);
  });
});
