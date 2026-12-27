import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { gzipSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { allow, within } from './bench';
import { packs } from './packs';

const H = '/tests/e2e/harness.ts';
/** Положить на стол образец и открыть перевод */
const open = async (page: Page, kind: string) => {
  await page.goto('/app.html');
  await page.evaluate(async ([h, kind]) => (await import(h)).deskSamples(kind), [H, kind] as const);
  await again(page);
};
const again = (page: Page) => page.evaluate(() => { location.hash = '/t/translate'; });
const run = (page: Page) => page.getByRole('button', { name: 'Перевести', exact: true }).click();
/** Положить готовое на стол и прочитать */
const read = async (page: Page, name: string): Promise<string> => {
  await page.getByRole('button', { name: 'На стол' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
  return page.evaluate(async ([h, name]) => (await import(h)).deskText(name), [H, name] as const);
};

test('договор переводится на английский, а сам остаётся на месте', async ({ page }) => {
  allow(60);
  const asked = await packs(page);
  await open(page, 'pdf');
  await page.getByLabel('На какой язык').selectOption('en');
  await run(page);
  await expect(page.locator('.results')).toContainText('Договор en.pdf', within(40));
  await expect(page.locator('.results')).toContainText('Язык документа: русский');
  const text = await read(page, 'Договор en.pdf');
  expect(text).toMatch(/Supplier/);
  expect(text).toMatch(/Signatures of the parties/);
  expect(text).not.toMatch(/[а-яё]{3}/i);
  // Числа и адреса переносятся без изменений
  expect(text).toContain('sklad@example.com');
  expect(text).toContain('+7 900 000-00-00');
  expect(new Set(asked.map((x) => x.split('/')[0]))).toEqual(new Set(['mt-ru-en']));

  // Второй раз словарь не скачивается, зато он виден в настройках, и его можно удалить
  const first = asked.length;
  await page.evaluate(async (h) => { (await (await import(h)).desk()).useDesk.setState({ files: [], picked: [] }); await (await import(h)).deskSamples('pdf'); }, H);
  await again(page);
  await page.getByLabel('Что получить').selectOption('pair');
  await run(page);
  await expect(page.locator('.results')).toContainText('Договор ru-en.pdf', within(40));
  expect(asked.length).toBe(first);
  expect(await read(page, 'Договор ru-en.pdf')).toMatch(/Поставщик[^]*Supplier/);
  expect((await page.evaluate(async (h) => (await import(h)).deskSizes('Договор ru-en.pdf'), H))[0].width).toBeCloseTo(595.28 * 2, 0);
  await page.evaluate(() => { location.hash = '/settings'; });
  await expect(page.getByText('Скачаны словари: Русский → английский')).toBeVisible();
  await page.getByRole('button', { name: 'Удалить словари' }).click();
  await expect(page.getByText('Скачаны словари')).toHaveCount(0);
});

test('скан сначала распознаётся, потом переводится', async ({ page }) => {
  allow(90);
  await packs(page);
  await open(page, 'scan');
  await page.getByLabel('На какой язык').selectOption('en');
  await run(page);
  await expect(page.locator('.results')).toContainText('Скан en.pdf', within(80));
  expect(await read(page, 'Скан en.pdf')).toMatch(/Supplier/);
});

test('испорченный словарь не принимается', async ({ page }) => {
  await packs(page, (b, file) => (file.startsWith('model') ? Buffer.concat([b.subarray(0, 100), Buffer.from('?'), b.subarray(101)]) : b));
  await open(page, 'pdf');
  await page.getByLabel('На какой язык').selectOption('en');
  await run(page);
  await expect(page.getByText('Словарь переводчика скачался с ошибкой')).toBeVisible();
});

test('словарь из репозитория Listo склеивается и распаковывается, а словарь прежней версии удаляется', async ({ page }) => {
  allow(60);
  // Такой же словарь, какой готовит scripts/mt-models.mjs, только из русско-английского: он есть в проекте
  const models = JSON.parse(fs.readFileSync('src/services/mt-models.json', 'utf8'));
  const pieces = new Map<string, Buffer>();
  const cut = ([kind, parts]: [string, [string][]]) => {
    const whole = gzipSync(Buffer.concat(parts.map(([file]) => fs.readFileSync(`node_modules/@langle/mt-ru-en/${file}`))), { level: 1 });
    return [kind, Array.from({ length: Math.ceil(whole.length / 8e6) }, (_, i) => {
      const [name, piece] = [`${kind}.${i + 1}.bin`, whole.subarray(i * 8e6, (i + 1) * 8e6)];
      pieces.set(name, piece);
      return [name, piece.length, createHash('sha256').update(piece).digest('hex')];
    })];
  };
  models['ru-en'] = { v: 'c0ffee', own: true, gemm: models['ru-en'].gemm, files: Object.fromEntries((Object.entries(models['ru-en'].files) as [string, [string][]][]).map(cut)) };
  await page.route(/\/mt-models\.json/, (r) => r.fulfill({ contentType: 'text/javascript', body: `export default ${JSON.stringify(models)}` }));
  const asked: string[] = [];
  await page.route('https://cdn.jsdelivr.net/**', (r) => {
    asked.push(r.request().url());
    return r.fulfill({ body: pieces.get(r.request().url().split('/').pop()!), headers: { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' } });
  });
  await open(page, 'pdf');
  await page.evaluate(async () => (await caches.open('listo-mt')).put('https://cdn.jsdelivr.net/npm/@langle/mt-ru-en@2020.1.0/model.bin', new Response('старый')));
  await page.getByLabel('На какой язык').selectOption('en');
  await run(page);
  await expect(page.locator('.results')).toContainText('Договор en.pdf', within(40));
  expect(await read(page, 'Договор en.pdf')).toMatch(/Supplier/);
  const own = [...pieces.keys()].map((name) => `https://cdn.jsdelivr.net/gh/DoniKhodjaev/listo@c0ffee/${name}`).sort();
  expect(own.length).toBeGreaterThan(3);
  expect(asked.sort()).toEqual(own);
  expect((await page.evaluate(async () => (await (await caches.open('listo-mt')).keys()).map((r) => r.url))).sort()).toEqual(own);
});

test('связь пропала, пока загружался движок переводчика: второй запуск работает без перезагрузки страницы', async ({ page }) => {
  allow(60);
  await packs(page);
  let cut = true;
  await page.route(/\/bergamot[^/]*\.wasm$/, (r) => (cut ? r.abort() : r.continue()));
  await open(page, 'pdf');
  await page.getByLabel('На какой язык').selectOption('en');
  await run(page);
  await expect(page.locator('.toast')).toContainText('Проверьте интернет', within(20));
  cut = false;
  await run(page);
  await expect(page.locator('.results')).toContainText('Готово', within(40));
});

test('один договор переводится на пять языков подряд', async ({ page }) => {
  allow(100);
  // Настоящий словарь с английского в проекте один, поэтому английско-русский работает за все остальные: важно, сколько словарей открыто, а не что в них
  const models = JSON.parse(fs.readFileSync('src/services/mt-models.json', 'utf8'));
  const to = ['es', 'de', 'fr', 'it', 'pt'];
  for (const l of to) models[`en-${l}`] = models['en-ru'];
  await page.route(/\/mt-models\.json/, (r) => r.fulfill({ contentType: 'text/javascript', body: `export default ${JSON.stringify(models)}` }));
  await packs(page, undefined, (name) => (name === 'mt-ru-en' ? name : 'mt-en-ru'));
  await open(page, 'pdf');
  for (const l of to) {
    await page.getByLabel('На какой язык').selectOption(l);
    await run(page);
    await expect(page.locator('.results')).toContainText(`Договор ${l}.pdf`, within(40));
  }
});

test('без интернета программа говорит, что делать, а перевод на тот же язык не начинает', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (r) => r.abort());
  await open(page, 'pdf');
  await run(page);
  await expect(page.getByText('уже на этом языке: русский')).toBeVisible();
  await page.getByLabel('На какой язык').selectOption('de');
  await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { value: false, configurable: true }));
  await run(page);
  await expect(page.getByText('Словарь переводчика нужно скачать один раз, а связи с интернетом нет')).toBeVisible();
});

test('сервер со словарями не отвечает: программа не говорит, что пропал интернет', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (r) => r.abort());
  await open(page, 'pdf');
  await page.getByLabel('На какой язык').selectOption('de');
  await run(page);
  await expect(page.locator('.toast')).toContainText('Сервер со словарями не отвечает');
  const said = await page.evaluate(async (h) => (await import(h)).textOf('ocr', { langs: ['deu'], output: 'txt', pages: '1' }).catch((e: Error) => e.message), H);
  expect(said).toContain('Сервер со словарями не отвечает');
});
