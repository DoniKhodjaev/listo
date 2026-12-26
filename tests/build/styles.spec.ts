import { expect, test } from '@playwright/test';
import { host } from './static';

// В готовой сборке стили общих деталей однажды встали после стилей программы и перебили их. При разработке порядок другой, и видно это только здесь
test('на телефоне окно занимает всю ширину, а сообщение не ложится на меню', async ({ page }) => {
  const site = await host();
  await page.addInitScript(() => sessionStorage.setItem('listo.isolated', '1'));
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto(`${site.url}app.html#/sample`);
  await expect(page.locator('.fsheet')).toBeVisible();
  await page.getByRole('button', { name: 'Найти инструмент' }).click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  // Окно выезжает снизу: ширину и место смотрим, когда оно доехало
  await expect.poll(async () => { const b = (await page.locator('dialog[open]').boundingBox())!; return [b.x, b.width, Math.round(b.y + b.height)]; }).toEqual([0, 390, 760]);
  await page.keyboard.press('Escape');
  await page.goto(`${site.url}app.html#/t/rotate`);
  await page.locator('.bench-do .btn.main').click();
  await page.getByRole('button', { name: 'На стол' }).click();
  const menu = (await page.locator('.nav').boundingBox())!;
  await expect.poll(async () => { const b = (await page.locator('.toast').first().boundingBox())!; return b.y + b.height; }).toBeLessThanOrEqual(menu.y);
  await site.stop();
});
