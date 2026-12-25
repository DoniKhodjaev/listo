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
