import { expect, test, type Page } from '@playwright/test';

const HARNESS = '/tests/e2e/harness.ts';

/** Поддельная Ollama: проверка не зависит от того, что стоит на компьютере */
async function ollama(page: Page, o: { models?: object[]; off?: boolean; reply?: string } = {}) {
  const asked: { model: string; messages: { role: string; content: string }[] }[] = [];
  await page.route('http://127.0.0.1:11434/**', async (r) => {
    if (o.off) return r.abort('connectionrefused');
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (r.request().url().endsWith('/api/tags')) return r.fulfill({ headers: cors, json: { models: o.models ?? [
      { name: 'tiny-coder:1b', size: 1e9 }, { name: 'qwen2.5:7b', size: 4.7e9 }, { name: 'huge:cloud', size: 300, remote_host: 'https://ollama.com' }, { name: 'nomic-embed-text', size: 3e8 },
    ] } });
    asked.push(r.request().postDataJSON());
    const words = (o.reply ?? 'Поставщик платит пеню 0,1% от стоимости товара за каждый день просрочки [p3].').split(/(?<= )/);
    return r.fulfill({ headers: { ...cors, 'Content-Type': 'application/x-ndjson' }, body: [...words.map((content) => JSON.stringify({ message: { content } })), JSON.stringify({ done: true })].join('\n') });
  });
  return asked;
}
const open = async (page: Page) => {
  await page.goto('/app.html#/sample');
  await expect(page.getByText('Договор поставки № 18').first()).toBeVisible();
  await page.goto('/app.html#/t/summary');
  await expect(page.locator('.hits .hit').first()).toBeVisible();
};
const tab = (page: Page, name: string) => page.getByRole('radio', { name, exact: true }).click();

test('главное отмечается на странице, по словам можно ходить, итог сохраняется в PDF', async ({ page }) => {
  await open(page);
  const hit = page.locator('.hits .hit', { hasText: 'Договор вступает в силу' });
  await hit.click();
  await expect(page.locator('.pv-bar .num')).toHaveText('2 из 2');
  await expect(page.locator('.sheet .mark').first()).toBeVisible();
  const before = await page.locator('.hits .hit').count();
  await tab(page, 'Коротко');
  expect(await page.locator('.hits .hit').count()).toBeLessThan(before);
  await tab(page, 'По разделам');
  await expect(page.locator('.hits h3', { hasText: 'Ответственность сторон' })).toBeVisible();
  const word = page.locator('.digest-words .token').first();
  await word.click();
  await expect(word).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.sheet .mark.now')).toHaveCount(1);
  await tab(page, 'Даты и суммы');
  await expect(page.locator('.hits mark', { hasText: '24 декабря 2026 г.' })).toBeVisible();
  await expect(page.locator('.hits mark', { hasText: 'десяти рабочих дней' })).toBeVisible();
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await page.getByRole('menuitem', { name: 'PDF' }).click();
  expect((await file).suggestedFilename()).toMatch(/кратко\.pdf$/);
});

test('модель отвечает на вопрос, ссылка ведёт на нужное место, документ уходит только на этот компьютер', async ({ page }) => {
  const asked = await ollama(page);
  await open(page);
  await tab(page, 'Спросить');
  // Модели из облака и для поиска в список не попадают, модель для кода стоит последней
  await expect(page.getByLabel('Модель').locator('option')).toHaveText(['qwen2.5:7b', 'tiny-coder:1b']);
  await page.getByLabel('Вопрос о документе').fill('Какая пеня за просрочку?');
  await page.keyboard.press('Enter');
  const ref = page.locator('.talk-a .pg');
  await expect(ref).toHaveText('стр. 1');
  await ref.click();
  await expect(page.locator('.pv-bar .num')).toHaveText('1 из 2');
  await expect(page.locator('.sheet .mark')).toHaveCount(2);
  expect(asked).toHaveLength(1);
  expect(asked[0].model).toBe('qwen2.5:7b');
  expect(asked[0].messages.at(-1)!.content).toContain('Поставщик уплачивает пеню');
  // Разговор переживает переход на другую вкладку
  await tab(page, 'Главное');
  await tab(page, 'Спросить');
  await expect(page.locator('.talk-q')).toHaveText('Какая пеня за просрочку?');
});

test('пересказ показывает списки и жирный текст, а HTML от модели остаётся текстом', async ({ page }) => {
  await ollama(page, { reply: 'Это **договор** поставки.\n\n- Поставщик передаёт бумагу [p1]\n- <img src=x onerror="document.title=1">\n' });
  await open(page);
  await tab(page, 'Спросить');
  await page.getByRole('button', { name: 'Пересказать' }).click();
  await expect(page.locator('.talk-a b')).toHaveText('договор');
  await expect(page.locator('.talk-a li')).toHaveCount(2);
  await expect(page.locator('.talk-a img')).toHaveCount(0);
  await expect(page.locator('.talk-a')).toContainText('<img src=x');
});

test('без Ollama сказано, что сделать, и подключение проверяется ещё раз', async ({ page }) => {
  const o = { off: true };
  await ollama(page, o);
  await open(page);
  await tab(page, 'Спросить');
  await expect(page.getByText(/Ollama не отвечает/)).toBeVisible();
  await expect(page.getByText('ollama pull qwen2.5:7b')).toBeVisible();
  o.off = false;
  await page.getByRole('button', { name: 'Проверить ещё раз' }).click();
  await expect(page.getByLabel('Вопрос о документе')).toBeVisible();
});

test('скан без текста предлагает распознать', async ({ page }) => {
  await page.goto('/app.html');
  await page.evaluate(async (h) => { await (await import(h)).deskSamples('scan'); location.hash = '#/t/summary'; }, HARNESS);
  await page.getByRole('button', { name: 'Распознать', exact: true }).click();
  await expect(page).toHaveURL(/#\/t\/ocr/);
});
