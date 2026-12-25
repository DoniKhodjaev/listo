import { expect, test, type Page } from '@playwright/test';
import { allow, start } from './bench';

/**
 * Если настроек больше, чем помещается по высоте, панель прокручивается.
 * Сами строки при этом не должны сжиматься и налезать друг на друга.
 */
const LOW = { width: 1366, height: 650 };
const PHONE = { width: 390, height: 844 };

/** Строки панелей и окон, из которых содержимое вылезло наружу */
const squashed = (page: Page) => page.evaluate(() => {
  const inFlow = (e: Element) => !['absolute', 'fixed'].includes(getComputedStyle(e).position);
  const out: string[] = [];
  for (const el of document.querySelectorAll('.bench-fields *, .insp *, .modal-body *')) {
    const box = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    if (!box.height || s.display === 'inline' || s.overflowY !== 'visible' || !inFlow(el) || el.closest('svg')) continue;
    // У свёрнутого раздела содержимое есть, но его не видно
    const kids = [...el.children].filter((c) => inFlow(c) && c.checkVisibility()).map((c) => c.getBoundingClientRect()).filter((r) => r.height);
    const over = Math.max(0, ...kids.flatMap((r) => [r.bottom - box.bottom, box.top - r.top]));
    if (over > 1.5) out.push(`${el.className || el.tagName} «${el.textContent!.trim().slice(0, 40)}» на ${Math.round(over)}`);
  }
  return out;
});

for (const locale of ['ru-RU', 'en-US']) {
  test.describe(locale, () => {
    test.use({ locale, viewport: LOW });
    test('в невысоком окне настройки инструментов не налезают друг на друга', async ({ page }) => {
      allow(40);
      await page.goto('/app.html#/sample');
      await expect(page.locator('.fsheet')).toHaveCount(1);
      const ids: string[] = await page.evaluate(async () => (await import('/src/tools/registry.ts' as string)).TOOLS.map((t: { id: string }) => t.id));
      expect(ids.length).toBeGreaterThan(90);
      for (const id of ids) {
        await page.evaluate((h) => { location.hash = h; }, `#/t/${id}`);
        await page.waitForTimeout(90);
        expect.soft(await squashed(page), id).toEqual([]);
      }
    });
  });
}

test('в невысоком окне и на телефоне не налезают друг на друга настройки редактора', async ({ page }) => {
  allow(60);
  const e = await start(page, 'pdf');
  await page.evaluate(() => window.H.stampAsset());
  const look = async (what: string) => {
    for (const size of [LOW, PHONE]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(120);
      expect.soft(await squashed(page), `${what}, ${size.width}×${size.height}`).toEqual([]);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const tools = page.locator('.ed-tools button');
  for (let i = 0; i < (await tools.count()); i++) {
    const name = (await tools.nth(i).getAttribute('aria-label')) ?? (await tools.nth(i).innerText());
    if (!(await tools.nth(i).isEnabled())) continue;
    await tools.nth(i).click();
    await look(name);
  }
  await e.tool('Печать');
  await page.locator('.insp .asset').click();
  await e.click(0, 356.5, 616.5);
  await expect(page.locator('.blends button')).toHaveCount(16);
  await look('выбранная печать');
});

test('окна прокручиваются, а страницы в просмотре результата не сплющиваются', async ({ page }) => {
  await page.setViewportSize(LOW);
  await page.goto('/app.html#/library');
  for (const name of ['Создать подпись', 'Создать печать']) {
    await page.getByRole('button', { name }).first().click();
    await expect(page.locator('.modal-body')).toBeVisible();
    for (const size of [LOW, PHONE, { width: 740, height: 360 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(120);
      expect.soft(await squashed(page), `${name}, ${size.width}×${size.height}`).toEqual([]);
    }
    await page.setViewportSize(LOW);
    await page.keyboard.press('Escape');
  }
  await page.goto('/app.html#/sample');
  await expect(page.locator('.fsheet')).toHaveCount(1);
  await page.goto('/app.html#/t/rotate');
  await page.locator('.bench-do .btn').click();
  await page.locator('.results .fsheet-hit').first().click();
  await expect(page.locator('.view-pages .sheet')).toHaveCount(2);
  const off = await page.locator('.view-pages .sheet').evaluateAll((all) => all.map((s) => {
    const [w, h] = getComputedStyle(s).aspectRatio.split('/').map(Number);
    return Math.abs((s as HTMLElement).offsetWidth / (s as HTMLElement).offsetHeight - w / h);
  }));
  expect(Math.max(...off)).toBeLessThan(0.02);
});
