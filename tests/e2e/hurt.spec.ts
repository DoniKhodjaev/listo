import { expect, test, type Locator, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { allow, plainPicker, within } from './bench';

const H = '/tests/e2e/harness.ts';
const open = async (page: Page) => {
  await plainPicker(page);
  await page.goto('/app.html');
  await expect(page.getByRole('button', { name: 'Выбрать файлы' }).first()).toBeVisible();
};

test('повреждённый PDF чинится прямо на столе и дальше работает как обычный', async ({ page }) => {
  await open(page);
  await page.evaluate(async (h) => (await import(h)).deskHurt(), H);
  await expect(page.locator('.toast')).toContainText('«Потерянный.pdf» был повреждён, теперь починен', within(15));
  await expect(page.locator('.toast')).toContainText('Файл на диске не изменился');
  await expect.poll(() => page.evaluate(async (h) => (await (await import(h)).desk()).useDesk.getState().files.map((f: { pages?: number; broken?: string }) => [f.pages, f.broken])[0], H)).toEqual([2, undefined]);
  // От оборванной картинки на столе видна уцелевшая часть
  await expect(page.locator('.fsheet').filter({ hasText: 'Обрывок.png' }).locator('img')).toBeVisible();
  await page.evaluate(() => { location.hash = '/t/rotate'; });
  await page.locator('.bench-do .btn').click();
  await expect(page.locator('.results h2')).toContainText('Готово', within(15));
});

// Телефону под нагрузкой не хватает памяти: вместо картинки он отдаёт пустоту или забывает уже готовую
for (const [what, empty, lost, drawn] of [['не отдал с первого раза', 1, 0, true], ['потерял', 0, 1, true], ['не отдаёт совсем', 1e3, 0, false], ['теряет каждый раз', 0, 1e3, false]] as const) {
  test(`картинку страницы браузер ${what}: битой её никто не увидит`, async ({ page }) => {
    await page.addInitScript((left) => {
      const make = URL.createObjectURL.bind(URL);
      const can = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (ok, ...rest) { if (left.empty-- > 0) ok(null); else can.call(this, ok, ...rest); };
      URL.createObjectURL = (x) => {
        const url = make(x);
        if (x instanceof Blob && x.type.startsWith('image/') && left.lost-- > 0) URL.revokeObjectURL(url);
        return url;
      };
    }, { empty, lost });
    await open(page);
    await page.evaluate(async (h) => (await import(h)).deskSamples('pdf'), H);
    const fine = async (sheet: Locator) => {
      if (drawn) await expect.poll(() => sheet.locator('img').evaluateAll((all: HTMLImageElement[]) => all.map((x) => x.complete && x.naturalWidth > 0)), within(15)).toEqual([true]);
      else await expect(sheet.locator('.blank')).toHaveText('PDF', within(15));
    };
    await fine(page.locator('.desk .fsheet'));
    await expect(page.locator('.desk .fmeta')).toContainText('стр');
    await page.evaluate(() => { location.hash = '/t/rotate'; });
    await page.locator('.bench-do .btn').click();
    await fine(page.locator('.results .fsheet'));
  });
}

test('раздел, который не загрузился, не гасит остальную программу', async ({ page }) => {
  await page.route('**/screens/Settings*', (r) => r.abort());
  await open(page);
  await page.evaluate(() => { location.hash = '/settings'; });
  await expect(page.getByRole('heading', { name: 'Раздел не открылся' })).toBeVisible();
  await page.getByRole('button', { name: 'Вернуться к столу' }).click();
  await expect(page.getByRole('button', { name: 'Выбрать файлы' }).first()).toBeVisible();
  await page.unroute('**/screens/Settings*');
  await page.evaluate(() => { location.hash = '/settings'; });
  await expect(page.getByRole('button', { name: 'Обновить страницу' })).toBeVisible();
  await page.getByRole('button', { name: 'Обновить страницу' }).click();
  await expect(page.getByRole('heading', { name: 'Настройки' })).toBeVisible();
});

test('архив с файлами раскрывается на столе', async ({ page }) => {
  await open(page);
  const zip = zipSync({ 'Акты/Первый.txt': strToU8('Первый акт'), 'Акты/Второй.md': strToU8('# Второй акт'), '__MACOSX/._Первый.txt': strToU8('x') });
  const [box] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Выбрать файлы' }).first().click()]);
  await box.setFiles({ name: 'Акты.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await expect(page.locator('.toast')).toContainText('«Акты.zip» это архив');
  await page.getByRole('button', { name: 'Распаковать' }).click();
  await expect(page.locator('.fsheet .fname')).toHaveText(['Акты.zip', 'Второй.md', 'Первый.txt']);
  await expect(page.locator('.toast').filter({ hasText: 'достали файлов: 2' })).toBeVisible();
});

test('о потерянной части файла сказано в любом результате', async ({ page }) => {
  allow(45);
  await open(page);
  const w = await page.evaluate(async (h) => (await import(h)).warnings(), H);
  const lost = 'картинка повреждена, часть её пропала: 2.png';
  expect(w).toEqual({ alone: lost, any: lost, merge: `«Комикс.cbz»: ${lost}`, healthy: undefined, chain: lost, joined: `«Комикс.cbz»: ${lost}` });
});
