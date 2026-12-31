import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type {} from '../../src/app/desktop';
import { packsAt } from '../e2e/packs';

const EXE = process.env.LISTO_EXE;
/** Из какого файла выпуска поставлена программа: его же она должна предложить, когда выйдет новая версия */
const FILE = process.env.LISTO_FILE;
const FILES = ['Listo-Setup.exe', 'Listo-Portable.zip', 'Listo-Mac-arm64.dmg', 'Listo-Mac-x64.dmg', 'Listo-Linux.deb', 'Listo-Linux.AppImage'];
const freePort = () => new Promise<number>((ok) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => ok(port));
  });
});

/** Что написано в окне, без длинных списков в полях */
const screen = (page: Page) => page.evaluate(() => [...document.querySelectorAll('select')].reduce((s, x) => s.replace(x.innerText, '…'), document.body.innerText)).catch(String);
/** Дождаться готового файла. Если его нет, ошибка покажет, что на экране вместо него: на чужом Mac в окно не заглянуть */
const ready = (page: Page, name: string, timeout: number) => expect.poll(() => screen(page), { timeout, message: name }).toContain(name);

test.skip(!EXE, 'LISTO_EXE не указан: проверять нечего');

test('внутри лежит помощник, который знает сканеры Windows', () => {
  test.skip(process.platform !== 'win32', 'Только для Windows');
  const r = spawnSync(path.join(path.dirname(EXE!), 'resources', 'ListoScan.exe'), ['list'], { encoding: 'utf8' });
  expect([r.status, r.stderr]).toEqual([0, '']);
  // Сканера у компьютера может и не быть, но если он есть, у него есть имя
  for (const line of r.stdout.split(/\r?\n/).filter(Boolean)) expect(line).toMatch(/^device\t[^\t]+\t[^\t]+$/);
});

/** Собранная программа закрыта для отладчика Node, поэтому смотрим на неё снаружи, как на браузер */
test('собранная программа открывает файл, работает с LibreOffice и запоминает стол', async () => {
  test.setTimeout(process.env.CI ? 240_000 : 120_000);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'оттиск сборка '));
  const data = path.join(dir, 'данные');
  const releases = 'https://github.com/DoniKhodjaev/listo/releases';
  const latest = { tag_name: 'v99.0.0', html_url: `${releases}/tag/v99.0.0`, assets: FILES.map((name) => ({ name, browser_download_url: `${releases}/download/v99.0.0/${name}` })) };
  const env = { ...process.env, LISTO_DATA: data, LISTO_HIDDEN: '1', LISTO_TEST: '1', LISTO_LATEST: JSON.stringify(latest) };
  await mkdir(data);
  await writeFile(path.join(data, 'window.json'), '{"lang":"ru"}');
  packsAt(data, 'en-ru');
  let stop = async () => {};
  const run = async (...files: string[]) => {
    const port = await freePort();
    const p = spawn(EXE!, [`--remote-debugging-port=${port}`, ...files], { env, stdio: 'ignore' });
    const over = new Promise((ok) => p.on('exit', ok));
    stop = async () => {
      if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
      await over;
    };
    const at = `http://127.0.0.1:${port}`;
    await expect.poll(() => fetch(`${at}/json/list`).then((r) => r.text(), () => ''), { timeout: 30_000 }).toContain('app://ottisk/app.html');
    // Подключение посреди загрузки окна иногда повисает: пробуем ещё раз
    let browser!: Browser;
    await expect(async () => { browser = await chromium.connectOverCDP(at, { timeout: 4000 }); }).toPass({ timeout: 30_000 });
    const page = browser.contexts()[0].pages()[0] ?? (await browser.contexts()[0].waitForEvent('page'));
    await page.waitForSelector('main');
    return {
      page,
      async close() {
        // В macOS программа живёт и без окна. Этот сигнал она получает и при выключении компьютера
        if (process.platform === 'darwin') p.kill('SIGTERM');
        else await page.evaluate(() => window.close()).catch(() => {});
        await over;
        await browser.close().catch(() => {});
      },
    };
  };
  try {
    const doc = await PDFDocument.create();
    doc.addPage([595, 842]).drawText('The supplier shall deliver the goods', { x: 60, y: 760, size: 20, font: await doc.embedFont(StandardFonts.Helvetica) });
    await writeFile(path.join(dir, 'Акт.pdf'), await doc.save());
    await writeFile(path.join(dir, 'Письмо.rtf'), '{\\rtf1\\ansi Hello}');
    const a = await run(path.join(dir, 'Акт.pdf'), path.join(dir, 'Письмо.rtf'));
    await expect(a.page.locator('.fsheet')).toHaveCount(2);
    expect(await a.page.evaluate(() => crossOriginIsolated && !!window.listo?.version)).toBe(true);
    if (FILE) expect((await a.page.evaluate(() => window.listo!.latest())).file).toBe(`${releases}/download/v99.0.0/${FILE}`);
    await a.page.evaluate(() => { location.hash = '#/t/office-to-pdf'; });
    await a.page.locator('.btn.main').last().click();
    await ready(a.page, 'Письмо.pdf', 90_000);
    // Переводчик и страница для телефона тоже лежат внутри сборки, а скачанный раньше словарь на диске
    const asked: string[] = [];
    a.page.on('request', (r) => { if (r.url().startsWith('http')) asked.push(r.url()); });
    await a.page.evaluate(() => { location.hash = '#/t/translate'; });
    await a.page.getByLabel('На какой язык').selectOption('ru');
    await a.page.locator('.btn.main').last().click();
    await ready(a.page, 'Акт ru.pdf', 60_000);
    expect(asked).toEqual([]);
    await a.page.evaluate(() => { location.hash = '#/t/scan'; });
    await a.page.getByRole('button', { name: 'Снять телефоном' }).click();
    const link = await a.page.getByRole('dialog').locator('.qr[data-url]').getAttribute('data-url');
    const answer = await fetch(link!.split('#')[0]);
    expect(answer.status).toBe(200);
    expect(await answer.text()).toContain('/assets/phone-');
    // Движок и модели, которые читают сканы: без них программа молча взялась бы за прежний способ
    const nets = ['ort/ort-wasm-simd-threaded.wasm', 'ocr/lines.onnx', ...['cyrillic', 'latin', 'han'].flatMap((n) => [`ocr/${n}.onnx`, `ocr/${n}.txt`])];
    const found = await a.page.evaluate((files) => Promise.all(files.map(async (f) => (await fetch(`vendor/${f}`)).status)), [...nets, 'ocr/none.onnx']);
    expect(found).toEqual([...nets.map(() => 200), 404]);
    await a.close();
    const b = await run();
    await expect(b.page.locator('.fsheet')).toHaveCount(2);
    await b.close();
  } finally {
    // После ошибки программа ещё открыта и держит свою папку
    await stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  }
});
