import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { _electron, chromium, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, open, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import jsQR from 'jsqr';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import forge from 'node-forge';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {} from '../../src/app/desktop';
import { makeClock } from '../clock';
import { packs } from '../e2e/packs';
import { makeCrowd, makeScanner } from '../scanner';
// @ts-expect-error сборка помощника без типов
import { canCompile, compile } from '../../desktop/win/build.mjs';

const ROOT = process.cwd();
const electronPath = createRequire(import.meta.url)('electron') as unknown as string;
/** Песочнице Chromium в Linux нужны права, которые даёт установка из пакета. Первый экземпляр без неё запускает Playwright, второй мы сами */
const argv = (files: string[]) => [...(process.platform === 'linux' ? ['--no-sandbox'] : []), ROOT, ...files];
const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';

/** Язык задаём сами: система там, где идут проверки, может быть на любом */
async function speak(data: string, lang: string) {
  const file = path.join(data, 'window.json');
  const old = JSON.parse(await readFile(file, 'utf8').catch(() => '{}'));
  await mkdir(data, { recursive: true });
  await writeFile(file, JSON.stringify({ ...old, lang: old.lang ?? lang }));
}

/** Каждой проверке своя папка с данными программы и свои файлы */
const it = test.extend<{ box: { dir: string; env: Record<string, string>; lang: string; start(...files: string[]): Promise<{ app: ElectronApplication; page: Page; errors: string[] }> } }>({
  box: async ({}, use) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'оттиск проверка '));
    const env = { ...(process.env as Record<string, string>), LISTO_DATA: path.join(dir, 'данные'), LISTO_HIDDEN: '1', LISTO_TEST: '1' };
    const apps: ElectronApplication[] = [];
    await use({
      dir, env, lang: 'ru',
      async start(...files) {
        await speak(env.LISTO_DATA, this.lang);
        const app = await _electron.launch({ args: argv(files), env });
        apps.push(app);
        const page = await app.firstWindow();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        // LibreOffice на медленном компьютере собирается дольше десяти секунд и сама об этом пишет: это не ошибка
        page.on('console', (m) => { if (m.type() === 'error' && !/warn:|LOK|run dependencies|^dependency: |end of list/.test(m.text())) errors.push(`${m.text()} ${m.location().url}`); });
        await page.waitForSelector('main');
        return { app, page, errors };
      },
    });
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

/** Системные окна выбора отвечают сами */
const answer = (app: ElectronApplication, o: { save?: string; open?: string[][] }) =>
  app.evaluate(({ dialog }, o) => {
    const queue = [...(o.open ?? [])];
    dialog.showSaveDialog = (async () => ({ canceled: !o.save, filePath: o.save ?? '' })) as never;
    dialog.showOpenDialog = (async () => ({ canceled: !queue.length, filePaths: queue.shift() ?? [] })) as never;
  }, o);

it('файл из Проводника сразу открыт для чтения, правка сохраняется поверх него и читается снова', async ({ box }) => {
  const file = await paper(path.join(box.dir, 'Счёт № 5.pdf'), 'Invoice');
  const before = await readFile(file);
  const { app, page, errors } = await box.start(file);
  await page.waitForSelector('.rd .page canvas[data-ready]');
  await expect(page.locator('.ed-tab')).toContainText('Счёт № 5.pdf');
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.getByRole('button', { name: 'Редактировать' }).click();
  await page.waitForSelector('.ed:not(.rd) .page canvas[data-ready]');
  await page.locator('.ed-tools').getByRole('button', { name: 'Текст', exact: true }).click();
  const sheet = (await page.locator('.page-slot').first().boundingBox())!;
  await page.mouse.click(sheet.x + sheet.width / 2, sheet.y + sheet.height / 3);
  await page.waitForSelector('.txt textarea');
  await page.keyboard.insertText('Оплачено полностью');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.locator('.toast').filter({ hasText: 'Сохранено' })).toContainText(file);
  const after = await readFile(file);
  expect(after.equals(before)).toBe(false);
  expect((await PDFDocument.load(after)).getPageCount()).toBe(1);
  expect((await readdir(box.dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  expect(errors).toEqual([]);
  await app.close();

  // Новый запуск: записанное на диск находится поиском, а вчерашний файл лежит на столе
  const copy = path.join(box.dir, 'Проверка.pdf');
  await writeFile(copy, after);
  const next = await box.start(copy);
  await next.page.waitForSelector('.rd .page canvas[data-ready]');
  await next.page.keyboard.press('ControlOrMeta+f');
  await next.page.keyboard.insertText('Оплачено');
  await expect(next.page.locator('.findbar')).toContainText('1 из 1');
  await next.page.getByRole('link', { name: 'Инструменты' }).first().click();
  await expect(next.page.locator('.fsheet')).toHaveCount(2);
  await next.page.locator('.fsheet').filter({ hasText: 'Счёт № 5.pdf' }).dblclick();
  await expect(next.page.locator('.ed-tab')).toHaveCount(2);
});

it('второй запуск не плодит окна, а отдаёт файл первому', async ({ box }) => {
  const { app, page } = await box.start();
  await expect(page.locator('.fsheet')).toHaveCount(0);
  const send = (...files: string[]) => new Promise((ok) => spawn(electronPath, argv(files), { env: box.env, stdio: 'ignore' }).on('exit', (code, signal) => ok({ code, signal })));
  expect(await send(await paper(path.join(box.dir, 'Второй файл.pdf'), 'Second'))).toEqual({ code: 0, signal: null });
  await page.waitForSelector('.rd .page canvas[data-ready]');
  await expect(page.locator('.ed-tab')).toContainText('Второй файл.pdf');
  // Проводник запускает программу отдельно на каждый выбранный файл: у каждого своя вкладка
  const files = await Promise.all(['Глава 1.pdf', 'Глава 2.pdf', 'Глава 3.pdf'].map((n) => paper(path.join(box.dir, n), n.replace(/\D/g, ''))));
  await Promise.all(files.map((f) => send(f)));
  await expect(page.locator('.ed-tab')).toHaveCount(4);
  expect(app.windows()).toHaveLength(1);
});

it('повторно открытый файл остаётся одной вкладкой, чужие правки не затираются, а «Сохранить как» переносит документ', async ({ box }) => {
  const file = await paper(path.join(box.dir, 'Договор.pdf'), 'Contract');
  const { app, page, errors } = await box.start(file);
  const ready = () => page.waitForSelector('.rd .page canvas[data-ready]');
  const send = () => new Promise((ok) => spawn(electronPath, argv([file]), { env: box.env, stdio: 'ignore' }).on('exit', ok));
  const mark = async () => {
    await ready();
    await page.keyboard.press('h');
    const sheet = (await page.locator('.page-slot').first().boundingBox())!;
    const z = sheet.width / 595;
    await page.mouse.dblclick(sheet.x + 90 * z, sheet.y + (842 - 766) * z);
    await expect(page.locator('.ed-tab i').first()).toBeVisible();
  };
  await mark();
  await send();
  await page.waitForTimeout(700);
  await expect(page.locator('.ed-tab')).toHaveCount(1);
  await expect(page.locator('.ed-tab i')).toBeVisible();

  // Пока документ открыт, файл переписала другая программа
  const other = await readFile(await paper(path.join(box.dir, 'Другой.pdf'), 'Changed', 2));
  await writeFile(file, other);
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.locator('.toast').filter({ hasText: 'изменила другая программа' })).toBeVisible();
  expect((await readFile(file)).equals(other)).toBe(true);

  const next = path.join(box.dir, 'Договор с пометкой.pdf');
  await answer(app, { save: next });
  await page.keyboard.press('ControlOrMeta+Shift+s');
  await expect(page.locator('.toast').filter({ hasText: 'Сохранено' })).toContainText(next);
  await expect(page.locator('.ed-tab')).toHaveText('Договор с пометкой.pdf');
  await expect(page.locator('.ed-tab i')).toHaveCount(0);
  const first = await readFile(next);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.ed-tab i')).toBeVisible();
  // Свежий файл в этот миг читает антивирус или OneDrive
  const reader = await open(next);
  await page.keyboard.press('ControlOrMeta+s');
  await page.waitForTimeout(400);
  await reader.close();
  await expect(page.locator('.ed-tab i')).toHaveCount(0);
  expect((await readFile(next)).equals(first)).toBe(false);
  expect((await readFile(file)).equals(other)).toBe(true);
  expect(errors).toEqual([]);
});

it('кнопка в настройках делает Listo программой для PDF', async ({ box }) => {
  const { page, errors } = await box.start();
  await page.evaluate(() => { location.hash = '#/settings'; });
  const part = page.locator('.settings section').filter({ has: page.getByRole('heading', { name: 'Файлы PDF' }) });
  await part.getByRole('button', { name: 'Открывать PDF в Listo' }).click();
  await expect(part).toContainText('Двойной щелчок по PDF открывает Listo');
  await expect(part.getByRole('button')).toHaveCount(0);
  expect(errors).toEqual([]);
});

it('команда listo для терминала включается в настройках', async ({ box }) => {
  const { app, page, errors } = await box.start();
  const show = (hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
  const part = page.locator('.settings section').filter({ has: page.getByRole('heading', { name: 'Терминал' }) });
  const on = part.getByRole('checkbox', { name: /^Команда listo/ });
  await show('#/settings');
  await on.check({ force: true });
  await show('#/');
  await expect(part).toHaveCount(0);
  await show('#/settings');
  await expect(on).toBeChecked();
  // Описание команд открывается в браузере
  await app.evaluate(({ shell }) => { shell.openExternal = async (url) => { (globalThis as { opened?: string }).opened = url; }; });
  await part.getByRole('button', { name: 'Все команды и примеры' }).click();
  await expect.poll(() => app.evaluate(() => (globalThis as { opened?: string }).opened)).toBe('https://github.com/DoniKhodjaev/listo/blob/main/docs/COMMAND-LINE.ru.md');
  expect(errors).toEqual([]);
});

it('программа читает и пишет только то, что выбрал человек', async ({ box }) => {
  const secret = path.join(box.dir, 'Чужое.txt');
  await writeFile(secret, 'секрет');
  const { app, page } = await box.start();
  const tries = await page.evaluate(async ([secret, dir]) => {
    const fail = (p: Promise<unknown>) => p.then(() => 'получилось', (e: Error) => e.message);
    return [
      await fail(window.listo!.readFile(secret)),
      await fail(window.listo!.writeFile(secret, new Uint8Array([1]))),
      await fail(window.listo!.listFolder(dir)),
      await fail(window.listo!.saveMany(dir, [{ name: 'x.txt', bytes: new Uint8Array([1]) }])),
      await fail(fetch('https://example.com')),
      await fetch('app://ottisk/../package.json').then((r) => String(r.status)),
      await fetch('app://ottisk/%2e%2e%5cpackage.json').then((r) => String(r.status)),
    ];
  }, [secret, box.dir]);
  expect(tries.slice(0, 4).every((t) => t.includes('нет доступа')), tries.join('\n')).toBe(true);
  expect(tries.slice(4)).toEqual(['Failed to fetch', '404', '404']);
  expect(await readFile(secret, 'utf8')).toBe('секрет');

  // Имя с путём внутри не выводит за пределы выбранной папки, одноимённый файл остаётся
  const to = path.join(box.dir, 'Готовое');
  await mkdir(to);
  await writeFile(path.join(to, 'акт.pdf'), 'старый');
  await answer(app, { open: [[to]] });
  const paths = await page.evaluate(async () => {
    const dir = (await window.listo!.chooseFolder())!;
    return window.listo!.saveMany(dir, [{ name: '../../акт.pdf', bytes: new Uint8Array([1]) }, { name: 'a:b?.pdf', bytes: new Uint8Array([2]) }]);
  });
  expect(paths.map((p) => path.relative(to, p))).toEqual(['акт (2).pdf', 'a_b_.pdf']);
  expect(await readFile(path.join(to, 'акт.pdf'), 'utf8')).toBe('старый');
});

it('сайт сохраняется в PDF по адресу', async ({ box }) => {
  const site = createServer((q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8');
    if (q.url === '/old') return void r.writeHead(302, { location: '/page' }).end();
    r.end('<!doctype html><title>Прейскурант</title><h1>Прейскурант</h1><div style="height:3000px">Доски</div><a href="https://example.com/">Ссылка</a>');
  }).listen(0, '127.0.0.1');
  await new Promise((ok) => site.once('listening', ok));
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  const { app, page, errors } = await box.start();
  await page.evaluate(() => { location.hash = '#/t/url-to-pdf'; });
  await page.getByLabel('Адреса').fill(`${url}/old`);
  await page.locator('.btn.main').last().click();
  await expect(page.locator('.results h2')).toBeVisible({ timeout: 30_000 });
  const target = path.join(box.dir, 'Сайт.pdf');
  await answer(app, { save: target });
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Сохранено' })).toBeVisible();
  const doc = await PDFDocument.load(await readFile(target), { updateMetadata: false });
  expect(doc.getTitle()).toBe('Прейскурант');
  expect(doc.getPageCount()).toBeGreaterThan(2);
  expect(Math.abs(doc.getPage(0).getWidth() - 595)).toBeLessThan(1.5);
  site.close();
  expect(errors).toEqual([]);
  // Сайта нет: человек видит, что случилось
  await page.getByRole('button', { name: /Изменить|Назад|Ещё раз/ }).first().click();
  await page.getByLabel('Адреса').fill('http://takogo-sayta.invalid/');
  await page.locator('.btn.main').last().click();
  await expect(page.getByText('сайта takogo-sayta.invalid нет или пропал интернет')).toBeVisible({ timeout: 30_000 });
});

it('LibreOffice, распознавание и шрифты работают внутри программы', async ({ box }) => {
  const letter = path.join(box.dir, 'Письмо.rtf');
  await writeFile(letter, '{\\rtf1\\ansi Hello from the office}');
  const { page, errors } = await box.start(letter);
  await expect(page.locator('.fsheet')).toContainText('Письмо.rtf');
  await page.evaluate(() => { location.hash = '#/t/office-to-pdf'; });
  await page.locator('.btn.main').last().click();
  // На медленном Mac одна только подготовка LibreOffice занимает десятки секунд
  await expect(page.locator('.results')).toContainText('Письмо.pdf', { timeout: 90_000 });
  await page.evaluate(() => { location.hash = '#/sample'; });
  await expect(page.locator('.fsheet').filter({ hasText: 'Договор поставки' })).toBeVisible();
  await page.getByRole('button', { name: 'Действия с файлом Письмо.rtf' }).click();
  await page.getByRole('menuitem', { name: 'Убрать со стола' }).click();
  await expect(page.locator('.fsheet')).toHaveCount(1);
  await page.evaluate(() => { location.hash = '#/t/scan-effect'; });
  await page.locator('.btn.main').last().click();
  await expect(page.locator('.results h2')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'На стол' }).click();
  await page.evaluate(() => { location.hash = '#/t/ocr'; });
  await page.locator('.btn.main').last().click();
  await expect(page.locator('.results')).toContainText('Распознано: 2 страницы', { timeout: 120_000 });
  const fonts = await page.evaluate(() => window.listo!.fonts());
  // В Linux шрифтов бывает и совсем немного
  expect(fonts.length).toBeGreaterThan(windows || mac ? 20 : 0);
  const known = fonts.find((f) => f.family === (windows || mac ? 'Arial' : fonts[0].family))!;
  expect(await page.evaluate((p) => window.listo!.readFile(p).then((b) => b.length), known.file)).toBeGreaterThan(windows || mac ? 100_000 : 1000);
  expect(errors).toEqual([]);
});

it('слежение за папкой работает и само продолжается после перезапуска', async ({ box }) => {
  const [from, to] = ['Входящие', 'Готовое'].map((n) => path.join(box.dir, n));
  await Promise.all([mkdir(from), mkdir(to)]);
  const { app, page } = await box.start();
  await answer(app, { open: [[from], [to]] });
  await page.evaluate(() => { location.hash = '#/scenarios/ready-draft'; });
  await page.getByRole('button', { name: 'Следить за папкой' }).click();
  await page.getByLabel('Папка с новыми файлами').click();
  await page.getByLabel('Папка для готовых файлов').click();
  await page.getByRole('button', { name: 'Начать следить' }).click();
  await expect(page.locator('.watching')).toContainText('Жду новые файлы');
  await paper(path.join(from, 'Первый.pdf'), 'One');
  await expect(page.locator('.watching')).toContainText('Готово: 1, последний файл «Первый.pdf»', { timeout: 20_000 });
  await app.close();
  const next = await box.start();
  await next.page.getByRole('link', { name: 'Сценарии' }).first().click();
  await expect(next.page.getByText('Следит за папкой «Входящие»')).toBeVisible();
  await paper(path.join(from, 'Второй.pdf'), 'Two');
  await expect.poll(() => readdir(to), { timeout: 20_000 }).toEqual(expect.arrayContaining(['Первый.pdf', 'Второй.pdf']));
});

it('на печать уходит сам документ, а не его снимок', async ({ box }) => {
  const { app, page } = await box.start();
  const bytes = [...(await readFile(await paper(path.join(box.dir, 'a.pdf'), 'Print me', 2)))];
  const opened = app.waitForEvent('window');
  await page.evaluate((b) => window.listo!.print('Акт: март.pdf', new Uint8Array(b)), bytes);
  const view = await opened;
  expect(decodeURIComponent(view.url())).toContain('listo-print/Акт_ март');
  expect(await view.evaluate(() => document.contentType)).toBe('application/pdf');
});

it('на английском говорит и окно, и сама программа; тема и язык переживают перезапуск', async ({ box }) => {
  box.lang = 'en';
  const { app, page, errors } = await box.start();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Everything for PDF');
  const denied = () => page.evaluate((p) => window.listo!.readFile(p).catch((e: Error) => e.message), path.join(box.dir, 'report.pdf'));
  expect(await denied()).toBe('no access to report.pdf. Open it again.');

  const frame = (a: ElectronApplication) => a.evaluate(({ BrowserWindow, nativeTheme }) => ({ theme: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors, back: BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase() }));
  await page.getByRole('button', { name: 'Appearance and language' }).click();
  await page.getByRole('menuitemradio', { name: 'Dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(() => frame(app)).toEqual({ theme: 'dark', dark: true, back: '#000000' });
  await page.getByRole('button', { name: 'Appearance and language' }).click();
  await page.getByRole('menuitemradio', { name: 'Русский' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Всё для PDF');
  expect(await denied()).toBe('нет доступа к файлу report.pdf. Откройте его ещё раз.');

  // Шапка служит заголовком окна и оставляет место его кнопкам: справа, а в macOS слева. Полоса прокрутки уходит под неё.
  const room = () => page.evaluate(() => {
    const free = (navigator as unknown as { windowControlsOverlay: { getTitlebarAreaRect(): DOMRect } }).windowControlsOverlay.getTitlebarAreaRect();
    const [logo, side] = ['.logo', '.top-side'].map((s) => document.querySelector(s)!.getBoundingClientRect());
    return { buttons: Math.round(innerWidth - free.width), left: logo.left - free.left, right: free.right - side.right, wide: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) <= innerWidth, edge: !!document.elementFromPoint(innerWidth - 2, 26)?.closest('.top') };
  });
  for (const width of [1200, 380]) {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 700), width);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
    // О новом месте для кнопок страница узнаёт чуть позже, чем о новой ширине
    await expect(async () => {
      const r = await room();
      // В Linux число кнопок выбирает оболочка, а там, где её нет, остаётся одна
      expect(r.buttons, JSON.stringify(r)).toBeGreaterThan(process.platform === 'linux' ? 30 : 50);
      expect(r.left, JSON.stringify(r)).toBeGreaterThanOrEqual(0);
      expect(r.right, JSON.stringify(r)).toBeGreaterThanOrEqual(0);
      expect(r.wide).toBe(true);
      expect(r.edge, 'шапка доходит до края окна').toBe(true);
    }).toPass({ timeout: 5000 });
  }
  expect(errors).toEqual([]);
  await app.close();

  const next = await box.start();
  await expect(next.page.getByRole('heading', { level: 1 })).toHaveText('Всё для PDF');
  expect(await frame(next.app)).toEqual({ theme: 'dark', dark: true, back: '#000000' });
});

it('телефон присылает снимок в сканер и забирает файл с компьютера', async ({ box }) => {
  const file = await paper(path.join(box.dir, 'Акт.pdf'), 'Act');
  const { page, errors } = await box.start(file);
  const chrome = await chromium.launch({ channel: 'chrome' });
  try {
    const phone = await (await chrome.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true })).newPage();
    const wrong: string[] = [];
    phone.on('pageerror', (e) => wrong.push(e.message));
    phone.on('console', (m) => { if (m.type() === 'error') wrong.push(m.text()); });

    // С телефона в сканер
    await page.evaluate(() => { location.hash = '#/t/scan'; });
    await page.getByRole('button', { name: 'Снять телефоном' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('status')).toHaveText('Жду телефон');
    const first = (await dialog.locator('.qr[data-url]').getAttribute('data-url'))!;
    expect(first).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[\w-]{22}\/#[\w-]{43}\.ru$/);
    // Пока код рисуется, на его месте крутится индикатор: на занятом компьютере это несколько секунд
    await expect(dialog.locator('.qr .spin')).toHaveCount(0, { timeout: 30_000 });
    // Код на экране читается камерой и ведёт на этот же адрес
    await expect(dialog).toHaveCSS('opacity', '1');
    await expect(async () => {
      const seen = await phone.evaluate(async (png) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!;
        c.drawImage(bmp, 0, 0);
        return { data: [...c.getImageData(0, 0, bmp.width, bmp.height).data], width: bmp.width, height: bmp.height };
      }, (await dialog.locator('.qr').screenshot()).toString('base64'));
      expect(jsQR(new Uint8ClampedArray(seen.data), seen.width, seen.height)?.data).toBe(first);
    }).toPass({ timeout: 10_000 });
    await phone.goto(first);
    await expect(phone.getByRole('heading', { level: 1 })).toHaveText('Отправить на компьютер');
    await expect(dialog.getByRole('status')).toContainText('Телефон на связи');
    const shot = await phone.screenshot({ type: 'jpeg' });
    await phone.getByLabel('Снять документ').setInputFiles({ name: 'image.jpg', mimeType: 'image/jpeg', buffer: shot });
    await expect(phone.getByText('На компьютере', { exact: true })).toBeVisible();
    await phone.getByLabel('Снять документ').setInputFiles({ name: 'image.jpg', mimeType: 'image/jpeg', buffer: shot });
    await expect(phone.locator('#put li')).toHaveCount(2);
    await expect(dialog.getByRole('status')).toHaveText('Получено файлов: 2');
    await dialog.getByRole('button', { name: 'Готово' }).click();
    await expect(page.locator('.shot')).toHaveCount(2);

    // Окно закрыли: телефон говорит об этом и предлагает повторить
    await phone.getByLabel('Выбрать файлы').setInputFiles({ name: 'после.txt', mimeType: 'text/plain', buffer: Buffer.from('поздно') });
    await expect(phone.getByRole('alert')).toContainText('Компьютер не отвечает');
    await expect(phone.getByRole('button', { name: 'Повторить' })).toBeVisible();
    wrong.length = 0;

    // С компьютера на телефон
    await page.evaluate(() => { location.hash = '#/'; });
    await page.locator('.fsheet').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Отправить на телефон' }).click();
    const second = await page.getByRole('dialog').locator('.qr[data-url]').getAttribute('data-url');
    expect(second).not.toBe(first);
    await phone.goto('about:blank');
    await phone.goto(second!);
    const [got] = await Promise.all([phone.waitForEvent('download'), phone.getByRole('button', { name: 'Скачать' }).click()]);
    expect(got.suggestedFilename()).toBe('Акт.pdf');
    expect((await readFile((await got.path())!)).equals(await readFile(file))).toBe(true);
    await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Забрали файлов: 1 из 1');
    // Файл с телефона на стол, а не в сканер
    await phone.getByLabel('Выбрать файлы').setInputFiles({ name: 'Счёт.pdf', mimeType: 'application/pdf', buffer: await readFile(file) });
    await expect(page.locator('.fsheet')).toHaveCount(2);
    expect(wrong).toEqual([]);
  } finally {
    await chrome.close();
  }
  expect(errors).toEqual([]);
});

/** Лист из сканера: чёрных полос на нём столько, какой он по счёту */
const leaf = async (page: Page, n: number, width = 1654, height = 2339) => Uint8Array.from(await page.evaluate(async ([n, w, h]) => {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#000';
  for (let i = 0; i < n; i++) g.fillRect(w / 10, (i + 1) * h / 20, w / 2, h / 40);
  return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer())];
}, [n, width, height]));

/** Сохранить лист со стола и узнать размеры его страниц */
async function sizes(app: ElectronApplication, page: Page, file: string, click: () => Promise<void>) {
  await answer(app, { save: file });
  await click();
  await expect.poll(() => readFile(file).then((b) => b.length, () => 0)).toBeGreaterThan(1000);
  return (await PDFDocument.load(await readFile(file))).getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
}

it('файлы с диска программа сохраняет, а не скачивает: на столе, в страницах, в библиотеке и в меню', async ({ box }) => {
  const { app, page, errors } = await box.start(await paper(path.join(box.dir, 'Первый.pdf'), 'One', 2), await paper(path.join(box.dir, 'Второй.pdf'), 'Two'));
  const show = (hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  /** Меню открылось, в нём есть это действие и нет слова «Скачать» */
  const menu = async (open: () => Promise<void>, item: string) => {
    await open();
    await expect(page.getByRole('menuitem', { name: item, exact: true })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /скачать/i })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitem')).toHaveCount(0);
  };
  const clean = () => expect(page.getByRole('button', { name: /скачать/i })).toHaveCount(0);

  // Файлы из командной строки открываются в просмотре, и только потом можно уйти на стол
  await expect(page.getByRole('tab', { name: '.pdf' })).toHaveCount(2);
  await show('#/');
  await expect(page.getByRole('heading', { name: 'На столе 2 файла' })).toBeVisible();
  await clean();
  const out = path.join(box.dir, 'Со стола');
  await mkdir(out);
  await answer(app, { open: [[out]] });
  await button('Сохранить').click();
  await expect.poll(async () => (await readdir(out)).sort()).toEqual(['Второй.pdf', 'Первый.pdf']);
  await menu(() => page.locator('.fsheet').first().click({ button: 'right' }), 'Сохранить как');

  await show('#/pages');
  await expect(page.locator('.stackrow')).toHaveCount(2);
  await expect(button('Сохранить')).toBeVisible();
  await clean();
  await page.locator('.leaf').first().click();
  await page.keyboard.press(']');
  await expect(button('Сохранить изменённые: 1')).toBeVisible();
  await clean();
  await menu(() => button('Действия с документом Первый.pdf').click(), 'Сохранить как');

  await show('#/t/stats');
  await expect(button('Все файлы таблицей')).toBeVisible();
  await clean();

  await show('#/editor');
  await menu(() => button('Другие способы сохранить').click(), 'Сохранить, впечатав пометки и поля');
  await clean();

  await show('#/library');
  await button('Создать печать').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Сохранить печать' }).click();
  await menu(() => page.locator('.lib-card').getByRole('button', { name: /^Действия/ }).click(), 'Сохранить как');
  expect(errors).toEqual([]);
});

it('листы приходят прямо со сканера: из лотка на стол, а со стекла туда, где их собирают', async ({ box }) => {
  const scanner = await makeScanner({ name: 'Проба МФУ 7', tray: [], duplex: true });
  const crowd = await makeCrowd([{ label: 'Проба', port: scanner.port, txt: { ty: 'Проба МФУ 7', uuid: 'u1', note: 'Бухгалтерия' } }]);
  box.env.LISTO_SCAN = String(crowd.port);
  try {
    const { app, page, errors } = await box.start();
    scanner.habits.tray!.push(await leaf(page, 1), await leaf(page, 2), await leaf(page, 3));
    const open = page.getByRole('button', { name: 'Со сканера' });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Со сканера' });
    const field = (name: string) => dialog.getByRole('combobox', { name });
    await expect(field('Сканер').locator('option:checked')).toHaveText('Проба МФУ 7, Бухгалтерия');
    await field('Откуда брать листы').selectOption({ label: 'Из лотка' });
    await field('Качество').selectOption('200');
    await dialog.getByRole('button', { name: 'Сканировать', exact: true }).click();
    const sheets = dialog.getByRole('listitem');
    await expect(sheets).toHaveCount(3);
    for (const part of ['>Feeder<', 'Duplex>false<', 'RGB24', 'XResolution>200<', 'Width>2480<', 'Height>3508<']) expect(scanner.asked[0]).toContain(part);

    // Лишний лист убрали, лоток опустел: программа говорит об этом, а снятое остаётся
    await dialog.getByRole('button', { name: 'Убрать лист 2' }).click();
    await expect(sheets).toHaveCount(2);
    await dialog.getByRole('button', { name: 'Сканировать ещё' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('В лотке нет листов. Положите их и попробуйте ещё раз.');
    await dialog.getByRole('button', { name: 'Готово' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.fsheet')).toHaveCount(1);
    await expect(page.locator('.fmeta')).toContainText('2 страницы');
    expect(await sizes(app, page, path.join(box.dir, 'Со сканера.pdf'), async () => {
      await page.locator('.fsheet').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Сохранить как' }).click();
    })).toEqual([[595, 842], [595, 842]]);

    // На экране «Скан с камеры» лист уже ровный, края искать не нужно. Прошлый выбор запомнен
    scanner.habits.glass = await leaf(page, 4, 1240, 1748);
    await page.evaluate(() => { location.hash = '#/t/scan'; });
    await open.click();
    await expect(field('Откуда брать листы')).toHaveValue('tray');
    await expect(field('Качество')).toHaveValue('200');
    await field('Откуда брать листы').selectOption({ label: 'Со стекла' });
    await field('Размер листа').selectOption('A5');
    await dialog.getByRole('button', { name: 'Сканировать', exact: true }).click();
    await expect(sheets).toHaveCount(1);
    // Окно закрыли крестиком: снятый лист не пропал
    await dialog.getByRole('button', { name: 'Закрыть' }).click();
    await expect(page.locator('.shot')).toHaveCount(1);
    await expect(page.locator('.note.warn')).toHaveCount(0);
    // В узком окне кнопкам нужно два ряда. Оба стоят справа, и ни одна кнопка не остаётся в ряду одна.
    for (const width of [900, 720, 400, 1280]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 800), width);
      await expect.poll(() => page.locator('.bench-bar').evaluate((bar) => {
        const rows: Record<number, DOMRect[]> = {};
        for (const b of bar.querySelectorAll('button')) { const r = b.getBoundingClientRect(); (rows[Math.round(r.top)] ??= []).push(r); }
        const right = bar.getBoundingClientRect().right;
        return [innerWidth, ...Object.values(rows).map((row) => (row.length > 1 ? Math.round(right - Math.max(...row.map((r) => r.right))) : 'одна'))];
      }), `${width}`).toEqual(width === 900 || width === 400 ? [width, 0, 0] : [width, 0]);
    }
    await page.getByRole('combobox', { name: 'Размер страницы' }).selectOption('fit');
    await page.getByRole('checkbox', { name: 'Распознать текст' }).uncheck();
    await page.getByRole('button', { name: 'Собрать PDF' }).click();
    expect(await sizes(app, page, path.join(box.dir, 'Лист.pdf'), () => page.getByRole('button', { name: 'Сохранить', exact: true }).click())).toEqual([[446, 629]]);
    expect(errors).toEqual([]);
  } finally {
    await scanner.close();
    crowd.close();
  }
});

it('сканер не нашёлся: его можно назвать по адресу, а долгую работу остановить', async ({ box }) => {
  const scanner = await makeScanner({ name: 'Проба МФУ 7', mute: true });
  try {
    const { page, errors } = await box.start();
    scanner.habits.glass = await leaf(page, 1);
    await page.getByRole('button', { name: 'Со сканера' }).click();
    const dialog = page.getByRole('dialog', { name: 'Со сканера' });
    await expect(dialog.getByRole('status')).toContainText('Сканер не нашёлся');
    await dialog.getByRole('button', { name: 'Ввести адрес' }).click();
    const address = dialog.getByRole('textbox', { name: 'Адрес сканера' });
    await address.fill('127.0.0.1:1');
    await address.press('Enter');
    await expect(dialog).toContainText('Сканер не отвечает');
    await address.fill(scanner.at);
    await address.press('Enter');
    await expect(dialog.getByRole('combobox', { name: 'Сканер' }).locator('option:checked')).toHaveText(`Проба МФУ 7, ${scanner.at}`);
    await dialog.getByRole('button', { name: 'Сканировать', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Сканирую');
    await dialog.getByRole('button', { name: 'Остановить' }).click();
    await expect(dialog.getByRole('button', { name: 'Сканировать', exact: true })).toBeEnabled();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Закрыть' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.fsheet')).toHaveCount(0);
    expect(scanner.log.at(-1)).toBe('DELETE /eSCL/ScanJobs/job');
    expect(errors).toEqual([]);
  } finally {
    await scanner.close();
  }
});

it('сканер с драйвером Windows виден рядом с сетевыми', async ({ box }) => {
  test.skip(!canCompile, 'Только для Windows');
  box.env.LISTO_WIA = path.join(box.dir, 'ListoScan.exe');
  box.env.LISTO_FAKE = 'tray=2 duplex';
  compile(box.env.LISTO_WIA, 'Проверка', ['desktop/win/Scan.cs', 'tests/setup/FakeDevices.cs'], ['Microsoft.CSharp', 'System.Core', 'System.Drawing']);
  const { app, page, errors } = await box.start();
  await page.getByRole('button', { name: 'Со сканера' }).click();
  const dialog = page.getByRole('dialog', { name: 'Со сканера' });
  await expect(dialog.getByRole('combobox', { name: 'Сканер' }).locator('option:checked')).toHaveText('Проба ScanJet 3000 USB');
  await dialog.getByRole('combobox', { name: 'Откуда брать листы' }).selectOption({ label: 'Из лотка, с двух сторон' });
  await dialog.getByRole('radio', { name: 'Ч/б' }).check();
  await dialog.getByRole('button', { name: 'Сканировать', exact: true }).click();
  await expect(dialog.getByRole('listitem')).toHaveCount(4);
  await dialog.getByRole('button', { name: 'Готово' }).click();
  expect(await sizes(app, page, path.join(box.dir, 'С драйвером.pdf'), async () => {
    await page.locator('.fsheet').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Сохранить как' }).click();
  })).toEqual(new Array(4).fill([595, 842]));
  // Чёрно-белые листы записаны одним битом на точку, а не картинкой в миллионы цветов
  expect((await readFile(path.join(box.dir, 'С драйвером.pdf'))).toString('latin1').match(/CCITTFaxDecode/g)).toHaveLength(4);
  expect(errors).toEqual([]);
});

it('файл по ссылке скачивает сама программа, даже если сайт не пускает к себе чужие страницы', async ({ box }) => {
  const pdf = await readFile(await paper(path.join(box.dir, 'a.pdf'), 'Link'));
  const server = createServer((req, res) => {
    if (req.url === '/share/42') return res.writeHead(302, { Location: '/files/42' }).end();
    if (req.url === '/files/42') return res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': pdf.length, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('Договор № 7.pdf')}` }).end(pdf);
    if (req.url === '/page') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><p>Войдите</p>');
    return res.writeHead(404).end();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const { page, errors } = await box.start();
    await page.getByRole('button', { name: 'По ссылке' }).click();
    const dialog = page.getByRole('dialog');
    const open = async (url: string) => {
      await dialog.getByLabel('Адрес файла').fill(url);
      await dialog.getByRole('button', { name: 'Открыть', exact: true }).click();
    };
    await open(`${at}/none`);
    await expect(dialog).toContainText('По этой ссылке файла нет');
    await open(`${at}/page`);
    await expect(dialog).toContainText('открывается страница, а не файл');
    await open(`${at}/share/42`);
    await expect(dialog).toBeHidden();
    await expect(page.locator('.fsheet')).toContainText('Договор № 7.pdf');
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});

/** Сертификат с ключом в файле PFX */
async function pfx(file: string, name: string, password: string): Promise<string> {
  const key = forge.pki.privateKeyFromPem(generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  cert.setSubject([{ name: 'commonName', value: name }]);
  cert.setIssuer([{ name: 'commonName', value: name }]);
  cert.sign(key, forge.md.sha256.create());
  await writeFile(file, Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(key, [cert], password, { algorithm: '3des' })).getBytes(), 'latin1'));
  return file;
}

it('подпись получает метку от сервера времени, а о плохом адресе программа говорит понятно', async ({ box }) => {
  const at = new Date(Date.now() - 3600_000);
  const clock = await makeClock({ at });
  const asked: { type?: string; size: number }[] = [];
  const server = createServer(async (req, res) => {
    const body: Buffer[] = [];
    for await (const part of req) body.push(part as Buffer);
    if (req.url === '/page') return void res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>Это сайт</p>');
    if (req.url === '/busy') return void res.writeHead(503).end();
    asked.push({ type: req.headers['content-type'], size: Buffer.concat(body).length });
    res.writeHead(200, { 'Content-Type': 'application/timestamp-reply' }).end(await clock.answer(Buffer.concat(body)));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { app, page, errors } = await box.start(await paper(path.join(box.dir, 'Договор.pdf'), 'Contract'));
  // На медленном компьютере файл открывается не сразу, и просмотр закрыл бы собой экран подписи
  await page.waitForSelector('.rd .page canvas[data-ready]');
  await page.evaluate(() => { location.hash = '#/t/sign'; });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /Выбрать файл .pfx/ }).click()]);
  await chooser.setFiles(await pfx(path.join(box.dir, 'anna.pfx'), 'Anna Petrova', 'pfx1'));
  await page.getByLabel('Пароль сертификата').fill('pfx1');
  await expect(page.getByLabel('Сервер меток времени')).toBeHidden();
  await page.getByLabel('Метка времени').check();
  // По этому адресу обычный сайт
  await page.getByLabel('Сервер меток времени').fill(`${url}/page`);
  await page.locator('.btn.main').last().click();
  await expect(page.getByText('не сервер меток времени').first()).toBeVisible({ timeout: 20_000 });
  await page.getByLabel('Сервер меток времени').fill(`${url}/busy`);
  await page.locator('.btn.main').last().click();
  await expect(page.getByText('не ответил. Попробуйте ещё раз').first()).toBeVisible({ timeout: 20_000 });
  await page.getByLabel('Сервер меток времени').fill(url);
  await page.locator('.btn.main').last().click();
  await expect(page.locator('.results')).toContainText('метка времени: Проверочный сервер времени', { timeout: 20_000 });
  // На сервер ушёл один короткий запрос, а не документ
  expect(asked).toEqual([{ type: 'application/timestamp-query', size: asked[0].size }]);
  expect(asked[0].size).toBeLessThan(90);
  const target = path.join(box.dir, 'Подписан.pdf');
  await answer(app, { save: target });
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Сохранено' })).toBeVisible();
  await page.getByRole('button', { name: 'На стол' }).click();
  await page.evaluate(() => { location.hash = '#/t/verify'; });
  const card = page.locator('.sign-card');
  await expect(card).toContainText('Anna Petrova', { timeout: 20_000 });
  await expect(card).toContainText('Документ не меняли после подписи');
  await expect(card.locator('dt', { hasText: 'Метка времени' })).toBeVisible();
  await expect(card).toContainText('Проверочный сервер времени');
  server.close();
  expect(errors).toEqual([]);
});

it('ошибку программы человек видит на своём языке, без советов починить файл', async ({ box }) => {
  box.lang = 'de';
  const { page } = await box.start();
  await page.evaluate(() => { location.hash = '#/t/url-to-pdf'; });
  await page.getByLabel('Adressen').fill('http://takogo-sayta.invalid/');
  await page.locator('.btn.main').last().click();
  await expect(page.getByText('takogo-sayta.invalid').last()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('main')).not.toContainText('reparier');
  await expect(page.locator('.toast')).not.toContainText('reparier');
});

it('меню Проводника включается в настройках и открывает выбранные файлы нужным инструментом', async ({ box }) => {
  it.skip(!windows, 'Проводник есть только в Windows');
  const { page, errors } = await box.start();
  await page.evaluate(() => { location.hash = '#/settings'; });
  const turn = page.getByRole('switch', { name: 'Действия в меню файла' }).or(page.getByRole('checkbox', { name: 'Действия в меню файла' }));
  await expect(turn).not.toBeChecked();
  await turn.click();
  const log = path.join(box.env.LISTO_DATA, 'registry.reg');
  const written = () => readFile(log, 'utf16le').catch(() => '');
  await expect.poll(written).toContain('--do=merge');
  expect(await written()).toContain('"MUIVerb"="Объединить"');
  // Сменили язык: пункты меню переписаны
  await page.getByRole('combobox', { name: 'Язык', exact: true }).selectOption('English');
  await expect.poll(written).toContain('"MUIVerb"="Merge"');
  await expect(page.getByRole('heading', { name: 'File Explorer' })).toBeVisible();

  // Проводник запускает программу отдельно на каждый файл
  const files = await Promise.all(['Часть 10.pdf', 'Часть 2.pdf', 'Часть 1.pdf'].map((n) => paper(path.join(box.dir, n), n.replace(/\D/g, ''))));
  await Promise.all(files.map((f) => new Promise((ok) => spawn(electronPath, [ROOT, '--do=merge', f], { env: box.env, stdio: 'ignore' }).on('exit', ok))));
  await expect(page).toHaveURL(/#\/t\/merge$/);
  await expect(page.locator('.strip .fname, .sheets .fname')).toHaveText(['Часть 1.pdf', 'Часть 2.pdf', 'Часть 10.pdf']);
  await expect(page.locator('.bench-bar').first()).toContainText('3 files');

  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.getByRole('switch', { name: 'Actions in the file menu' }).or(page.getByRole('checkbox', { name: 'Actions in the file menu' })).click();
  await expect.poll(written).not.toContain('--do=');
  expect(errors).toEqual([]);
});

it('после обновления меню Проводника возвращается само, а отключённое не появляется', async ({ box }) => {
  it.skip(!windows, 'Проводник есть только в Windows');
  const look = path.join(box.env.LISTO_DATA, 'window.json');
  const log = path.join(box.env.LISTO_DATA, 'registry.reg');
  const written = () => readFile(log, 'utf16le').catch(() => '');
  const kept = () => readFile(look, 'utf8').then((s) => JSON.parse(s).menu.exe, () => '');
  // Так выглядит память версии 1.0. Её меню из реестра убрала программа удаления.
  await mkdir(box.env.LISTO_DATA, { recursive: true });
  await writeFile(look, JSON.stringify({ lang: 'ru', menu: { exe: 'C:\\Programs\\Ottisk\\Ottisk.exe', lang: 'ru' } }));
  const first = await box.start();
  await expect.poll(written).toContain('--do=merge');
  // Где меню, программа запоминает лишь после того, как вписала его в реестр
  await expect.poll(kept).toBe(electronPath);
  await first.app.close();
  // То же самое место и язык: переписывать нечего
  await rm(log);
  const second = await box.start();
  await second.page.evaluate(() => { location.hash = '#/settings'; });
  await expect(second.page.getByRole('switch', { name: 'Действия в меню файла' }).or(second.page.getByRole('checkbox', { name: 'Действия в меню файла' }))).not.toBeChecked();
  expect(await written()).toBe('');
});

it('перевод и вопросы к модели проходят через правила безопасности программы', async ({ box }) => {
  test.setTimeout(240_000);
  const file = await paper(path.join(box.dir, 'Letter.pdf'), 'The supplier shall deliver the goods', 2);
  const { page, errors } = await box.start(file);
  const asked = await packs(page);
  const said: string[] = [];
  await page.route('http://127.0.0.1:11434/**', async (r) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (r.request().url().endsWith('/api/tags')) return r.fulfill({ headers: cors, json: { models: [{ name: 'tiny:1b', size: 1e9 }] } });
    said.push(r.request().postDataJSON().messages.at(-1).content);
    return r.fulfill({ headers: { ...cors, 'Content-Type': 'application/x-ndjson' }, body: [JSON.stringify({ message: { content: 'Товар поставляет поставщик [p2].' } }), JSON.stringify({ done: true })].join('\n') });
  });
  await expect(page.locator('.ed-tab')).toContainText('Letter.pdf');

  await page.evaluate(() => { location.hash = '/t/translate'; });
  await page.getByLabel('На какой язык').selectOption('ru');
  await page.getByRole('button', { name: 'Перевести', exact: true }).click();
  // Словарь весит 34 МБ и на занятом компьютере идёт через проверку больше минуты
  await expect(page.locator('.results')).toContainText('Letter ru.pdf', { timeout: 150_000 });
  await expect(page.locator('.results')).toContainText('Язык документа: английский');
  expect(new Set(asked.map((x) => x.split('/')[0]))).toEqual(new Set(['mt-en-ru']));

  await page.evaluate(() => { location.hash = '/t/summary'; });
  await page.getByRole('radio', { name: 'Спросить', exact: true }).click();
  await expect(page.getByLabel('Модель').locator('option')).toHaveText(['tiny:1b']);
  await page.getByLabel('Вопрос о документе').fill('Кто поставляет товар?');
  await page.keyboard.press('Enter');
  await expect(page.locator('.talk-a')).toContainText('Товар поставляет поставщик');
  expect(said[0]).toContain('The supplier shall deliver the goods');
  expect(errors).toEqual([]);
});

/** Куда программа отправила человека: вместо настоящего браузера адрес попадает сюда */
const watchBrowser = (app: ElectronApplication) => app.evaluate(({ shell }) => {
  const seen: string[] = [];
  (globalThis as Record<string, unknown>).visited = seen;
  shell.openExternal = async (url) => void seen.push(url);
});
const visited = (app: ElectronApplication) => app.evaluate(() => (globalThis as Record<string, unknown>).visited as string[]);

it('о новой версии программа говорит один раз, а в настройках помнит, пока её не поставят', async ({ box }) => {
  const at = 'https://github.com/DoniKhodjaev/listo/releases';
  const name = windows ? 'Listo-Portable.zip' : mac ? `Listo-Mac-${process.arch}.dmg` : 'Listo-Linux.deb';
  const release = (v: string) => JSON.stringify({ tag_name: `v${v}`, html_url: `${at}/tag/v${v}`, assets: [{ name, browser_download_url: `${at}/download/v${v}/${name}` }] });
  box.env.LISTO_LATEST = release('99.0.0');
  const { app, page, errors } = await box.start();
  await watchBrowser(app);
  const toast = page.locator('.toast').filter({ hasText: 'Вышла новая версия: Listo 99.0.0' });
  await expect(toast).toBeVisible({ timeout: 20_000 });
  await toast.getByRole('button', { name: 'Скачать' }).click();
  await expect.poll(() => visited(app)).toEqual([`${at}/download/v99.0.0/${name}`]);
  await page.getByRole('button', { name: 'Настройки. Вышла версия 99.0.0' }).click();
  const part = page.locator('.settings section').filter({ has: page.getByRole('heading', { name: 'Новые версии' }) });
  await expect(part.getByRole('status')).toContainText('Вышла версия 99.0.0');
  await part.getByRole('button', { name: 'Что нового' }).click();
  await expect.poll(() => visited(app)).toHaveLength(2);
  expect((await visited(app))[1]).toBe(`${at}/tag/v99.0.0`);
  await app.close();

  // Спрашивать раз в день: второй запуск помнит ответ и к GitHub не идёт
  box.env.LISTO_LATEST = '';
  const next = await box.start();
  await next.page.getByRole('button', { name: 'Настройки. Вышла версия 99.0.0' }).click();
  await expect(next.page.locator('.toast')).toHaveCount(0);
  await next.app.close();

  // Стоит последняя: кнопка отвечает сразу. Не получилось спросить: сказано почему
  await rm(box.env.LISTO_DATA, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  box.env.LISTO_LATEST = release('1.0.0');
  const last = await box.start();
  await last.page.evaluate(() => { location.hash = '#/settings'; });
  await last.page.getByRole('button', { name: 'Проверить сейчас' }).click();
  await expect(last.page.locator('.settings')).toContainText('У вас последняя версия');
  await expect(last.page.getByRole('button', { name: 'Настройки', exact: true })).toBeVisible();
  await last.app.close();
  box.env.LISTO_LATEST = '';
  const quiet = await box.start();
  await quiet.page.evaluate(() => { location.hash = '#/settings'; });
  await quiet.page.getByRole('button', { name: 'Проверить сейчас' }).click();
  await expect(quiet.page.locator('.toast')).toContainText('GitHub ответил не то, что ожидалось (503)');
  expect(errors).toEqual([]);
});

it('программу из Microsoft Store обновляет магазин: она не ходит на GitHub и не обещает того, что Windows ей не даст', async ({ box }) => {
  it.skip(!windows, 'Microsoft Store есть только в Windows');
  box.env.LISTO_STORE = '1';
  // Ответ наготове: если программа всё-таки спросит, появится сообщение о новой версии
  box.env.LISTO_LATEST = JSON.stringify({ tag_name: 'v99.0.0', html_url: 'https://github.com/DoniKhodjaev/listo/releases/tag/v99.0.0', assets: [] });
  const { app, page, errors } = await box.start();
  await watchBrowser(app);
  await page.evaluate(() => { location.hash = '#/settings'; });
  const part = page.locator('.settings section').filter({ has: page.getByRole('heading', { name: 'Новые версии' }) });
  await expect(part).toContainText('Listo поставлен из Microsoft Store, и новые версии ставит сам магазин');
  await expect(part.getByRole('button')).toHaveText(['Что нового']);
  await expect(part.getByText('GitHub')).toHaveCount(0);
  await expect(page.locator('.settings')).not.toContainText('номером последней версии');
  const { version } = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };
  await part.getByRole('button', { name: 'Что нового' }).click();
  await expect.poll(() => visited(app)).toEqual([`https://github.com/DoniKhodjaev/listo/releases/tag/v${version}`]);
  // В реестр, который видит Проводник, такая программа писать не может
  // Имя «Listo» в магазине занято, поэтому в списках Windows эта программа стоит под другим
  await expect(page.locator('.settings section').filter({ has: page.getByRole('heading', { name: 'Файлы PDF' }) })).toContainText('Нажмите там на «.pdf» и выберите OpenListo.');
  await expect(page.getByRole('heading', { name: 'Проводник' })).toHaveCount(0);
  await page.waitForTimeout(6000);
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** GitHub с новой версией на этом же компьютере. hold: отдать часть файла и ждать, пока не позовут go */
const newVersion = it.extend<{ next: { name: string; hold: number; go(): void; asked: string[]; sum?: string } }>({
  next: async ({ box }, use) => {
    const name = windows ? 'Listo-Portable.zip' : mac ? `Listo-Mac-${process.arch}.dmg` : 'Listo-Linux.deb';
    const bytes = randomBytes(3 * 2 ** 20);
    let go = () => {};
    const next = { name, hold: 0, go: () => go(), asked: [] as string[], sum: createHash('sha256').update(bytes).digest('hex') };
    const server = createServer((q, a) => {
      next.asked.push(q.headers.range ?? '');
      const from = Number(/bytes=(\d+)-/.exec(q.headers.range ?? '')?.[1] ?? 0);
      a.writeHead(from ? 206 : 200, { 'content-length': bytes.length - from });
      if (!next.hold) return void a.end(bytes.subarray(from));
      a.write(bytes.subarray(from, next.hold));
      go = () => a.end(bytes.subarray(next.hold));
    });
    await new Promise<void>((ok) => { server.listen(0, '127.0.0.1', ok); });
    const at = 'https://github.com/DoniKhodjaev/listo/releases';
    box.env.LISTO_UPDATE = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    Object.defineProperty(box.env, 'LISTO_LATEST', {
      enumerable: true,
      get: () => JSON.stringify({ tag_name: 'v99.0.0', html_url: `${at}/tag/v99.0.0`, assets: [{ name, size: bytes.length, digest: `sha256:${next.sum}`, browser_download_url: `${at}/download/v99.0.0/${name}` }] }),
    });
    await use(next);
    server.closeAllConnections();
    server.close();
  },
});
/** Что программа запустила бы, если бы была установлена */
const launched = (box: { env: Record<string, string> }) => readFile(path.join(box.env.LISTO_DATA, 'update.json'), 'utf8').then((s) => JSON.parse(s) as [string, string[]], () => null);

newVersion('обновление одной кнопкой: Listo скачивает его, дописывает черновик, закрывается и отдаёт дело установщику', async ({ box, next }) => {
  const file = await paper(path.join(box.dir, 'Акт.pdf'), 'Act');
  const { app, page, errors } = await box.start(file);
  await page.waitForSelector('.rd .page canvas[data-ready]');
  const toast = page.locator('.toast').filter({ hasText: 'Вышла новая версия: Listo 99.0.0' });
  await expect(toast).toBeVisible({ timeout: 20_000 });
  const over = app.waitForEvent('close');
  await toast.getByRole('button', { name: 'Обновить' }).click();
  await over;
  const [exe, args] = (await launched(box))!;
  expect(path.basename(exe)).toBe(`99.0.0-${next.name}`);
  expect(args).toEqual(['--update']);
  expect(createHash('sha256').update(await readFile(exe)).digest('hex')).toBe(next.sum);
  expect(errors).toEqual([]);
});

newVersion('пока обновление качается, можно работать: Listo не закроется, пока его не попросят', async ({ box, next }) => {
  next.hold = 2 ** 20;
  const { app, page, errors } = await box.start();
  await page.evaluate(() => { location.hash = '#/settings'; });
  const part = page.locator('.settings section').filter({ has: page.getByRole('heading', { name: 'Новые версии' }) });
  await part.getByRole('button', { name: 'Обновить' }).click({ timeout: 20_000 });
  const modal = page.getByRole('dialog', { name: 'Обновление до Listo 99.0.0' });
  await expect(modal).toContainText('Загружено 1,0 МБ из 3,0 МБ');
  await modal.getByRole('button', { name: 'Продолжить работу' }).click();
  await expect(modal).toHaveCount(0);
  await expect(part.getByRole('button', { name: 'Загружаю, 33 %' })).toBeVisible();
  next.go();
  await expect(page.locator('.toast').filter({ hasText: 'Listo 99.0.0 загружен' })).toBeVisible();
  await page.waitForTimeout(500);
  expect(await launched(box)).toBe(null);
  const over = app.waitForEvent('close');
  await part.getByRole('button', { name: 'Обновить и открыть заново' }).click();
  await over;
  expect((await launched(box))![1]).toEqual(['--update']);
  expect(errors).toEqual([]);
});

newVersion('загрузку можно отменить, а потом продолжить с того же места', async ({ box, next }) => {
  next.hold = 2 ** 20;
  const { app, page } = await box.start();
  await page.evaluate(() => { location.hash = '#/settings'; });
  const button = page.locator('.settings').getByRole('button', { name: 'Обновить' });
  await button.click({ timeout: 20_000 });
  const modal = page.getByRole('dialog', { name: 'Обновление до Listo 99.0.0' });
  await expect(modal).toContainText('Загружено 1,0 МБ');
  await modal.getByRole('button', { name: 'Отменить' }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('.toast').filter({ hasText: /Не получилось|stopped/ })).toHaveCount(0);
  next.hold = 0;
  const over = app.waitForEvent('close');
  await button.click();
  await over;
  expect(next.asked).toEqual(['', `bytes=${2 ** 20}-`]);
});

newVersion('программу закрыли посреди загрузки: она закрывается сразу, а в следующий раз продолжает с того же места', async ({ box, next }) => {
  next.hold = 2 ** 20;
  const first = await box.start();
  await first.page.evaluate(() => { location.hash = '#/settings'; });
  await first.page.locator('.settings').getByRole('button', { name: 'Обновить' }).click({ timeout: 20_000 });
  await expect(first.page.getByRole('dialog')).toContainText('Загружено 1,0 МБ');
  const gone = first.app.waitForEvent('close', { timeout: 10_000 });
  await first.page.evaluate(() => window.close()).catch(() => {});
  if (mac) await first.app.evaluate(({ app }) => app.quit()).catch(() => {});
  await gone;
  expect(await launched(box)).toBe(null);
  next.hold = 0;
  const { app, page } = await box.start();
  await page.evaluate(() => { location.hash = '#/settings'; });
  const over = app.waitForEvent('close');
  await page.locator('.settings').getByRole('button', { name: 'Обновить' }).click({ timeout: 20_000 });
  await over;
  expect(next.asked).toEqual(['', `bytes=${2 ** 20}-`]);
  expect((await launched(box))![1]).toEqual(['--update']);
});

it('после обновления Listo один раз говорит, что обновился, и показывает, что нового', async ({ box }) => {
  const { version } = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8')) as { version: string };
  const about = (page: Page) => page.locator('.toast').filter({ hasText: 'Listo обновлён' });
  const first = await box.start();
  // Программу только что поставили: обновления не было
  await expect.poll(() => first.page.evaluate(() => localStorage.getItem('listo.version'))).toBe(version);
  await expect(about(first.page)).toHaveCount(0);
  await first.page.evaluate(() => localStorage.setItem('listo.version', '1.0.0'));
  await first.app.close();
  const second = await box.start();
  await watchBrowser(second.app);
  await expect(about(second.page)).toContainText(`Listo обновлён до версии ${version}`);
  await about(second.page).getByRole('button', { name: 'Что нового' }).click();
  await expect.poll(() => visited(second.app)).toEqual([`https://github.com/DoniKhodjaev/listo/releases/tag/v${version}`]);
  await second.app.close();
  const third = await box.start();
  await third.page.waitForTimeout(1500);
  await expect(about(third.page)).toHaveCount(0);
});

newVersion('испорченное обновление Listo не запускает и предлагает скачать файл браузером', async ({ box, next }) => {
  next.sum = '0'.repeat(64);
  const { app, page } = await box.start();
  await watchBrowser(app);
  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.locator('.settings').getByRole('button', { name: 'Обновить' }).click({ timeout: 20_000 });
  const modal = page.getByRole('dialog', { name: 'Listo не обновился' });
  await expect(modal.getByRole('alert')).toHaveText('Файл обновления повреждён. Скачайте его ещё раз.');
  await modal.getByRole('button', { name: 'Скачать в браузере' }).click();
  await expect.poll(() => visited(app)).toEqual([`https://github.com/DoniKhodjaev/listo/releases/download/v99.0.0/${next.name}`]);
  expect(await launched(box)).toBe(null);
});

newVersion('правки не сохранены, и человек вернулся к ним: обновление ждёт', async ({ box, next: _ }) => {
  const file = await paper(path.join(box.dir, 'Акт.pdf'), 'Act');
  const { app, page } = await box.start(file);
  await page.waitForSelector('.rd .page canvas[data-ready]');
  await app.evaluate(({ dialog }) => { (dialog as { showMessageBoxSync: unknown }).showMessageBoxSync = () => 1; });
  await page.evaluate(() => {
    // Так страница говорит, что правки пропадут: src/editor/files.ts
    addEventListener('beforeunload', (e) => { if (!(window as { calm?: boolean }).calm) e.preventDefault(); });
    location.hash = '#/settings';
  });
  await page.locator('.settings').getByRole('button', { name: 'Обновить' }).click({ timeout: 20_000 });
  const again = page.locator('.settings').getByRole('button', { name: 'Обновить и открыть заново' });
  await expect(again).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await launched(box)).toBe(null);
  await page.evaluate(() => { (window as { calm?: boolean }).calm = true; });
  const over = app.waitForEvent('close');
  await again.click();
  await over;
  expect((await launched(box))![1]).toEqual(['--update']);
});

it('файл, который передали адресом file://, тоже открывается', async ({ box }) => {
  const file = await paper(path.join(box.dir, 'Счёт № 5 100%.pdf'), 'Invoice');
  const { page } = await box.start(pathToFileURL(file).href);
  await expect(page.locator('.ed-tab')).toHaveCount(1);
  await expect(page.locator('.ed-tab')).toContainText('Счёт № 5 100%.pdf');
});

it('macOS: строка меню работает с открытым документом и говорит на языке программы', async ({ box }) => {
  it.skip(!mac, 'строка меню есть только в macOS');
  const file = await paper(path.join(box.dir, 'Акт.pdf'), 'Act');
  const before = await readFile(file);
  const { app, page, errors } = await box.start(file);
  const bar = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((x) => x.label));
  const on = (id: string) => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.enabled, id);
  const pick = (id: string) => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.click(), id);
  expect(await bar()).toEqual(['Listo', 'Файл', 'Правка', 'Вид', 'Окно', 'Справка']);
  await page.waitForSelector('.rd .page canvas[data-ready]');
  await expect.poll(() => on('save')).toBe(true);
  await page.getByRole('link', { name: 'Инструменты' }).first().click();
  await expect.poll(() => on('save')).toBe(false);
  await page.getByRole('link', { name: 'Редактор' }).first().click();
  await page.waitForSelector('.page canvas[data-ready]');
  await expect.poll(() => on('save')).toBe(true);
  await page.locator('.ed-tools').getByRole('button', { name: 'Текст', exact: true }).click();
  const sheet = (await page.locator('.page-slot').first().boundingBox())!;
  await page.mouse.click(sheet.x + sheet.width / 2, sheet.y + sheet.height / 3);
  await page.waitForSelector('.txt textarea');
  await page.keyboard.insertText('Оплачено');
  await page.keyboard.press('Escape');
  // Заготовки в боковой панели тоже нарисованы надписями, поэтому считаем только на странице
  const mine = page.locator('.page .txt');
  await expect(mine).toHaveCount(1);
  await pick('undo');
  await expect(mine).toHaveCount(0);
  await pick('redo');
  await expect(mine).toHaveCount(1);
  await pick('save');
  await expect(page.locator('.toast').filter({ hasText: 'Сохранено' })).toContainText(file);
  expect((await readFile(file)).equals(before)).toBe(false);
  await pick('settings');
  await page.getByRole('combobox', { name: 'Язык', exact: true }).selectOption('English');
  await expect.poll(bar).toEqual(['Listo', 'File', 'Edit', 'View', 'Window', 'Help']);
  expect(await on('save')).toBe(false);
  expect(errors).toEqual([]);
});

it('macOS: без окна программа ждёт в доке, а файл из Finder открывает его снова', async ({ box }) => {
  it.skip(!mac, 'в других системах программа закрывается вместе с окном');
  const { app, page } = await box.start(await paper(path.join(box.dir, 'Первый.pdf'), 'One'));
  await expect(page.locator('.ed-tab')).toHaveCount(1);
  const gone = page.waitForEvent('close');
  await page.evaluate(() => window.close());
  await gone;
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
  const second = await paper(path.join(box.dir, 'Второй.pdf'), 'Two');
  const back = app.waitForEvent('window');
  await app.evaluate(({ app }, p) => app.emit('open-file', { preventDefault() {} }, p), second);
  const again = await back;
  await expect(again.locator('.ed-tab')).toContainText('Второй.pdf');
  // Язык в настройках не выбирали, поэтому новое окно говорит на языке системы, а он может быть любым
  await again.locator('.nav a').first().click();
  await expect(again.locator('.fsheet')).toHaveCount(2);
});
