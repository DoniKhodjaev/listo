import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { allow, plainPicker, within } from './bench';

const HARNESS = '/tests/e2e/harness.ts';
const script = (body: string) => ({ contentType: 'text/javascript', headers: { 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin' }, body });

/** Записывать, сколько готовых потоков остаётся у LibreOffice, когда он берёт очередной, и когда он готов к работе */
const COUNT = `
const inner = self.importScripts.bind(self);
self.importScripts = (...urls) => {
  inner(...urls);
  const take = self.PThread.getNewWorker, say = new BroadcastChannel('threads');
  self.PThread.getNewWorker = function () { say.postMessage(this.unusedWorkers.length - 1); return take.call(this); };
  const tell = self.postMessage.bind(self);
  self.postMessage = (m, ...rest) => { if (m.type === 'ready') say.postMessage('ready'); tell(m, ...rest); };
};`;

/** Перевести файл и записать, что в это время видел человек */
const convert = (page: Page, what: 'photos' | 'table' | 'torn', cancelAfter = 0) => page.evaluate(async ([h, kind, ms]) => {
  const harness = await import(h as string);
  const { officeToPdf } = await harness.officeService();
  const file = kind === 'photos' ? await harness.photoReport() : kind === 'torn' ? await harness.hurt('docx') : await harness.sample('xlsx');
  const stop = new AbortController();
  if (ms) setTimeout(() => stop.abort(), ms as number);
  const labels = new Set<string>();
  const started = performance.now();
  const done = (r: object) => ({ ...r, labels: [...labels].join('; '), ms: performance.now() - started });
  try {
    const { bytes, warn } = await officeToPdf(file, {}, { signal: stop.signal, progress: (_: number, l?: string) => l && labels.add(l) });
    return done({ pages: (await harness.info(bytes)).pages, warn });
  } catch (e) {
    return done({ error: (e as Error).name, said: (e as Error).message });
  }
}, [HARNESS, what, cancelAfter] as const) as Promise<{ pages?: number; warn?: string; error?: string; said?: string; labels: string; ms: number }>;

test('Word с большими фотографиями переводится, и у LibreOffice остаются свободные потоки', async ({ page }) => {
  allow(45);
  await page.route('**/office-worker.js', (r) => r.fulfill(script(readFileSync('public/office-worker.js', 'utf8') + COUNT)));
  await page.goto('/app.html');
  await page.evaluate(() => {
    const log: (number | 'ready')[] = [];
    new BroadcastChannel('threads').onmessage = (e) => log.push(e.data);
    Object.assign(window, { log });
  });
  const r = await convert(page, 'photos');
  expect(r.pages).toBeGreaterThan(1);
  const log = await page.evaluate(() => (window as unknown as { log: (number | 'ready')[] }).log);
  // Для запуска хватает одного потока. Второй значит, что рядом стартовала main самого LibreOffice,
  // а на слабом компьютере два запуска ждут друг друга вечно
  expect(log.indexOf('ready')).toBe(1);
  // Без свободного потока LibreOffice встаёт навсегда, а большому документу их нужно больше обычного
  const free = log.filter((x) => x !== 'ready');
  expect(free.length).toBeGreaterThan(2);
  expect(Math.min(...free)).toBeGreaterThanOrEqual(4);
});

test('зависший LibreOffice запускается заново, а отмена не мешает следующему файлу', async ({ page }) => {
  allow(45);
  // Первые два запуска отвечают, что готовы, но на работу не откликаются
  let times = 0;
  await page.route('**/office-worker.js', (r) => (times++ < 2 ? r.fulfill(script("onmessage = (e) => { if (e.data.type === 'init') postMessage({ type: 'ready', id: e.data.id }); };")) : r.continue()));
  await page.goto('/app.html');
  const cancelled = await convert(page, 'table', 3000);
  expect(cancelled.error).toBe('AbortError');
  expect(cancelled.ms).toBeLessThan(3000 + within(1.5).timeout);
  const r = await convert(page, 'table');
  expect(r.labels).toContain('Пробую ещё раз (2 из 3)');
  expect(r.pages).toBeGreaterThan(0);
});

/** Так отвечал Safari на iOS 26.0–26.2: LibreOffice запускается, но падает на документе. ok — на каких всё-таки нет */
const falls = (ok = '') => `onmessage = ({ data: { type, id, inputExt } }) => postMessage(type === 'init' ? { type: 'ready', id } : inputExt === '${ok}' ? { type: 'result', id, data: new Uint8Array(9) } : { type: 'error', id, error: 'call_indirect to a signature that does not match' });`;

test('LibreOffice упал четыре раза и ожил: документ всё равно готов', async ({ page }) => {
  allow(60);
  await page.goto('/app.html');
  let times = 0;
  await page.route('**/office-worker.js', (r) => (times++ < 4 ? r.fulfill(script(falls())) : r.continue()));
  expect((await convert(page, 'table')).pages).toBeGreaterThan(0);
  expect(times).toBe(5);
});

test('если с LibreOffice не справляется сам браузер, файл не обвиняют', async ({ page }) => {
  await page.goto('/app.html');
  let works = '';
  await page.route('**/office-worker.js', (r) => r.fulfill(script(falls(works))));
  expect((await convert(page, 'table')).said).toContain('Эта версия браузера не справляется с LibreOffice');
  // Таблицы такой Safari читает, а на Word падает каждый раз
  works = 'xlsx';
  expect((await convert(page, 'photos')).said).toContain('Эта версия браузера не справляется с LibreOffice');
});

test('документ Word под паролем ждёт пароля на столе и потом переводится', async ({ page }) => {
  allow(45);
  await plainPicker(page);
  await page.goto('/app.html');
  const [box] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Выбрать файлы' }).click()]);
  await box.setFiles({ name: 'Приказ.docx', mimeType: 'application/octet-stream', buffer: readFileSync(new URL('../fixtures/locked-2010.docx', import.meta.url)) });
  const sheet = page.locator('.fsheet').filter({ hasText: 'Приказ.docx' });
  await expect(sheet).toContainText('Нужен пароль');
  await sheet.locator('.fsheet-hit').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Пароль', { exact: true }).fill('не тот');
  await dialog.getByRole('button', { name: 'Открыть' }).click();
  await expect(dialog).toContainText('не подошёл');
  await dialog.getByLabel('Пароль', { exact: true }).fill('Секрет 2');
  await dialog.getByRole('button', { name: 'Открыть' }).click();
  await expect(sheet).not.toContainText('Нужен пароль');
  await page.evaluate(() => { location.hash = '/t/office-to-pdf'; });
  await page.locator('.bench-do .btn').click();
  await expect(page.locator('.results h2')).toContainText('Готово', within(30));
  await expect(page.locator('.results')).toContainText('Приказ.pdf');
});

test('от повреждённого Word остаётся то, что читается, и об этом сказано', async ({ page }) => {
  allow(45);
  await page.goto('/app.html');
  const r = await convert(page, 'torn');
  expect(r).toMatchObject({ warn: 'исходный файл повреждён, в PDF вошло то, что удалось прочитать' });
  expect(r.pages).toBeGreaterThan(0);
  // На неверной контрольной сумме LibreOffice встаёт насовсем, и каждый повтор стоил бы человеку минуты
  expect(r.ms).toBeLessThan(30_000 * (process.env.CI ? 3 : 1));
});
