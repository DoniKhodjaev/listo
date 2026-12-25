import { expect, test, type Page } from '@playwright/test';
import { allow } from './bench';

const HARNESS = '/tests/e2e/harness.ts';

test('после остановки распознавание не доделывает страницы из очереди', async ({ page }) => {
  allow(45);
  let born = 0;
  page.on('worker', (w) => { if (w.url().includes('ocr-worker')) born++; });
  await page.goto('/app.html');
  await page.evaluate(async (h) => (await import(h)).deskSamples('long'), HARNESS);
  await page.evaluate(() => { location.hash = '/t/ocr'; });
  await page.getByLabel('Заменить имеющийся текст').check();
  await page.locator('.bench-do .btn').click();
  await expect(page.getByRole('heading', { name: /Распознано страниц: [1-3] из/ })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Остановить' }).click();
  await expect(page.getByRole('button', { name: 'Остановить' })).toBeHidden({ timeout: 1000 });
  const before = born;
  // Свободные распознаватели минуту ждут следующего задания, но ни один больше не читает
  const busy = () => page.evaluate(async (h) => (await import(h)).busyReaders(), '/src/services/ocr.ts');
  await expect.poll(busy).toBe(0);
  await page.waitForTimeout(1500);
  expect(born).toBe(before);
  expect(await busy()).toBe(0);
});

test('два файла на разных языках распознаются одновременно и не путают словари', async ({ page }) => {
  allow(60);
  await page.goto('/app.html');
  const pages: string[][] = await page.evaluate(async (h) => {
    const { readTwo } = await import(h);
    return readTwo(['rus'], ['eng']);
  }, HARNESS);
  expect(pages[0].length).toBeGreaterThan(4);
  // Русский словарь находит русские буквы на каждой странице, английский не знает ни одной
  const russian = (s: string) => (s.match(/[а-яё]/gi) ?? []).length;
  for (const [i, s] of pages[0].entries()) expect.soft(russian(s), `страница ${i + 1}`).toBeGreaterThan(200);
  for (const [i, s] of pages[1].entries()) expect.soft(russian(s), `страница ${i + 1}`).toBe(0);
});

test('«Заменить имеющийся текст» не удваивает слова обычного документа', async ({ page }) => {
  allow(45);
  await page.goto('/app.html');
  await page.evaluate(async (h) => (await import(h)).deskSamples('pdf'), HARNESS);
  await page.evaluate(() => { location.hash = '/t/ocr'; });
  await page.getByLabel('Заменить имеющийся текст').check();
  await page.locator('.bench-do .btn').click();
  await expect(page.locator('.results')).toContainText('Распознано: 2 страницы', { timeout: 40_000 });
  await page.getByRole('button', { name: 'На стол' }).click();
  const texts: Record<string, string> = await page.evaluate(async (h) => (await import(h)).deskTexts(), HARNESS);
  const [was, now] = ['Договор.pdf', 'Договор с текстом.pdf'].map((n) => texts[n].match(/[а-яё]{4,}/gi)!.length);
  expect(was).toBeGreaterThan(150);
  expect(now / was).toBeGreaterThan(0.98);
  expect(now / was).toBeLessThan(1.05);
});

/** Таблица на столе, инструмент открыт, кнопка нажата */
async function toPdf(page: Page) {
  await page.goto('/app.html');
  await page.evaluate(async (h) => (await import(h)).deskSamples('xlsx'), HARNESS);
  await page.evaluate(() => { location.hash = '/t/office-to-pdf'; });
  await page.locator('.bench-do .btn').click();
}

test('загрузку LibreOffice можно остановить и начать снова', async ({ page }) => {
  allow(45);
  let gone = 0;
  page.on('requestfailed', (r) => { if (r.url().includes('soffice.wasm.gz')) gone++; });
  await page.route('**/soffice.wasm.gz', () => {});
  await toPdf(page);
  await expect(page.getByRole('heading', { name: /LibreOffice/ })).toBeVisible();
  await page.getByRole('button', { name: 'Остановить' }).click();
  await expect(page.locator('.bench-do .btn')).toBeEnabled({ timeout: 1000 });
  await expect.poll(() => gone).toBe(1);
  await page.unroute('**/soffice.wasm.gz');
  await page.locator('.bench-do .btn').click();
  await expect(page.locator('.results h2')).toContainText('Готово', { timeout: 30_000 });
});

test('когда LibreOffice не загрузился или не запустился, виноватым назван не файл', async ({ page }) => {
  allow(45);
  await page.route('**/soffice.data.gz', (r) => r.abort());
  await toPdf(page);
  await expect(page.locator('.toast')).toContainText('Проверьте интернет', { timeout: 15_000 });
  await page.unroute('**/soffice.data.gz');
  await page.route('**/office-worker.js', (r) => r.fulfill({ contentType: 'text/javascript', headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' }, body: 'throw new Error("нет")' }));
  await toPdf(page);
  await expect(page.locator('.toast')).toContainText('LibreOffice не запустился', { timeout: 15_000 });
});
