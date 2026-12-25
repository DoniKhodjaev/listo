// Заглядывает в установленную программу снаружи, как в страницу браузера. Нужен проверке real.ps1.
// node tests/setup/app.mjs fill  <Ottisk.exe>       файл на столе, тёмная тема, имя автора, меню Проводника. Программа остаётся открытой
// node tests/setup/app.mjs check <Listo.exe> <язык>  всё это на месте и после обновления. Программа закрывается
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';

const [what, exe, lang] = process.argv.slice(2);
const FILE = 'Договор на поставку.pdf', AUTHOR = 'Проверка 1.0';
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

const port = await new Promise((ok) => {
  const s = createServer().listen(0, '127.0.0.1', () => { const { port: free } = s.address(); s.close(() => ok(free)); });
});

const files = [];
if (what === 'fill') {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).drawText('Kept from version 1.0', { x: 60, y: 760, size: 20, font: await doc.embedFont(StandardFonts.Helvetica) });
  const dir = path.resolve('test-results/setup');
  await mkdir(dir, { recursive: true });
  files.push(path.join(dir, FILE));
  await writeFile(files[0], await doc.save());
}

const app = spawn(exe, [`--remote-debugging-port=${port}`, ...files], { detached: true, stdio: 'ignore' });
const over = new Promise((ok) => app.on('exit', ok));

let browser;
for (let i = 0; !browser; i++) {
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5000 }); } catch (e) {
    if (i > 60) throw e;
    await wait(500);
  }
}
const context = browser.contexts()[0];
const page = context.pages()[0] ?? await context.waitForEvent('page');
page.setDefaultTimeout(30_000);

const sheet = page.locator('.fsheet');
await sheet.first().waitFor();
assert.equal(await sheet.count(), 1, 'на столе один файл');
assert.match(await sheet.innerText(), /Договор на поставку/);

await page.evaluate(() => { location.hash = '#/settings'; });
const theme = page.getByRole('radio', { name: /^(Dark|Тёмная)$/ });
const author = page.getByRole('textbox', { name: /^(Your name|Ваше имя)$/ });
const menu = page.getByRole('checkbox', { name: /^(Actions in the file menu|Действия в меню файла)/ });
await menu.waitFor({ state: 'attached' });
if (what === 'fill') {
  await theme.click({ force: true });
  await author.fill(AUTHOR);
  await menu.setChecked(true, { force: true });
  await wait(2000);
  await page.evaluate(() => { location.hash = '#/'; });
  // Отключаемся, а программа остаётся открытой: установщик должен попросить её закрыться
  await browser.close();
} else {
  const { version } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(await page.evaluate(() => window.listo.version), version, 'версия');
  assert.equal(await page.evaluate(() => document.documentElement.lang), lang, 'язык');
  assert.equal(await theme.isChecked(), true, 'тёмная тема');
  assert.equal(await author.inputValue(), AUTHOR, 'имя автора');
  assert.equal(await menu.isChecked(), true, 'меню Проводника');
  await page.evaluate(() => window.close()).catch(() => {});
  await over;
}
console.log(what === 'fill' ? 'Ottisk заполнен и открыт' : 'файл, тема, имя и меню на месте');
process.exit(0);
