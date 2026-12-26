import { PDFDocument } from '@cantoo/pdf-lib';
import { expect, test, type Page } from '@playwright/test';

/** Память браузера в том виде, в каком её оставила версия 1.0, когда программа называлась Ottisk */
async function before(page: Page, settings: object) {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  const pdf = [...(await doc.save())];
  await page.goto('/fonts/ui/OFL.txt');
  await page.evaluate(async ([pdf, settings]) => {
    localStorage.setItem('ottisk.settings', JSON.stringify(settings));
    const d = await new Promise<IDBDatabase>((ok) => {
      const r = indexedDB.open('ottisk', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('files', { keyPath: 'id' });
        r.result.createObjectStore('assets', { keyPath: 'id' });
        r.result.createObjectStore('kv');
      };
      r.onsuccess = () => ok(r.result);
    });
    const tx = d.transaction(['files', 'assets', 'kv'], 'readwrite');
    tx.objectStore('files').put({ id: 'f1', name: 'Старый договор.pdf', bytes: new Uint8Array(pdf as number[]), added: 1 });
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    tx.objectStore('assets').put({ id: 'a1', type: 'stamp', name: 'Прежняя печать', bytes: png, mime: 'image/png', width: 90, height: 90, added: 1 });
    tx.objectStore('kv').put([{ id: 's1', name: 'Прежний сценарий', changed: 1, steps: [{ id: 'x', tool: 'compress', opts: { level: 'medium' } }] }], 'scenarios');
    await new Promise((ok) => { tx.oncomplete = ok; });
    d.close();
    await (await caches.open('ottisk-ocr')).put('https://cdn.jsdelivr.net/npm/@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz', new Response('словарь'));
    await (await caches.open('ottisk-files')).put('/ottisk/app.html?rev=1', new Response('прежний сайт'));
  }, [pdf, settings] as const);
}

test('файлы, библиотека, сценарии и настройки прежнего имени остаются на месте', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'В проверках WebKit забывает скачанное, как только страницу обновили');
  await before(page, { theme: 'dark', lang: 'ru', author: 'Анна' });
  await page.goto('/app.html');
  await expect(page.locator('.fsheet')).toContainText('Старый договор.pdf');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.goto('/app.html#/scenarios');
  await expect(page.getByText('Прежний сценарий')).toBeVisible();
  await page.goto('/app.html#/library');
  await expect(page.getByText('Прежняя печать')).toBeVisible();
  const left = () => page.evaluate(async () => ({
    db: (await indexedDB.databases()).map((x) => x.name).sort(), boxes: (await caches.keys()).filter((n) => n.includes('ottisk') || n.endsWith('-ocr')),
    word: await (await caches.open('listo-ocr')).match('https://cdn.jsdelivr.net/npm/@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz').then((r) => r?.text()),
    old: localStorage.getItem('ottisk.settings'), author: JSON.parse(localStorage.getItem('listo.settings')!).author,
  }));
  await expect.poll(left).toEqual({ db: ['listo'], boxes: ['listo-ocr'], word: 'словарь', old: null, author: 'Анна' });
  // Второй запуск: всё уже переехало, файл не раздвоился
  await page.goto('/app.html');
  await page.reload();
  await expect(page.locator('.fsheet')).toHaveCount(1);
});

test('сайт помнит выбор темы и языка, сделанный под прежним именем', async ({ page }) => {
  await before(page, { theme: 'dark', lang: 'ru' });
  await page.goto('/');
  await expect(page).toHaveURL(/\/ru\/$/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => [localStorage.getItem('ottisk.settings'), !!localStorage.getItem('listo.settings')])).toEqual([null, true]);
});
