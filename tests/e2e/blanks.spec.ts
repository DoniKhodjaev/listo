import { expect, test } from '@playwright/test';
import { allow } from './bench';

const HARNESS = '/tests/e2e/harness.ts';

test('бланк: места видны до запуска, поля правятся в редакторе и заполняются', async ({ page }) => {
  await page.goto('/app.html');
  const [id] = await page.evaluate(async (h) => (await import(h)).deskSamples('paper-form'), HARNESS);
  await page.goto('/app.html#/t/make-form');
  await expect(page.getByText('Найдено на странице: 10')).toBeVisible();
  await expect(page.locator('.place')).toHaveCount(10);

  // Выключили клетки — остались строки и квадратики
  await page.getByText('Клетки и рамки').click();
  await expect(page.locator('.place')).toHaveCount(8);
  await page.getByText('Клетки и рамки').click();

  await page.getByRole('button', { name: 'Проверить и поправить в редакторе' }).click();
  await expect(page.locator('.page .fld')).toHaveCount(10);
  // Одно Ctrl+Z убирает все поля разом, а кнопка на панели возвращает
  await page.keyboard.press('Control+z');
  await expect(page.locator('.page .fld')).toHaveCount(0);
  await page.getByRole('button', { name: 'На этой странице' }).click();
  await expect(page.locator('.page .fld')).toHaveCount(10);
  // Второй раз на те же места поля не встают
  await page.getByRole('button', { name: 'Во всём файле' }).click();
  await expect(page.getByText('Поставьте поля руками', { exact: false })).toBeVisible();
  await expect(page.locator('.page .fld')).toHaveCount(10);

  const out = await page.evaluate(async ([h, doc]) => (await import(h)).saved(doc), [HARNESS, id]);
  expect(out.ok).toBe(true);
  expect(out.fields.map((f: { name: string }) => f.name)).toEqual(expect.arrayContaining(['Число', 'Месяц', 'Год', 'Телефон', 'Фамилия, имя', 'Адрес', 'Дата', 'Подпись']));
});

test('бланк сканом: текст распознаётся сам, поля встают и на снимок', async ({ page }) => {
  allow(60);
  await page.goto('/app.html');
  const r = await page.evaluate(async (h) => (await import(h)).fillScan(), HARNESS);
  expect(r.ok).toBe(true);
  // На снимке слова прочитаны, а страница осталась той же картинкой
  expect(r.text).toContain('Телефон');
  expect(r.fields.length).toBeGreaterThanOrEqual(8);
  expect(r.fields.join(' ')).toMatch(/Телефон/);
  expect(r.fields.join(' ')).toMatch(/Подпись/);
});
