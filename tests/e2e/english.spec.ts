import { expect, test, type Page } from '@playwright/test';
import { allow } from './bench';
import { packs } from './packs';

/**
 * Программа на английском: ни на одном экране и ни в одном результате не должно остаться русских букв.
 * Сами документы в проверках русские, поэтому страницы и имена файлов не в счёт.
 */
test.use({ locale: 'en-US' });
const HARNESS = '/tests/e2e/harness.ts';
const PARTS = 4;

/** Русский текст, невидимые подписи и забытые подстановки на экране */
const leftovers = (page: Page) => page.evaluate(() => {
  const bad = /[а-яё]|\{\d\}|\|\|/i;
  const out = new Set<string>();
  const own = [...document.querySelectorAll('[data-name], .fsheet-name, .ed-tab')].map((e) => e.textContent ?? '');
  // Название языка пишут на нём самом
  const add = (where: string, s: string) => { if (s.trim() !== 'Русский' && bad.test(s) && !own.some((n) => n.includes(s.trim()))) out.add(`${where}: ${s.trim().slice(0, 90)}`); };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!n.parentElement!.closest('script, style, noscript, svg, .sheet, .page')) add('текст', (n as Text).data);
  for (const e of document.querySelectorAll('*')) for (const a of ['aria-label', 'title', 'placeholder', 'alt', 'value']) if (e.hasAttribute(a) && !e.closest('noscript')) add(a, e.getAttribute(a)!);
  add('заголовок окна', document.title);
  return [...out];
});

for (let part = 0; part < PARTS; part++) {
  test(`экраны без русских букв, часть ${part + 1} из ${PARTS}`, async ({ page }) => {
    allow(60);
    await page.goto('/app.html');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Everything for PDF');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    const ids: string[] = await page.evaluate(async () => (await import('/src/tools/registry.ts' as string)).TOOLS.map((t: { id: string }) => t.id));
    const routes = ['', 'editor', 'pages', 'scenarios', 'scenarios/ready-scan', 'scenarios/ready-draft', 'library', 'settings', ...ids.map((id) => `t/${id}`)];
    for (const r of routes.filter((_, i) => i % PARTS === part)) {
      await page.evaluate((h) => { location.hash = `#/${h}`; }, r);
      await page.waitForTimeout(250);
      expect.soft(await leftovers(page), r || 'начальный экран').toEqual([]);
      // По главной области программа чтения с экрана перескакивает через шапку
      expect.soft(await page.locator('main').count(), r || 'начальный экран').toBe(1);
    }
  });

  test(`инструменты отвечают по-английски, часть ${part + 1} из ${PARTS}`, async ({ page }) => {
    allow(90);
    await packs(page);
    await page.goto('/app.html');
    const ids: string[] = await page.evaluate(async (h) => (await import(h)).toolIds, HARNESS);
    for (const id of ids.filter((id) => !['ocr', 'office-to-pdf'].includes(id)).filter((_, i) => i % PARTS === part)) {
      const said: string[] = await page.evaluate(async ([h, id]) => (await import(h)).whatToolSays(id), [HARNESS, id]);
      expect.soft(said.filter((s) => /[а-яё]|\{\d\}|\|\|/i.test(s)), id).toEqual([]);
    }
  });
}

test('язык меняется в настройках сразу и запоминается, файлы на столе остаются', async ({ page }) => {
  await page.goto('/app.html#/sample');
  await expect(page.getByText('Supply Agreement No. 18').first()).toBeVisible();
  await page.goto('/app.html#/settings');
  await page.getByRole('radio', { name: 'Русский' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Настройки');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Настройки');
  await page.getByRole('link', { name: 'Инструменты' }).click();
  await expect(page.getByText('Supply Agreement No. 18').first()).toBeVisible();
});
