import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { _electron, chromium, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import jsQR from 'jsqr';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type {} from '../../src/app/desktop';
import { packs } from '../e2e/packs';

const ROOT = process.cwd();
const electronPath = createRequire(import.meta.url)('electron') as unknown as string;
const argv = (files: string[]) => [ROOT, ...files];

/** Язык задаём сами: Windows там, где идут проверки, может быть на любом */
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
        page.on('console', (m) => { if (m.type() === 'error' && !/warn:|LOK/.test(m.text())) errors.push(m.text()); });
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

it('файл из Проводника ложится на стол, правка сохраняется поверх него и читается снова', async ({ box }) => {
  const file = await paper(path.join(box.dir, 'Счёт № 5.pdf'), 'Invoice');
  const before = await readFile(file);
  const { app, page, errors } = await box.start(file);
  await expect(page.locator('.fsheet')).toContainText('Счёт № 5.pdf');
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.getByRole('link', { name: 'Редактор' }).first().click();
  await page.waitForSelector('.page canvas[data-ready]');
  await page.locator('.ed-tools').getByRole('button', { name: 'Текст', exact: true }).click();
  const sheet = (await page.locator('.page-slot').first().boundingBox())!;
  await page.mouse.click(sheet.x + sheet.width / 2, sheet.y + sheet.height / 3);
  await page.waitForSelector('.txt textarea');
  await page.keyboard.insertText('Оплачено полностью');
  await page.keyboard.press('Control+s');
  await expect(page.locator('.toast').filter({ hasText: 'Сохранено' })).toContainText(file);
  const after = await readFile(file);
  expect(after.equals(before)).toBe(false);
  expect((await PDFDocument.load(after)).getPageCount()).toBe(1);
  expect((await readdir(box.dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  expect(errors).toEqual([]);
  await app.close();

  // Новый запуск: вчерашний файл лежит на столе, а записанное на диск находится поиском
  const copy = path.join(box.dir, 'Проверка.pdf');
  await writeFile(copy, after);
  const next = await box.start(copy);
  await expect(next.page.locator('.fsheet')).toHaveCount(2);
  await next.page.locator('.fsheet').filter({ hasText: 'Проверка.pdf' }).dblclick();
  await next.page.waitForSelector('.page canvas[data-ready]');
  await next.page.keyboard.press('Control+f');
  await next.page.keyboard.insertText('Оплачено');
  await expect(next.page.locator('.findbar')).toContainText('1 из 1');
});

it('второй запуск не плодит окна, а отдаёт файл первому', async ({ box }) => {
  const { app, page } = await box.start();
  await expect(page.locator('.fsheet')).toHaveCount(0);
  const file = await paper(path.join(box.dir, 'Второй файл.pdf'), 'Second');
  const code = await new Promise((ok) => spawn(electronPath, argv([file]), { env: box.env, stdio: 'ignore' }).on('exit', ok));
  expect(code).toBe(0);
  await expect(page.locator('.fsheet')).toContainText('Второй файл.pdf');
  expect(app.windows()).toHaveLength(1);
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
  await expect(page.locator('.results')).toContainText('Письмо.pdf', { timeout: 60_000 });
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
  await expect(page.locator('.results')).toContainText('Распознано: 2 страницы', { timeout: 60_000 });
  const fonts = await page.evaluate(() => window.listo!.fonts());
  expect(fonts.length).toBeGreaterThan(20);
  const arial = fonts.find((f) => f.family === 'Arial')!;
  expect(await page.evaluate((p) => window.listo!.readFile(p).then((b) => b.length), arial.file)).toBeGreaterThan(100_000);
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
  const denied = () => page.evaluate(() => window.listo!.readFile('C:/nothing/report.pdf').catch((e: Error) => e.message));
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

  // Шапка служит заголовком окна и оставляет место его кнопкам
  const room = await page.evaluate(() => innerWidth - document.querySelector('.top-side')!.getBoundingClientRect().right);
  expect(room).toBeGreaterThan(130);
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
    // Код на экране читается камерой и ведёт на этот же адрес
    await expect(dialog).toHaveCSS('opacity', '1');
    const seen = await phone.evaluate(async (png) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!;
      c.drawImage(bmp, 0, 0);
      return { data: [...c.getImageData(0, 0, bmp.width, bmp.height).data], width: bmp.width, height: bmp.height };
    }, (await dialog.locator('.qr').screenshot()).toString('base64'));
    expect(jsQR(new Uint8ClampedArray(seen.data), seen.width, seen.height)?.data).toBe(first);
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

it('меню Проводника включается в настройках и открывает выбранные файлы нужным инструментом', async ({ box }) => {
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
  await page.getByRole('radio', { name: 'English' }).click();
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
  test.setTimeout(120_000);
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
  await expect(page.locator('.fsheet')).toContainText('Letter.pdf');

  await page.evaluate(() => { location.hash = '/t/translate'; });
  await page.getByLabel('На какой язык').selectOption('ru');
  await page.getByRole('button', { name: 'Перевести', exact: true }).click();
  await expect(page.locator('.results')).toContainText('Letter ru.pdf', { timeout: 60_000 });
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
