import { expect, test, type Page } from '@playwright/test';
import { allow, within } from './bench';

/** Инструменты для картинок: рамки, показ до и после, размеры готовых файлов */

const inPage = <T>(page: Page, fn: string, ...args: unknown[]): Promise<T> => page.evaluate(async ([f, a]) => (await import('/tests/e2e/harness.ts' as string))[f as string](...(a as unknown[])), [fn, args] as const);
const goto = (page: Page, path: string) => page.evaluate((p) => { location.hash = p; }, path);

async function drag(page: Page, from: [number, number], to: [number, number]) {
  const b = (await page.locator('.area').boundingBox())!;
  const at = ([x, y]: [number, number]) => [b.x + b.width * x, b.y + b.height * y] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]), { steps: 3 });
  await page.mouse.move(...at(to), { steps: 3 });
  await page.mouse.up();
}
const near = (a: number[], b: number[], by = 12) => a.every((v, i) => Math.abs(v - b[i]) <= by);
const BLUE = [0, 113, 227, 255];
const ORANGE = [255, 149, 0, 255];
const GREEN = [52, 199, 89, 255];

test('миниатюры: снимок с телефона стоит прямо, TIFF виден', async ({ page }) => {
  await page.goto('/app.html');
  await inPage(page, 'deskPictures');
  for (const [name, ratio] of [['Телефон.jpg', 4 / 3], ['Скан.tif', 3 / 4]] as const) {
    await expect.poll(async () => (await inPage<{ ratio: number } | null>(page, 'thumbLook', name))?.ratio ?? 0).toBeCloseTo(ratio, 1);
    const seen = await inPage<{ width: number; height: number; colors: number[][] }>(page, 'thumbLook', name, [0.2, 0.3], [0.8, 0.3], [0.5, 0.9]);
    expect(seen.width / seen.height, name).toBeCloseTo(ratio, 1);
    expect(near(seen.colors[0], BLUE) && near(seen.colors[1], ORANGE) && near(seen.colors[2], GREEN), `${name}: ${seen.colors.join(' | ')}`).toBe(true);
  }
});

test('обрезка: рамка первой картинки общая, у другой своя, форма у всех одинаковая', async ({ page }) => {
  await page.goto('/app.html');
  await inPage(page, 'deskPictures');
  await goto(page, '/t/image-crop');
  await page.getByLabel('Форма').selectOption({ label: 'Квадрат' });
  const facts = page.locator('.pv-bar .num');
  await expect(facts).toHaveText('336 × 336');
  // Высокая сначала берёт рамку первой картинки, потом получает собственную
  await page.getByRole('button', { name: /Высокая\.png/ }).click();
  await expect(page.locator('.area')).toBeVisible();
  await drag(page, [0.05, 0.7], [0.55, 0.95]);
  await expect(facts).toHaveText('200 × 200');
  await page.getByRole('button', { name: /Широкая\.png/ }).click();
  await expect(facts).toHaveText('336 × 336');
  await page.getByRole('button', { name: 'Обрезать: 4 файла' }).click();
  await expect(page.locator('.results h2')).toBeVisible();
  await page.locator('.results').getByRole('button', { name: 'Заменить исходные' }).click();
  const wide = await inPage<{ width: number; height: number }>(page, 'deskLook', 'Широкая.png');
  const tall = await inPage<{ width: number; height: number; colors: number[][] }>(page, 'deskLook', 'Высокая.png', [0.5, 0.9]);
  const phone = await inPage<{ width: number; height: number }>(page, 'deskLook', 'Телефон.jpg');
  expect([wide.width, wide.height]).toEqual([336, 336]);
  expect([tall.width, tall.height]).toEqual([200, 200]);
  expect(near(tall.colors[0], GREEN)).toBe(true);
  expect(phone.width).toBe(phone.height);
});

test('скрыть: рамки ставятся, двигаются и убираются, в файле на их месте сплошной цвет', async ({ page }) => {
  await page.goto('/app.html');
  await inPage(page, 'deskPictures');
  await goto(page, '/t/image-hide');
  await expect(page.locator('.pv-bar')).toContainText('Обведите то, что нужно скрыть');
  await drag(page, [0.1, 0.1], [0.3, 0.4]);
  await drag(page, [0.6, 0.1], [0.8, 0.4]);
  await expect(page.locator('.pv-bar')).toContainText('Рамок: 2');
  await page.keyboard.press('Delete');
  await page.locator('.area-box').first().focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('.pv-bar')).toContainText('Обведите');
  await drag(page, [0.1, 0.1], [0.3, 0.4]);
  // Подвинуть вправо на десятую часть картинки
  await drag(page, [0.2, 0.2], [0.3, 0.2]);
  await expect(page.locator('.pv-bar')).toContainText('Рамок: 1');
  await page.getByRole('button', { name: 'Скрыть: 4 файла' }).click();
  await expect(page.locator('.results h2')).toBeVisible();
  // У остальных рамок нет: об этом сказано, а не отдано нетронутое под видом готового
  await expect(page.locator('.results')).toContainText('Обведите на картинке то, что нужно скрыть');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.results').getByRole('button', { name: /^Скачать|^Сохранить/ }).first().click()]);
  const bytes = await (await import('node:fs/promises')).readFile(await download.path());
  const seen = await page.evaluate(async ([list]) => (await import('/tests/e2e/harness.ts' as string)).look(new Uint8Array(list), [0.12, 0.2], [0.22, 0.2], [0.39, 0.39], [0.42, 0.39]), [[...bytes]] as const) as { colors: number[][] };
  expect(seen.colors.map((c) => (near(c, [0, 0, 0, 255], 2) ? 'скрыто' : 'видно'))).toEqual(['видно', 'скрыто', 'скрыто', 'видно']);
});

test('рамка доходит до места, где отпустили кнопку, как бы быстро её ни обвели', async ({ page }) => {
  await page.goto('/app.html');
  await inPage(page, 'deskPictures');
  await goto(page, '/t/image-hide');
  await expect(page.locator('.area')).toBeVisible();
  // Все движения приходят разом: между ними страница ничего не успевает нарисовать
  await page.locator('.area').evaluate((el) => {
    el.setPointerCapture = () => {};
    const r = el.getBoundingClientRect();
    const send = (type: string, x: number, y: number) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: r.x + r.width * x, clientY: r.y + r.height * y }));
    send('pointerdown', 0.2, 0.2);
    send('pointermove', 0.4, 0.3);
    send('pointerup', 0.6, 0.7);
  });
  const share = () => page.locator('.area').evaluate((el) => {
    const [a, b] = [el, el.querySelector('.area-box')!].map((x) => x.getBoundingClientRect());
    return [(b.x - a.x) / a.width, (b.y - a.y) / a.height, b.width / a.width, b.height / a.height].map((x) => Math.round(x * 100) / 100);
  });
  await expect(page.locator('.area-box')).toHaveCount(1);
  expect(await share()).toEqual([0.2, 0.2, 0.4, 0.5]);
});

test('сжатие показывает размер до и после, укладывается в заданный и открывает точку в точку', async ({ page }) => {
  allow(40);
  await page.goto('/app.html');
  await inPage(page, 'deskSamples', 'pano');
  await goto(page, '/t/image-compress');
  const facts = page.locator('.pv-bar .num');
  await expect(facts).toContainText(/4000 × 360, .+ КБ, меньше на \d+%/, within(15));
  await page.getByRole('radio', { name: 'Было' }).check();
  await expect(facts).not.toContainText('меньше');
  await page.getByRole('radio', { name: 'Станет' }).check();
  await page.getByRole('button', { name: 'Показать точка в точку' }).click();
  await expect.poll(() => page.locator('.pv-page').evaluate((e) => e.scrollWidth)).toBe(4000);
  await page.getByRole('button', { name: 'Показать точка в точку' }).click();
  await expect.poll(() => page.locator('.pv-page').evaluate((e) => e.scrollWidth)).toBeLessThan(1500);

  await page.getByRole('radio', { name: 'Под нужный размер' }).check();
  await page.getByLabel('Файл не больше').fill('90');
  await page.getByRole('button', { name: 'Сжать', exact: true }).click();
  await expect(page.locator('.results h2')).toBeVisible(within(20));
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.results').getByRole('button', { name: /^Скачать|^Сохранить/ }).first().click()]);
  const bytes = await (await import('node:fs/promises')).readFile(await download.path());
  expect(bytes.length).toBeLessThanOrEqual(90 * 1024);
  expect(bytes.length).toBeGreaterThan(40 * 1024);
  expect(bytes.includes('CAM')).toBe(false);
  // Дальше картинка идёт в следующий инструмент
  await page.locator('.results').getByRole('button', { name: 'Продолжить в другом инструменте' }).click();
  await page.getByRole('menuitem', { name: 'Повернуть картинки' }).click();
  await expect(page.locator('.pv-bar')).toContainText('Станет');
});
