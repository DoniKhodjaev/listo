import { expect, test, type Page } from '@playwright/test';
import { allow } from './bench';
import { packs } from './packs';

/**
 * Программа не по-русски: ни на одном экране и ни в одном результате не должно остаться русских букв,
 * а на остальных языках и английских фраз. Сами документы в проверках русские, поэтому страницы и имена файлов не в счёт.
 */
const HARNESS = '/tests/e2e/harness.ts';
const SPOKEN = [['en-US', 'Everything for PDF', 4], ['de-DE', 'Alles für PDF', 2], ['es-ES', 'Todo para PDF', 2], ['fr-FR', 'Tout pour le PDF', 2], ['pt-BR', 'Tudo para PDF', 2]] as const;

/** Русский текст, невидимые подписи, забытые подстановки и фразы из английского словаря, у которых есть свой перевод */
const leftovers = (page: Page, lang: string) => page.evaluate(async (lang) => {
  const bad = /[а-яё]|\{\d\}|\|\|/i;
  const [en, mine] = await Promise.all(['en', lang].map(async (l) => Object.values(await import(`/src/i18n/${l}.ts`))[0] as Record<string, string>));
  const english = new Set(Object.keys(en).filter((k) => / /.test(en[k]) && en[k] !== mine[k]).map((k) => en[k]));
  const out = new Set<string>();
  const own = [...document.querySelectorAll('[data-name], .fsheet-name, .ed-tab')].map((e) => e.textContent ?? '');
  // Название языка пишут на нём самом
  const add = (where: string, s: string) => { if (s.trim() !== 'Русский' && (bad.test(s) || english.has(s.trim())) && !own.some((n) => n.includes(s.trim()))) out.add(`${where}: ${s.trim().slice(0, 90)}`); };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!n.parentElement!.closest('script, style, noscript, svg, .sheet, .page')) add('текст', (n as Text).data);
  for (const e of document.querySelectorAll('*')) for (const a of ['aria-label', 'title', 'placeholder', 'alt', 'value']) if (e.hasAttribute(a) && !e.closest('noscript')) add(a, e.getAttribute(a)!);
  add('заголовок окна', document.title);
  return [...out];
}, lang);

for (const [locale, title, parts] of SPOKEN) {
  test.describe(locale, () => {
    test.use({ locale });
    for (let part = 0; part < parts; part++) {
      test(`на экранах нет чужих слов, часть ${part + 1} из ${parts}`, async ({ page }) => {
        allow(90);
        const lang = locale.slice(0, 2);
        await page.goto('/app.html');
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        const ids: string[] = await page.evaluate(async () => (await import('/src/tools/registry.ts' as string)).TOOLS.map((t: { id: string }) => t.id));
        const routes = ['', 'view', 'editor', 'pages', 'scenarios', 'scenarios/ready-scan', 'scenarios/ready-draft', 'library', 'settings', ...ids.map((id) => `t/${id}`)];
        for (const r of routes.filter((_, i) => i % parts === part)) {
          await page.evaluate((h) => { location.hash = `#/${h}`; }, r);
          await page.waitForTimeout(250);
          expect.soft(await leftovers(page, lang), r || 'начальный экран').toEqual([]);
          // По главной области программа чтения с экрана перескакивает через шапку
          expect.soft(await page.locator('main').count(), r || 'начальный экран').toBe(1);
        }
      });
    }
  });
}

test.describe('ответы инструментов', () => {
  test.use({ locale: 'en-US' });
  const PARTS = 4;
  for (let part = 0; part < PARTS; part++) {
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
});

test.describe('выбор языка', () => {
  test.use({ locale: 'en-US' });
  test('язык меняется в настройках сразу и запоминается, файлы на столе остаются', async ({ page }) => {
    await page.goto('/app.html#/sample');
    await expect(page.getByText('Supply Agreement No. 18').first()).toBeVisible();
    await page.goto('/app.html#/settings');
    const pick = page.getByRole('combobox', { name: /^(Language|Sprache|Язык)$/ });
    await expect(pick.locator('option')).toHaveText(['English', 'Deutsch', 'Español', 'Français', 'Português', 'Русский']);
    for (const [name, lang, title] of [['Deutsch', 'de', 'Einstellungen'], ['Русский', 'ru', 'Настройки']]) {
      await pick.selectOption(name);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    }
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Настройки');
    await page.getByRole('link', { name: 'Инструменты' }).click();
    await expect(page.getByText('Supply Agreement No. 18').first()).toBeVisible();
  });
});
