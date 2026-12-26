import { expect, test, type Page } from '@playwright/test';
import { within } from './bench';

const H = '/tests/e2e/harness.ts';
const open = async (page: Page) => {
  await page.goto('/app.html');
  await expect(page.getByRole('button', { name: 'Выбрать файлы' }).first()).toBeVisible();
};

test('документ рисуется, даже если движок успел его выгрузить', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(async (h) => (await import(h)).crowd(60), H)).toEqual({ drawn: 60, errors: [] });
});

test('один документ открыт один раз, сколько бы экранов его ни показывало', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(async (h) => (await import(h)).sharedView(), H)).toEqual({ same: true, alive: true, reopened: true });
});

test('из сотни файлов в работу попадают все', async ({ page }) => {
  await open(page);
  await page.evaluate(async (h) => (await import(h)).deskCrowd(100), H);
  await page.evaluate(() => { location.hash = '/t/page-numbers'; });
  await page.getByRole('button', { name: 'Пронумеровать: 100 файлов' }).click();
  await expect(page.locator('.results')).toContainText('Готово: 100 файлов', within(30));
  // Ни один не помечен испорченным и у каждого есть картинка
  await expect.poll(() => page.evaluate(async (h) => (await (await import(h)).desk()).useDesk.getState().files.filter((f: { thumb?: string; broken?: string }) => f.thumb && !f.broken).length, H), within(20)).toBe(100);
});

test('испорченный файл не пропадает молча', async ({ page }) => {
  await open(page);
  await page.evaluate(async (h) => (await import(h)).deskCrowd(2, true), H);
  await page.evaluate(() => { location.hash = '/t/rotate'; });
  await expect(page.getByText('«Обрывок.pdf» не открывается и останется как есть.')).toBeVisible();
  await expect(page.getByRole('button', { name: /: 2 файла$/ })).toBeEnabled();
  await page.getByRole('link', { name: 'Починить' }).click();
  await expect(page).toHaveURL(/#\/t\/repair$/);
  await expect(page.getByText('В работе 1 из 3')).toBeVisible();
});

test('файлы встают по имени: «Скан 2» раньше «Скана 10», и в том же порядке склеиваются', async ({ page }) => {
  await page.goto('/app.html');
  await page.evaluate(async () => {
    const h = await import('/tests/e2e/harness.ts' as string);
    const { addBytes } = await h.desk();
    const pdf = await h.sample('pdf');
    addBytes(['Скан 10.pdf', 'Скан 2.pdf', 'акт.pdf'].map((name) => ({ name, bytes: pdf.bytes })), true);
  });
  const names = () => page.locator('.fsheet .fname').allInnerTexts();
  await expect.poll(names).toEqual(['Скан 10.pdf', 'Скан 2.pdf', 'акт.pdf']);
  const sort = async (how: string) => {
    await page.getByRole('button', { name: 'Порядок файлов' }).click();
    await page.getByRole('menuitem', { name: how, exact: true }).click();
  };
  await sort('По имени');
  await expect.poll(names).toEqual(['акт.pdf', 'Скан 2.pdf', 'Скан 10.pdf']);
  await sort('По имени, с конца');
  await expect.poll(names).toEqual(['Скан 10.pdf', 'Скан 2.pdf', 'акт.pdf']);
  await sort('По имени');
  await page.evaluate(() => { location.hash = '/t/merge'; });
  await expect(page.locator('.fsheet .fname').first()).toHaveText('акт.pdf');
  await sort('Как добавлены');
  await expect.poll(names).toEqual(['Скан 10.pdf', 'Скан 2.pdf', 'акт.pdf']);
});

test('образец ложится на стол один, сколько раз ни нажми, а пока он готовится, это видно', async ({ page }) => {
  await page.goto('/app.html');
  const button = page.getByRole('button', { name: 'Взять образец' });
  await button.click({ trial: true });
  const busy = await button.evaluate(async (b: HTMLElement) => {
    b.click();
    b.click();
    await new Promise((ok) => setTimeout(ok, 30));
    return document.querySelector('.invite')?.getAttribute('aria-busy');
  });
  expect(busy).toBe('true');
  await expect(page.locator('.desk .fsheet img')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator('.desk .fsheet')).toHaveCount(1);
});

test('порядок файлов меняется и без перетаскивания: «Раньше» и «Позже» в меню файла', async ({ page }) => {
  await page.goto('/app.html');
  await page.evaluate(async () => {
    const h = await import('/tests/e2e/harness.ts' as string);
    const { addBytes } = await h.desk();
    const [pdf, photo] = [await h.sample('pdf'), await h.sample('image')];
    addBytes(['Первый.pdf', 'фото.png', 'Второй.pdf', 'Третий.pdf'].map((name) => ({ name, bytes: (name === 'фото.png' ? photo : pdf).bytes })), true);
  });
  const names = () => page.locator('.fsheet .fname').allInnerTexts();
  await expect.poll(names).toEqual(['Первый.pdf', 'фото.png', 'Второй.pdf', 'Третий.pdf']);
  const move = async (file: string, how: string) => {
    await page.getByRole('button', { name: `Действия с файлом ${file}` }).click();
    await page.getByRole('menuitem', { name: how, exact: true }).click();
  };
  await move('Третий.pdf', 'Раньше');
  await expect.poll(names).toEqual(['Первый.pdf', 'фото.png', 'Третий.pdf', 'Второй.pdf']);
  await move('Первый.pdf', 'Позже');
  await expect.poll(names).toEqual(['фото.png', 'Первый.pdf', 'Третий.pdf', 'Второй.pdf']);
  // Инструмент показывает не все файлы: «раньше» значит раньше соседа, которого видно
  await page.evaluate(() => { location.hash = '/t/compress'; });
  await expect.poll(names).toEqual(['Первый.pdf', 'Третий.pdf', 'Второй.pdf']);
  // В полоске меню есть у открытого листа
  await page.getByRole('button', { name: 'Второй.pdf', exact: true }).click();
  await move('Второй.pdf', 'Раньше');
  await move('Второй.pdf', 'Раньше');
  await expect.poll(names).toEqual(['Второй.pdf', 'Первый.pdf', 'Третий.pdf']);
  // Крайнему файлу двигаться некуда
  await page.getByRole('button', { name: 'Действия с файлом Второй.pdf' }).click();
  await expect(page.getByRole('menuitem', { name: 'Раньше', exact: true })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'Позже', exact: true })).toBeEnabled();
});
