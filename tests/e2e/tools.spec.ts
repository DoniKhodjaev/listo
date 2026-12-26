import { expect, test } from '@playwright/test';
import { allow } from './bench';
import { packs } from './packs';

/**
 * Каждый инструмент из реестра запускается в настоящем браузере с настройками по умолчанию,
 * а получившиеся PDF проверяет qpdf. Если добавить инструмент, он попадёт сюда сам.
 */
const HARNESS = '/tests/e2e/harness.ts';
const SLOW = ['ocr', 'office-to-pdf'];
const PARTS = 4;

for (let part = 0; part < PARTS; part++) {
  test(`инструменты, часть ${part + 1} из ${PARTS}`, async ({ page }) => {
    allow(60);
    await packs(page);
    await page.goto('/app.html');
    const ids = await page.evaluate(async (h) => (await import(h)).toolIds as string[], HARNESS);
    const mine = ids.filter((id) => !SLOW.includes(id)).filter((_, i) => i % PARTS === part);
    for (const id of mine) {
      const r = await page.evaluate(async ([h, x]) => (await import(h)).tryTool(x), [HARNESS, id]);
      console.log(`${r.error ? 'ОШИБКА' : 'ок'} ${id} ${r.ms} мс ${r.error ?? r.files.map((f: { name: string; size: number }) => `${f.name} ${f.size}`).slice(0, 4).join('; ')}`);
      expect.soft(r.error, id).toBeUndefined();
      expect.soft(r.error || r.files.length, id).toBeTruthy();
      for (const f of r.files) expect.soft(f.ok, `${id}: ${f.name} ${f.log}`).toBe(true);
    }
  });
}

test('распознавание возвращает настоящий текст', async ({ page }) => {
  allow(60);
  await page.goto('/app.html');
  const text: string = await page.evaluate(async (h) => (await import(h)).textOf('ocr', { output: 'txt' }), HARNESS);
  for (const word of ['Договор поставки', 'Покупатель', 'Бумага', '46 800,00', 'sklad@example.com']) expect.soft(text).toContain(word);
});

test('таблица с линейками распознаётся целиком', async ({ page }) => {
  allow(60);
  await page.goto('/app.html');
  const rows = Array.from({ length: 16 }, (_, i) => [`Бумага ${['писчая', 'офсетная', 'мелованная', 'крафт'][i % 4]}`, `${120 + i * 37},50`, `${i * 13 + 14}`, ['Тверь', 'Казань', 'Самара'][i % 3]]);
  const html = `<h1>Прайс</h1><table><tr><th>Товар</th><th>Цена</th><th>Остаток</th><th>Склад</th></tr>${rows.map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</table>`;
  const [text]: string[] = await page.evaluate(async ([h, x]) => (await import(h)).readScan(x), [HARNESS, html]);
  const lines = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim());
  // Строка таблицы остаётся строкой. Одну из шестнадцати распознаванию прощаем
  expect(rows.filter((r) => lines.includes(r.join(' '))).length, text).toBeGreaterThanOrEqual(15);
});

test('листы, лежащие боком и вверх ногами, встают прямо в любом месте пачки', async ({ page }) => {
  allow(60);
  await page.goto('/app.html');
  const html = '<h1>Договор поставки</h1><p>Поставщик передаёт бумагу в согласованный срок и отвечает за её качество.</p><p>Покупатель осматривает груз при получении и сообщает о недостатках письменно.</p>';
  const pages: string[] = await page.evaluate(async ([h, x]) => (await import(h)).readScan(x, [0, 90, 180, 270, 90]), [HARNESS, html]);
  expect(pages).toHaveLength(5);
  for (const text of pages) expect.soft(text.replace(/\s+/g, ' ').trim()).toMatch(/^Договор поставки Поставщик передаёт бумагу/);
});

test('Word, Excel и PowerPoint переводятся в PDF', async ({ page }) => {
  allow(60);
  await page.goto('/app.html');
  const r = await page.evaluate(async (h) => (await import(h)).office(), HARNESS);
  for (const x of r) console.log(JSON.stringify(x));
  for (const x of r) {
    expect.soft(x.error, x.name).toBeUndefined();
    expect.soft(x.text, x.name).toContain('Бумага');
  }
});
