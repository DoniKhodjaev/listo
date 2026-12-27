import fs from 'node:fs';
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
  await packs(page, (b, file) => (file.startsWith('lex') ? Buffer.concat([b.subarray(0, 100), Buffer.from('?'), b.subarray(101)]) : b));
  await open(page, 'pdf');
  await page.getByLabel('На какой язык').selectOption('en');
  await run(page);
  await expect(page.getByText('Словарь переводчика скачался с ошибкой')).toBeVisible();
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
  await run(page);
  await expect(page.getByText('Словарь переводчика нужно скачать один раз')).toBeVisible();
});
