// Заглядывает в установленную программу снаружи, как в страницу браузера. Нужен проверкам real.ps1, store.ps1 и real.sh.
// node tests/setup/app.mjs fill   <программа>         файл на столе, тёмная тема, имя автора, меню Проводника. Программа остаётся открытой
// node tests/setup/app.mjs check  <Listo.exe> <язык> [turn|on]  всё это на месте и после обновления. Программа закрывается.
//                                                     turn: включить команду listo для терминала, on: она уже включена
// node tests/setup/app.mjs store  <порт> <язык>       то же у программы из Microsoft Store, а меню Проводника она не предлагает.
//                                                     Открывает её Windows, поэтому она уже ждёт на этом порту
// node tests/setup/app.mjs update <Listo> <файл>      вышла версия 99.0.0, и вот её файл. Нажимает «Обновить» и ждёт, пока программа скачает его и закроется
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createServer } from 'node:net';
import path from 'node:path';

const [what, exe, more, terminal] = process.argv.slice(2);
const FILE = 'Договор на поставку.pdf', AUTHOR = 'Проверка 1.0';
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

const opened = /^\d+$/.test(exe);
const port = opened ? Number(exe) : await new Promise((ok) => {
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

const env = { ...process.env };
if (what === 'update') {
  // Вместо GitHub программе отвечаем мы: и о том, что вышла новая версия, и её файлом
  const { size } = await stat(more), hash = createHash('sha256'), name = path.basename(more);
  for await (const part of createReadStream(more)) hash.update(part);
  const server = http.createServer((q, a) => { a.writeHead(200, { 'content-length': size }); createReadStream(more).pipe(a); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const releases = 'https://github.com/DoniKhodjaev/listo/releases';
  env.LISTO_UPDATE = `http://127.0.0.1:${server.address().port}/`;
  env.LISTO_LATEST = JSON.stringify({
    tag_name: 'v99.0.0', html_url: `${releases}/tag/v99.0.0`,
    assets: [{ name, size, digest: `sha256:${hash.digest('hex')}`, browser_download_url: `${releases}/download/v99.0.0/${name}` }],
  });
}

const over = opened ? Promise.resolve() : new Promise((ok) => { spawn(exe, [`--remote-debugging-port=${port}`, ...files], { detached: true, stdio: 'ignore', env }).on('exit', ok); });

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

if (what === 'update') {
  await page.waitForSelector('main');
  await page.evaluate(() => { location.hash = '#/settings'; });
  const part = page.locator('.settings');
  // Сегодня программа GitHub уже спрашивала и сама ещё раз не спросит
  await part.getByRole('button', { name: /^(Check now|Проверить сейчас)$/ }).click({ timeout: 5000 }).catch(() => {});
  await part.getByRole('button', { name: /^(Update|Обновить)$/ }).click();
  let said = '';
  const look = setInterval(() => void page.getByRole('dialog').innerText({ timeout: 900 }).then((s) => { said = s; }, () => {}), 1000);
  if (await Promise.race([over, wait(120_000).then(() => 'late')]) === 'late') throw new Error(`программа не закрылась, в окне: ${said}`);
  clearInterval(look);
  console.log('новая версия скачана, программа закрылась');
  process.exit(0);
}

const sheet = page.locator('.fsheet');
if (what === 'fill') {
  // Присланный PDF Listo с версии 1.3 сразу открывает для чтения, а Ottisk показывал его на столе. Дальше нужен стол
  await page.waitForFunction(() => location.hash.startsWith('#/view/') || document.querySelector('.fsheet'));
  await wait(2000);
  await page.evaluate(() => { location.hash = '#/'; });
}
await sheet.first().waitFor();
assert.equal(await sheet.count(), 1, 'на столе один файл');
assert.match(await sheet.innerText(), /Договор на поставку/);

await page.evaluate(() => { location.hash = '#/settings'; });
const theme = page.getByRole('radio', { name: /^(Dark|Тёмная)$/ });
const author = page.getByRole('textbox', { name: /^(Your name|Ваше имя)$/ });
const menu = page.getByRole('checkbox', { name: /^(Actions in the file menu|Действия в меню файла)/ });
if (what !== 'store') await menu.waitFor({ state: 'attached' });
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
  assert.equal(await page.evaluate(() => document.documentElement.lang), more, 'язык');
  assert.equal(await theme.isChecked(), true, 'тёмная тема');
  assert.equal(await author.inputValue(), AUTHOR, 'имя автора');
  assert.equal(await page.evaluate(() => !!window.listo.store), what === 'store', 'откуда программа');
  if (what === 'store') {
    // Windows знает её под именем пакета, и кнопка ведёт на её страницу в настройках
    await page.getByRole('button', { name: /^(Open PDFs in Listo|Открывать PDF в Listo)$/ }).waitFor();
    assert.equal(await menu.count(), 0, 'меню Проводника');
    await page.getByText(/^(The listo command works in the terminal|Команда listo работает в терминале)$/).waitFor();
  } else assert.equal(await menu.isChecked(), true, 'меню Проводника');
  if (terminal) {
    const command = page.getByRole('checkbox', { name: /^(The listo command|Команда listo)/ });
    if (terminal === 'turn') await command.setChecked(true, { force: true });
    await wait(1500);
    assert.equal(await command.isChecked(), true, 'команда listo для терминала');
  }
  await page.evaluate(() => window.close()).catch(() => {});
  await over;
}
console.log(what === 'fill' ? `${path.basename(exe, '.exe')} заполнен и открыт` : what === 'store' ? 'файл, тема и имя перешли в программу из магазина' : 'файл, тема, имя и меню на месте');
process.exit(0);
