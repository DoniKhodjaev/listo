import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { allow } from './bench';

const HARNESS = '/tests/e2e/harness.ts';
const main = (page: Page, name: string) => page.locator('.bench-do').getByRole('button', { name, exact: true }).click();
const saved = async (page: Page, press: () => Promise<void>) => {
  const file = page.waitForEvent('download');
  await press();
  const d = await file;
  return { name: d.suggestedFilename(), bytes: await readFile(await d.path()) };
};
const textOf = (page: Page, bytes: Buffer): Promise<string[]> => page.evaluate(async ([h, b]) => {
  const { pagesOf } = await import(h);
  return pagesOf(Uint8Array.from(atob(b), (c) => c.charCodeAt(0)));
}, [HARNESS, bytes.toString('base64')] as const);

test('договор подписывают двое: места находятся сами, письмо собрано, в конце лист подписания', async ({ page }) => {
  allow(45);
  await page.goto('/app.html#/sample');
  await expect(page.getByText('Договор поставки № 18').first()).toBeVisible();
  await page.goto('/app.html#/t/ask-signatures');
  await expect(page.locator('.bench-do').getByRole('button', { name: 'Подготовить файл' })).toBeDisabled();
  await page.getByRole('button', { name: 'Найти места' }).click();
  await expect(page.locator('.spot-box')).toHaveCount(4);
  const names = page.locator('.party input:not([type=email])');
  await expect(names.nth(0)).toHaveValue('А. С. Петрова');
  await expect(names.nth(1)).toHaveValue('М. Ю. Орлов');
  await page.locator('.party input[type=email]').first().fill('anna@example.com');

  // Дату для второго ставим сами: щелчком по листу, потом двигаем стрелками и удаляем клавишей
  await names.nth(1).click();
  await page.locator('.kind', { hasText: 'Дата' }).click();
  await page.locator('.spot-plane').click({ position: { x: 300, y: 500 } });
  await expect(page.locator('.spot-box')).toHaveCount(5);
  const date = page.locator('.spot-box[aria-pressed=true]');
  const from = (await date.boundingBox())!;
  await date.press('Shift+ArrowDown');
  expect((await date.boundingBox())!.y).toBeGreaterThan(from.y + 4);
  await page.locator('.spot-box').first().focus();
  await page.locator('.spot-box').first().press('Tab');

  await page.getByText('Сообщение, срок и порядок').click();
  await page.getByLabel('Сообщение', { exact: true }).fill('Проверьте реквизиты.');
  await page.getByLabel('Подписать до').fill('2099-01-15');
  await main(page, 'Подготовить файл');
  await expect(page.getByText('Файл готов.', { exact: false })).toBeVisible();

  await page.locator('.addressee', { hasText: 'А. С. Петрова' }).getByRole('button', { name: 'Письмо' }).click();
  const letter = await saved(page, () => page.getByRole('menuitem', { name: 'Сохранить письмо с вложением' }).click());
  expect(letter.name).toBe('Договор поставки № 18 — на подпись, А. С. Петрова.eml');
  const head = letter.bytes.toString().split('\r\n\r\n')[0].replaceAll('\r\n ', ' ');
  expect(head).toMatch(/^X-Unsent: 1\r$/m);
  expect(head).toMatch(/^To: .*<anna@example\.com>\r$/m);

  // Первый подписывает здесь же
  await page.getByRole('button', { name: 'Подписать на этом устройстве' }).click();
  await expect(page.getByText('Срок до 15 января 2099.')).toBeVisible();
  await expect(page.getByText('Проверьте реквизиты.')).toBeVisible();
  await page.getByRole('radio', { name: 'А. С. Петрова' }).click();
  await main(page, 'Дальше');
  await expect(page.getByText('Выберите картинку или создайте её здесь же.')).toBeVisible();
  await page.getByRole('button', { name: 'Создать подпись' }).click();
  await page.locator('dialog[open] .seg label', { hasText: 'Написать шрифтом' }).click();
  await page.locator('dialog[open]').getByLabel('Имя').fill('Петрова');
  await page.getByRole('button', { name: 'Сохранить подпись' }).click();
  await expect(page.locator('.spot-box.done')).toHaveCount(1);
  await main(page, 'Подписать');
  await expect(page.getByText('ещё не подписали: М. Ю. Орлов')).toBeVisible();

  // Второй за тем же компьютером: спрашивать, кто он, уже незачем, дата вписана
  await page.getByRole('button', { name: 'Следующий подпишет на этом устройстве' }).click();
  await expect(page.locator('.whoami')).toHaveCount(0);
  await expect(page.locator('.spot-box.done')).toHaveCount(1);
  await main(page, 'Дальше');
  await page.locator('.spot-set .asset').first().click();
  await main(page, 'Подписать');
  await expect(page.getByText('Подписали все.', { exact: false })).toBeVisible();
  const done = await saved(page, () => main(page, 'Сохранить файл'));
  expect(done.name).toBe('Договор поставки № 18 — подписан.pdf');
  const text = await textOf(page, done.bytes);
  expect(text).toHaveLength(3);
  expect(text[2]).toMatch(/Лист подписания[\s\S]*А\. С\. Петрова[\s\S]*anna@example\.com[\s\S]*М\. Ю\. Орлов/);
});

test('вернувшиеся копии: стол зовёт собрать их, подписи сходятся в одном файле', async ({ page }) => {
  allow(45);
  await page.goto('/app.html');
  await page.evaluate(async (h) => (await import(h)).deskSamples('signed-a'), HARNESS);
  // Одна копия: ждём второго подписанта
  await expect(page.getByText('ждут подписи: Пётр', { exact: false })).toBeVisible();
  await page.evaluate(async (h) => (await import(h)).deskSamples('signed-b'), HARNESS);
  await expect(page.getByText('Подписанных копий', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Собрать подписи' }).click();
  await expect(page.getByRole('heading', { name: 'Собрать подписи' })).toBeVisible();
  await main(page, 'Собрать: 2 файла');
  await expect(page.locator('.bench').getByText('подписали все: Анна Петрова, Пётр')).toBeVisible();
});

test('в файле без запроса зовёт в редактор, повторный запрос не ставит поверх старого', async ({ page }) => {
  await page.goto('/app.html');
  await page.evaluate(async (h) => (await import(h)).deskSamples('pdf'), HARNESS);
  await page.goto('/app.html#/t/sign-request');
  await expect(page.getByText('нет запроса на подпись', { exact: false })).toBeVisible();
  await page.evaluate(async (h) => (await import(h)).deskSamples('ask'), HARNESS);
  await page.goto('/app.html#/t/ask-signatures');
  await page.locator('.strip .fsheet-hit').last().click();
  await expect(page.getByText('места для подписи уже отмечены', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Открыть запрос' }).click();
  await expect(page.getByText('Анна просит подписать', { exact: false })).toBeVisible();
});
