import { expect, test, type Page } from '@playwright/test';

const HARNESS = '/tests/e2e/harness.ts';

async function board(page: Page, ...kinds: string[]) {
  await page.goto('/app.html');
  await page.evaluate(async ([h, k]) => (await import(h as string)).deskSamples(...(k as string[])), [HARNESS, kinds]);
  await page.evaluate(() => { location.hash = '/pages'; });
  await expect(page.locator('[data-stack]')).toHaveCount(kinds.length);
  await expect(page.locator('.leaf canvas').first()).toBeVisible();
}

const leaves = (page: Page, stack: number) => page.locator('[data-stack]').nth(stack).locator('[data-leaf]');

async function drag(page: Page, from: ReturnType<typeof leaves>, to: { x: number; y: number }) {
  const a = (await from.locator('.leaf-hit').boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await expect(page.locator('.ghost')).toBeVisible();
  await page.mouse.up();
}

const sizes = (page: Page) => page.evaluate(async (h) => (await import(h)).deskPages(), HARNESS);

test('лист переезжает из одного документа в другой, отмена возвращает его', async ({ page }) => {
  await board(page, 'pdf', 'form');
  const second = (await leaves(page, 1).nth(1).boundingBox())!;
  await drag(page, leaves(page, 0).nth(0), { x: second.x + 8, y: second.y + second.height / 2 });
  await expect(leaves(page, 0)).toHaveCount(1);
  await expect(leaves(page, 1)).toHaveCount(3);
  await page.keyboard.press('Control+z');
  await expect(leaves(page, 0)).toHaveCount(2);
  await page.keyboard.press('Control+y');
  await page.getByRole('button', { name: 'Обновить на столе' }).click();
  await expect.poll(() => sizes(page)).toEqual({ 'Договор.pdf': 1, 'Анкета.pdf': 3 });
});

test('под рукой едет сам лист, а не пустая бумага', async ({ page }) => {
  await board(page, 'pdf', 'form');
  const held = () => page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('.ghost canvas');
    if (!c?.width) return null;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let ink = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && d[i] < 200) ink++;
    const r = c.getBoundingClientRect();
    return { tall: r.height > r.width, ink: ink > 100, count: document.querySelector('.ghost b')!.textContent };
  });
  const pull = async () => {
    const r = (await leaves(page, 0).nth(0).locator('.sheet').boundingBox())!;
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await page.mouse.down();
    await page.mouse.move(r.x + r.width / 2 + 60, r.y + r.height / 2 + 40, { steps: 4 });
  };
  await pull();
  await expect.poll(held).toEqual({ tall: true, ink: true, count: '1' });
  await expect(leaves(page, 0).nth(0)).toHaveClass(/ghosted/);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  // Повёрнутый лист и под рукой лежит набок
  await page.keyboard.press(']');
  await pull();
  await expect.poll(held).toEqual({ tall: false, ink: true, count: '1' });
  await page.mouse.up();
});

test('листы собираются в новый документ, поворот и удаление попадают в файл', async ({ page }) => {
  await board(page, 'long');
  await leaves(page, 0).nth(1).locator('.leaf-hit').click();
  await leaves(page, 0).nth(3).locator('.leaf-hit').click({ modifiers: ['Shift'] });
  await expect(page.locator('.float-bar')).toContainText('Выбрано: 3');
  await page.keyboard.press(']');
  await page.locator('.float-bar').getByRole('button', { name: 'Вынести в новый документ' }).click();
  await expect(page.locator('[data-stack]')).toHaveCount(2);
  await expect(leaves(page, 1)).toHaveCount(3);
  await leaves(page, 0).nth(0).locator('.leaf-hit').click();
  await page.keyboard.press('Delete');
  await page.getByRole('button', { name: 'Обновить на столе' }).click();
  await expect.poll(() => sizes(page)).toEqual({ 'Три договора.pdf': 2, 'Три договора, часть.pdf': 3 });
  const wide = await page.evaluate(async (h) => (await import(h)).deskSizes('Три договора, часть.pdf'), HARNESS);
  for (const s of wide) expect(s.width).toBeGreaterThan(s.height);
});
