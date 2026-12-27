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

test('слова в готовом PDF не слипаются и стоят там же, где в вёрстке', async ({ page }) => {
  allow(30);
  await page.goto('/app.html');
  const typeset = (round: boolean): Promise<{ name: string; set: string[]; read: string[]; at: number[] }[]> => page.evaluate(async ([h, r]) => (await import(h as string)).typeset(r), [HARNESS, round] as const);
  const [exact, rounded] = [await typeset(false), await typeset(true)];
  // Ячейки таблиц читаются рядами, а в вёрстке идут одна за другой: сравниваем без порядка
  const bag = (words: string[]) => [...words].sort();
  for (const [i, x] of exact.entries()) {
    const y = rounded[i];
    expect.soft(bag(x.read), x.name).toEqual(bag(x.set));
    expect.soft(bag(y.read), `${x.name}: рамки слов округлены, как в Safari`).toEqual(bag(y.set));
    // Округлённая рамка слова ничего не сдвигает: полпункта на глаз не видно
    expect.soft(Math.max(...x.at.map((v, k) => Math.abs(v - (y.at[k] ?? Infinity)))), `${x.name}: сдвиг слов`).toBeLessThan(0.5);
  }
});

test('мягкие переносы из книг и сайтов слова не рвут, а на краю строки видна чёрточка', async ({ page }) => {
  await page.goto('/app.html');
  for (const round of [false, true]) {
    const r: { set: string; read: string; lines: { text: string; from: number; to: number }[] } = await page.evaluate(async ([h, r]) => (await import(h as string)).hyphenated(r), [HARNESS, round]);
    expect.soft(r.read).toBe(r.set);
    expect.soft(r.lines.filter((l) => /[а-яё]-$/.test(l.text)).length, 'строк с переносом').toBeGreaterThan(5);
    // Все строки начинаются от одного края, и ни одна не выходит за колонку: 230 точек экрана — 172,5 пункта
    const left = Math.min(...r.lines.map((l) => l.from));
    for (const l of r.lines) {
      expect.soft(l.from - left, l.text).toBeLessThan(1);
      expect.soft(l.to - left, l.text).toBeLessThan(173.5);
    }
  }
});

test('номера списков не сплющены и набраны так же, как сам пункт', async ({ page }) => {
  await page.goto('/app.html');
  const lines: { font: string; widths: number[] }[] = await page.evaluate(async (h) => (await import(h)).markers(), HARNESS);
  expect(lines).toHaveLength(9);
  for (const { font, widths } of lines) {
    expect.soft(widths, font).toHaveLength(2);
    expect.soft(Math.abs(widths[0] - widths[1]), font).toBeLessThan(0.1);
  }
});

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
