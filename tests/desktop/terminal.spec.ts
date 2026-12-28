/** Команды терминала: программа настоящая, а окна нет. */
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error сборка помощника без типов
import { compile } from '../../desktop/win/build.mjs';

const ROOT = process.cwd();
const electronPath = createRequire(import.meta.url)('electron') as unknown as string;
const { version } = createRequire(import.meta.url)('../../package.json') as { version: string };

interface Said { code: number | null; out: string; err: string; bytes: Buffer; ms: number }
interface Call {
  cwd?: string;
  env?: Record<string, string>;
  input?: Uint8Array;
  /** Файл, который Electron выполнит раньше самой программы */
  first?: string;
  on?(p: ChildProcess): void;
}
interface Box {
  dir: string;
  env: Record<string, string>;
  /** Вызвать программу так же, как это делает команда listo */
  listo(words: string[], o?: Call): Promise<Said>;
  /** Обычное окно с теми же данными */
  open(): Promise<{ app: ElectronApplication; page: Page }>;
}
const windows = process.platform === 'win32';
const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : [];

const it = test.extend<{ box: Box }, { command: string }>({
  /** Программу запускает то же, что и у людей: в Windows помощник, в macOS и Linux сценарий, до которого ведёт ссылка */
  command: [async ({}, use) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'listo command '));
    if (windows) {
      compile(path.join(dir, 'listo.exe'), 'Проверка', ['desktop/win/Command.cs'], ['System.Core']);
      compile(path.join(dir, 'Break.exe'), 'Проверка', ['tests/setup/Break.cs']);
    } else {
      const program = path.join(dir, 'app', process.platform === 'darwin' ? 'MacOS/Listo' : 'listo'), script = path.join(dir, 'app', 'resources', 'bin', 'listo');
      for (const f of [program, script]) await mkdir(path.dirname(f), { recursive: true });
      // В macOS в stderr пишет и сама система, и не всякий раз: пусть здесь она пишет всегда
      const noise = process.platform === 'darwin' ? "echo 'заметка системы' >&2\n" : '';
      await writeFile(program, `#!/bin/sh\n${noise}exec ${[electronPath, ...sandbox].map((x) => `'${x}'`).join(' ')} \${FIRST:+-r "$FIRST"} '${ROOT}' "$@"\n`);
      await copyFile('desktop/unix/listo', script);
      for (const f of [program, script]) await chmod(f, 0o755);
      await symlink(path.join('app', 'resources', 'bin', 'listo'), path.join(dir, 'listo'));
    }
    await use(dir);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }, { scope: 'worker' }],
  box: async ({ command }, use) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'оттиск терминал '));
    const data = path.join(dir, 'данные');
    await mkdir(data);
    await writeFile(path.join(data, 'window.json'), '{"lang":"ru"}');
    const env = { ...(process.env as Record<string, string>), LISTO_DATA: data, LISTO_HIDDEN: '1', LISTO_TEST: '1', LISTO_PROGRAM: `"${electronPath}" "${ROOT}"` };
    const exe = path.join(command, windows ? 'listo.exe' : 'listo');
    const apps: ElectronApplication[] = [], going = new Set<ChildProcess>();
    await use({
      dir, env,
      async open() {
        const app = await _electron.launch({ args: [...sandbox, ROOT], env });
        apps.push(app);
        const page = await app.firstWindow();
        await page.waitForSelector('main');
        return { app, page };
      },
      listo: (words, o = {}) => new Promise((ok, no) => {
        const start = Date.now();
        const p = spawn(exe, words, { cwd: o.cwd ?? dir, env: { ...env, ...(o.first && { FIRST: o.first, LISTO_PROGRAM: `"${electronPath}" -r "${o.first}" "${ROOT}"` }), ...o.env }, stdio: 'pipe', windowsHide: true });
        going.add(p);
        const out: Buffer[] = [], err: Buffer[] = [];
        p.stdout.on('data', (b) => out.push(b));
        p.stderr.on('data', (b) => err.push(b));
        p.on('error', no);
        p.on('close', (code) => {
          going.delete(p);
          const bytes = Buffer.concat(out);
          ok({ code, bytes, out: bytes.toString('utf8'), err: Buffer.concat(err).toString('utf8'), ms: Date.now() - start });
        });
        p.stdin.on('error', () => {});
        p.stdin.end(o.input);
        o.on?.(p);
      }),
    });
    // Команда, которая зависла, не должна пережить проверку
    for (const p of going) p.kill('SIGKILL');
    for (const id of running(dir)) try { process.kill(id, 'SIGKILL'); } catch { /* уже закрылась */ }
    await Promise.all(apps.map((a) => a.close().catch(() => {})));
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  },
});

async function paper(file: string, text: string, pages = 1): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) doc.addPage([595, 842]).drawText(`${text} ${i + 1}`, { x: 60, y: 760, size: 24, font });
  await writeFile(file, await doc.save());
  return file;
}
/** Программы, которые открыли с файлом из этой папки: окно живёт само по себе и ничьим потомком не числится */
const running = (dir: string) => opened(dir).map((x) => parseInt(x, 10));
function opened(dir: string): string[] {
  const mark = path.basename(dir).split(' ').at(-1)!;
  const list = windows
    ? execFileSync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='electron.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: 'utf8', windowsHide: true })
    : execFileSync('ps', ['-Ao', 'pid=,args='], { encoding: 'utf8', maxBuffer: 2 ** 26 });
  return list.split('\n').filter((x) => x.includes(mark) && !x.includes('--type='));
}
const pages = async (file: string) => (await PDFDocument.load(await readFile(file))).getPageCount();

it('инструмент работает без окна: результат рядом, путь на экране, код 0', async ({ box }) => {
  await paper(path.join(box.dir, 'Счёт № 5.pdf'), 'Invoice', 2);
  await paper(path.join(box.dir, 'Акт.pdf'), 'Act');
  const r = await box.listo(['merge', 'Счёт № 5.pdf', 'Акт.pdf', '-o', path.join('готово', 'всё вместе.pdf')]);
  expect([r.code, r.err]).toEqual([0, '']);
  expect(r.out).toBe(`${path.join('готово', 'всё вместе.pdf')}\n`);
  expect(await pages(path.join(box.dir, 'готово', 'всё вместе.pdf'))).toBe(3);
  test.info().annotations.push({ type: 'время', description: `${r.ms} мс` });
});

it('справка, версия и список инструментов', async ({ box }) => {
  const [version_, help, tools, one] = await Promise.all([['--version'], [], ['tools'], ['help', 'merge']].map((w) => box.listo(w.length ? w : ['help'])));
  expect([version_.code, version_.out]).toEqual([0, `Listo ${version}\n`]);
  expect([help.code, help.err]).toEqual([0, '']);
  expect(help.out).toContain('listo merge');
  expect(tools.out).toMatch(/^ {2}compress +\S/m);
  expect(one.out).toContain('--[no-]bookmarks');
  // Строка во всю ширину окна в консоли Windows оставляет после себя пустую
  const narrow = await box.listo(['help', 'split'], { env: { LISTO_SCREEN: 'out,err,60' } });
  expect(Math.max(...narrow.out.split('\n').map((x) => x.length))).toBe(59);
});

it('неверную команду объясняет в stderr, код 2', async ({ box }) => {
  await paper(path.join(box.dir, 'a.pdf'), 'A');
  const r = await box.listo(['compres', 'a.pdf']);
  expect([r.code, r.out]).toEqual([2, '']);
  expect(r.err).toContain('compress');
  const gone = await box.listo(['compress', 'нет.pdf']);
  expect([gone.code, gone.out, gone.err]).toEqual([1, '', 'нет.pdf: такого файла нет\n']);
  expect((await readdir(box.dir)).sort()).toEqual(['a.pdf', 'данные']);
});

it('если stderr занят системой, говорит по третьему каналу', async ({ box }) => {
  const p = spawn(electronPath, [...sandbox, ROOT, '--', 'rotate', 'нет.pdf'], { cwd: box.dir, env: { ...box.env, LISTO_ERRORS: '3' }, stdio: ['ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true });
  const said = ['', '', '', ''];
  for (const n of [1, 2, 3]) p.stdio[n]!.on('data', (b) => { said[n] += b; });
  const code = await new Promise((ok) => p.on('close', ok));
  expect([code, said[1]!.trim(), said[3]]).toEqual([1, '', 'нет.pdf: такого файла нет\n']);
  expect(said[2]).not.toContain('нет.pdf');
});

it('с чертой берёт документ у предыдущей программы и отдаёт следующей', async ({ box }) => {
  const file = await paper(path.join(box.dir, 'a.pdf'), 'A', 3);
  const r = await box.listo(['delete-pages', '-', '--pages', '2', '-o', '-'], { input: await readFile(file) });
  expect([r.code, r.err]).toEqual([0, '']);
  expect((await PDFDocument.load(r.bytes)).getPageCount()).toBe(2);
  const text = await box.listo(['to-text', '-', '-o', '-'], { input: r.bytes });
  expect(text.out).toMatch(/A 1[\s\S]*A 3/);
  expect(text.out).not.toContain('A 2');
});

it('вывод доходит целиком, даже если читают его медленно', async ({ box }) => {
  const file = await paper(path.join(box.dir, 'a.pdf'), 'A', 900);
  const slow = await box.listo(['rotate', file, '-o', '-'], { on: (p) => { p.stdout!.pause(); setTimeout(() => p.stdout!.resume(), 5000); } });
  expect([slow.code, slow.err]).toEqual([0, '']);
  expect(slow.ms).toBeGreaterThan(5000);
  expect((await PDFDocument.load(slow.bytes)).getPageCount()).toBe(900);
});

it('много файлов сразу, и ход работы на экране', async ({ box }) => {
  const dir = path.join(box.dir, 'сканы');
  await mkdir(dir);
  for (let i = 1; i <= 30; i++) await paper(path.join(dir, `скан ${i}.pdf`), `Scan ${i}`);
  await writeFile(path.join(dir, 'битый.pdf'), '%PDF-1.7 дальше ничего нет');
  const r = await box.listo(['rotate', path.join('сканы', '*.pdf'), '-o', 'готово'], { env: { LISTO_SCREEN: 'out,err,60' } });
  expect(r.code).toBe(1);
  expect(await readdir(path.join(box.dir, 'готово'))).toHaveLength(30);
  // Экран перерисовывает одну строку, а сообщение об ошибке остаётся
  const lines = r.err.split('\r');
  expect(lines.some((x) => /^ *\d+% /.test(x))).toBe(true);
  expect(Math.max(...lines.map((x) => x.length))).toBeLessThan(200);
  expect(r.err).toMatch(/битый\.pdf: .+\n/);
  expect(r.out.trim().split('\n')).toHaveLength(30);
});

it('рядом с открытым окном и одновременно друг с другом', async ({ box }) => {
  const { app } = await box.open();
  await paper(path.join(box.dir, 'a.pdf'), 'A', 2);
  const all = await Promise.all([1, 2, 3, 4].map(() => box.listo(['compress', 'a.pdf'])));
  expect(all.map((r) => [r.code, r.err])).toEqual(all.map(() => [0, '']));
  // Имя одно, а файла четыре: никто ничего не затёр
  expect(new Set(all.map((r) => r.out)).size).toBe(4);
  expect((await readdir(box.dir)).filter((n) => n.endsWith('.pdf'))).toHaveLength(5);
  expect(app.windows()).toHaveLength(1);
});

/** Нажать Ctrl+C в терминале и запомнить, когда. В Windows это делает отдельная программа: сигналов там нет */
const interrupt = (p: ChildProcess, command: string, ms = 0) => new Promise<number>((ok) => {
  const pressed = () => ok(Date.now());
  setTimeout(() => {
    if (windows) return void execFile(path.join(command, 'Break.exe'), [String(p.pid)], pressed);
    p.kill('SIGINT');
    pressed();
  }, ms);
});

// Эти проверки занимают весь компьютер, и вместе одна мешала бы другой вовремя нажать
it.describe('прервать', () => {
  it.describe.configure({ mode: 'default' });
  const long = ['to-images', 'a.pdf', '-o', 'листы', '--dpi', '300'];

  it('команда заканчивается сразу', async ({ box, command }) => {
    await paper(path.join(box.dir, 'a.pdf'), 'A', 400);
    await paper(path.join(box.dir, 'b.pdf'), 'B');
    let pressed!: Promise<number>;
    // Один лист готов и назван на экране, а четыреста ещё в работе. По часам этого не узнать: занятый компьютер
    // запускает программу дольше, и тогда её останавливает система
    const r = await box.listo([...long, 'b.pdf'], { on: (p) => { pressed = once(p.stdout!, 'data').then(() => interrupt(p, command)); } });
    const end = Date.now();
    expect([r.code, r.out.trim(), r.err]).toEqual([130, path.join('листы', 'b-01.png'), '']);
    expect(end - await pressed).toBeLessThan(5000);
  });

  it('можно в любой миг, и лишнего команда не скажет', async ({ box, command }) => {
    await paper(path.join(box.dir, 'a.pdf'), 'A', 400);
    // Команд сразу восемь, поэтому каждой хватит одного потока
    await writeFile(path.join(box.env.LISTO_DATA, 'window.json'), '{"lang":"ru","workers":1}');
    const moments = [300, 400, 500, 600, 800, 1000, 1300, 1700];
    const all = await Promise.all(moments.map((ms) => box.listo(long, { on: (p) => void interrupt(p, command, ms) })));
    // Команду, которая ещё не взялась за дело, останавливает сама система, и кода у неё нет
    expect(all.map((r) => [r.code ?? 130, r.err])).toEqual(moments.map(() => [130, '']));
  });

  it('Electron сам поймал обрыв и закрывает программу: команда так же молчит и отвечает, что её прервали', async ({ box }) => {
    await paper(path.join(box.dir, 'a.pdf'), 'A', 400);
    const moments = [0, 5, 20, 60, 150, 400];
    const all = await Promise.all(moments.map((ms) => box.listo(long, { first: path.resolve('tests/setup/quit.cjs'), env: { QUIT_AT: String(ms) } })));
    expect(all.map((r) => [r.code, r.err])).toEqual(moments.map(() => [130, '']));
  });
});

it('слова доходят такими, как их написали', async ({ box }) => {
  const odd = 'имя "в кавычках" %PATH% & ^ \\конец\\';
  const r = await box.listo(['run', odd, 'a.pdf']);
  expect(r.code).toBe(2);
  expect(r.err).toContain(odd);
  // Пустое слово тоже слово: у анкеты может не быть заголовка
  await paper(path.join(box.dir, 'a.pdf'), 'A');
  const empty = await box.listo(['metadata', 'a.pdf', '--title', '', '-o', 'b.pdf']);
  expect([empty.code, empty.err]).toEqual([0, '']);
});

it('страница сайта становится PDF', async ({ box }) => {
  const site = createServer((q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8');
    r.end(`<title>Прайс</title><h1>Price list</h1><p>${q.url}</p>`);
  });
  await new Promise<void>((ok) => { site.listen(0, '127.0.0.1', ok); });
  const r = await box.listo(['url-to-pdf', `http://127.0.0.1:${(site.address() as AddressInfo).port}/prices?a=1&b=2`, '-o', 'цены.pdf']);
  site.close();
  expect([r.code, r.err]).toEqual([0, '']);
  const { out } = await box.listo(['to-text', 'цены.pdf', '-o', '-']);
  expect(out).toContain('Price list');
  expect(out).toContain('/prices?a=1&b=2');
});

it('работает на сервере, где нет экрана', async ({ box }) => {
  it.skip(process.platform !== 'linux', 'В Windows и macOS экран есть всегда');
  await paper(path.join(box.dir, 'a.pdf'), 'A', 2);
  const env = { DISPLAY: '', WAYLAND_DISPLAY: '', DBUS_SESSION_BUS_ADDRESS: '' };
  const r = await box.listo(['to-images', 'a.pdf', '-o', 'листы'], { env });
  expect([r.code, r.err]).toEqual([0, '']);
  expect(await readdir(path.join(box.dir, 'листы'))).toHaveLength(2);
  // Открывать окно негде, поэтому listo без слов рассказывает, что умеет
  expect((await box.listo([], { env })).out).toContain('listo merge');
});

it('папка с командой встаёт в PATH и уходит оттуда, а чужие остаются как были', async ({ command }) => {
  it.skip(!windows || !process.env.CI, 'Проверка пишет в реестр, поэтому работает только на серверах GitHub');
  const key = `Software\\ListoTest${process.pid}`, reg = (...args: string[]) => execFileSync('reg.exe', args, { encoding: 'utf8' });
  const listo = (...args: string[]) => {
    try { execFileSync(path.join(command, 'listo.exe'), ['--path', ...args], { env: { ...process.env, LISTO_KEY: key } }); return 0; } catch (e) { return (e as { status: number }).status; }
  };
  const value = () => /Path\s+(REG_\w+)\s+(.*?)\r?$/m.exec(reg('query', `HKCU\\${key}`, '/v', 'Path'))?.slice(1);
  const others = '%USERPROFILE%\\bin;;C:\\Старая папка\\bin;D:\\Tools;';
  // Временная папка может прийти с коротким именем: RUNNER~1
  const own = realpathSync.native(command);
  reg('add', `HKCU\\${key}`, '/v', 'Path', '/t', 'REG_EXPAND_SZ', '/d', others, '/f');
  try {
    expect([listo('state'), listo('add'), listo('add'), listo('state')]).toEqual([1, 0, 0, 0]);
    expect(value()).toEqual(['REG_EXPAND_SZ', `${others}${own}`]);
    // Программа переехала: прежняя папка уходит
    expect(listo('add', 'c:\\старая папка\\BIN\\')).toBe(0);
    expect(value()).toEqual(['REG_EXPAND_SZ', `%USERPROFILE%\\bin;;D:\\Tools;${own}`]);
    expect([listo('remove'), listo('state'), listo('remove')]).toEqual([0, 1, 0]);
    expect(value()).toEqual(['REG_EXPAND_SZ', '%USERPROFILE%\\bin;;D:\\Tools']);
  } finally { reg('delete', `HKCU\\${key}`, '/f'); }
});

const GERMAN = 'npm/@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz';

it('сценарии, настройки и словари у окна и терминала общие', async ({ box }) => {
  const flow = path.join(box.dir, 'поток.json');
  await writeFile(flow, JSON.stringify({ listo: 'scenario', name: 'Папка в архив', steps: [{ tool: 'merge', opts: {} }, { tool: 'protect', opts: {}, asks: ['openPassword'] }] }));
  const { page } = await box.open();
  await page.getByRole('link', { name: 'Сценарии' }).first().click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Взять из файла' }).click()]);
  await chooser.setFiles(flow);
  await expect(page.getByLabel('Название сценария')).toHaveValue('Папка в архив');
  const flows = path.join(box.env.LISTO_DATA, 'workflows.json');
  await expect.poll(() => readFile(flows, 'utf8').catch(() => '')).toContain('Папка в архив');
  // Словарь прежней версии лежит в хранилище окна. Вместо немецкого здесь английский: читать им можно, а качать его нечего
  await page.evaluate(async (name) => {
    const words = await (await fetch('./vendor/tesseract/lang/eng.traineddata.gz')).arrayBuffer();
    await (await caches.open('listo-ocr')).put(`https://cdn.jsdelivr.net/${name}`, new Response(words));
  }, GERMAN);
  await page.goto('app://ottisk/app.html#/settings');
  await page.reload();
  await expect(page.getByText('Скачаны: Немецкий')).toBeVisible();
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
  await page.getByRole('slider', { name: 'Сколько файлов обрабатывать сразу' }).fill('1');
  const kept = path.join(box.env.LISTO_DATA, 'window.json');
  await expect.poll(async () => JSON.parse(await readFile(kept, 'utf8')).workers).toBe(1);

  const list = await box.listo(['workflows']);
  expect(list.out).toContain('Папка в архив');
  await paper(path.join(box.dir, 'a.pdf'), 'A');
  await paper(path.join(box.dir, 'b.pdf'), 'B', 2);
  // Пароль в файл со сценариями не попадает, его спрашивают у человека
  const shy = await box.listo(['run', 'папка в архив', '*.pdf', '-o', 'архив.pdf']);
  expect(shy.code).toBe(2);
  expect(shy.err).toContain('--open-password');
  const done = await box.listo(['run', 'папка в архив', '*.pdf', '-o', 'архив.pdf'], { env: { LISTO_OPEN_PASSWORD: 'тайна' } });
  expect([done.code, done.err]).toEqual([0, '']);
  const open = await box.listo(['unlock', 'архив.pdf', '-o', '-'], { env: { LISTO_PASSWORD: 'тайна' } });
  expect((await PDFDocument.load(open.bytes)).getPageCount()).toBe(3);

  // Словарь окна читает и команда. Скачать его она не могла: в папке тот же файл
  const words = path.join(box.env.LISTO_DATA, 'dictionaries', 'ocr');
  const before = (await stat(path.join(words, GERMAN.replaceAll('/', '+')))).mtimeMs;
  await paper(path.join(box.dir, 'c.pdf'), 'Invoice number');
  await box.listo(['to-images', 'c.pdf', '-o', 'c.png']);
  const read = await box.listo(['ocr', 'c.png', '--langs', 'deu', '--output', 'txt', '-o', '-']);
  expect([read.code, read.out.trim()]).toEqual([0, 'Invoice number 1']);
  expect(await readdir(words)).toHaveLength(1);
  expect((await stat(path.join(words, GERMAN.replaceAll('/', '+')))).mtimeMs).toBe(before);
});

it('без слов или с именем файла открывает окно', async ({ box }) => {
  const { app, page } = await box.open();
  const file = await paper(path.join(box.dir, 'Счёт № 5.pdf'), 'Invoice');
  const r = await box.listo(['Счёт № 5.pdf']);
  expect([r.code, r.out, r.err]).toEqual([0, '', '']);
  expect(r.ms).toBeLessThan(4000);
  await expect(page.locator('.ed-tab')).toContainText(path.basename(file));
  expect((await box.listo([])).code).toBe(0);
  expect(app.windows()).toHaveLength(1);
  // Язык в окне никто не выбирал, и после него команда говорит на языке системы
  const none = await box.listo(['Счёт № 6.pdf'], { env: { LISTO_LANG: 'ru' } });
  expect([none.code, none.err]).toEqual([2, 'Счёт № 6.pdf: такого файла нет\n']);
});

it('окно живёт дольше команды, которая его открыла', async ({ box }) => {
  const file = await paper(path.join(box.dir, 'a.pdf'), 'A');
  const r = await box.listo([file]);
  expect([r.code, r.out, r.err]).toEqual([0, '', '']);
  // Программа записывает, какие файлы ей доверили: видно, что окно открылось и взяло документ
  await expect.poll(() => readFile(path.join(box.env.LISTO_DATA, 'access.json'), 'utf8').catch(() => ''), { timeout: 20_000 }).toContain('a.pdf');
  await new Promise((ok) => setTimeout(ok, 1000));
  const seen = opened(box.dir);
  expect(seen).toHaveLength(1);
  // Команде в Linux экран не нужен, а окну нужен
  expect(seen[0]).not.toContain('headless');
});
