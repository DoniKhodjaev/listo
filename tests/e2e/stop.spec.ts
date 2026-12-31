import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { allow, within } from './bench';

const HARNESS = '/tests/e2e/harness.ts';

test('после остановки распознавание не доделывает страницы из очереди', async ({ page }) => {
  allow(45);
  let born = 0;
  page.on('worker', (w) => { if (w.url().includes('ocr-worker')) born++; });
  await page.goto('/app.html');
  await page.evaluate(async (h) => (await import(h)).deskSamples('long'), HARNESS);
  await page.evaluate(() => { location.hash = '/t/ocr'; });
  await page.getByLabel('Заменить имеющийся текст').check();
  await page.locator('.bench-do .btn').click();
  await expect(page.getByRole('heading', { name: /Распознано страниц: [1-3] из/ })).toBeVisible(within(30));
  await page.getByRole('button', { name: 'Остановить' }).click();
  await expect(page.getByRole('button', { name: 'Остановить' })).toBeHidden({ timeout: 1000 });
  const before = born;
  // Свободные распознаватели минуту ждут следующего задания, но ни один больше не читает
  const busy = () => page.evaluate(async (h) => (await import(h)).busyReaders(), '/src/services/tesseract.ts');
  await expect.poll(busy).toBe(0);
  await page.waitForTimeout(1500);
  expect(born).toBe(before);
  expect(await busy()).toBe(0);
});

test('два файла на разных языках распознаются одновременно и не путают словари', async ({ page }) => {
  allow(60);
  await page.goto('/app.html');
  const pages: string[][] = await page.evaluate(async (h) => {
    const { readTwo } = await import(h);
    return readTwo(['rus'], ['eng']);
  }, HARNESS);
  expect(pages[0].length).toBeGreaterThan(4);
  // Русский словарь находит русские буквы на каждой странице, английский не знает ни одной
  const russian = (s: string) => (s.match(/[а-яё]/gi) ?? []).length;
  for (const [i, s] of pages[0].entries()) expect.soft(russian(s), `страница ${i + 1}`).toBeGreaterThan(200);
  for (const [i, s] of pages[1].entries()) expect.soft(russian(s), `страница ${i + 1}`).toBe(0);
});

/**
 * Распознать файл из двух листов. Строки ищет один поток, читают их Tesseract и вторая нейросеть в других. В ответе — когда каждый начался
 * и закрылся, по порядку
 */
async function threads(context: BrowserContext): Promise<[number, string][]> {
  await context.addInitScript(() => {
    const log: [number, string][] = (window as unknown as { log: [number, string][] }).log = [];
    const parts: Record<string, string> = { findStrips: 'строки', readLetters: 'нейросеть' };
    window.Worker = class extends Worker {
      part = '';
      constructor(url: string | URL, o?: WorkerOptions) {
        super(url, o);
        if (String(url).includes('ocr-worker')) this.take('Tesseract');
      }
      take(part: string) { if (!this.part) log.push([performance.now(), `+${this.part = part}`]); }
      postMessage(m: { fn?: string }, ...rest: never[]) {
        if (m.fn && parts[m.fn]) this.take(parts[m.fn]);
        super.postMessage(m, ...rest);
      }
      terminate() {
        if (this.part) log.push([performance.now(), `-${this.part}`]);
        super.terminate();
      }
    };
  });
  const page = await context.newPage();
  await page.goto('/app.html');
  await page.evaluate(async (h) => (await import(h)).deskSamples('pdf'), HARNESS);
  await page.evaluate(() => { location.hash = '/t/ocr'; });
  await page.getByLabel('Заменить имеющийся текст').check();
  await page.getByRole('button', { name: 'Распознать', exact: true }).click();
  await expect(page.locator('.results')).toContainText('Распознано: 2 страницы', within(40));
  return page.evaluate(() => (window as unknown as { log: [number, string][] }).log);
}

test('на телефоне листы распознаются по одному, и каждая часть работы отдаёт память следующей', async ({ browser }) => {
  allow(60);
  const context = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', viewport: { width: 390, height: 800 }, locale: 'ru-RU' });
  const log = await threads(context);
  const parts = log.map(([, s]) => s);
  expect(parts.filter((s) => s === '+строки')).toHaveLength(2);
  expect(parts).toContain('+нейросеть');
  // Прежняя часть уходит, пока следующая только начинается: память она взять ещё не успевает
  const live: [number, string][] = [];
  for (const [at, s] of log) {
    const part = s.slice(1);
    if (s[0] === '+') live.push([at, part]);
    else {
      for (const [since] of live.filter(([, p]) => p !== part)) expect(at - since, parts.join(' ')).toBeLessThan(500);
      live.splice(live.findIndex(([, p]) => p === part), 1);
    }
  }
  expect(live).toEqual([]);
  await context.close();
});

test('на компьютере потоки служат обоим листам, а за последним закрываются сразу', async ({ context }) => {
  allow(60);
  const parts = (await threads(context)).map(([, s]) => s);
  expect(parts.filter((s) => s === '+строки')).toHaveLength(1);
  for (const part of ['строки', 'Tesseract', 'нейросеть']) {
    const [opened, closed] = ['+', '-'].map((sign) => parts.filter((s) => s === sign + part).length);
    expect(opened, parts.join(' ')).toBeGreaterThan(0);
    expect(closed, parts.join(' ')).toBe(opened);
  }
});

test('«Заменить имеющийся текст» не удваивает слова обычного документа', async ({ page }) => {
  allow(45);
  await page.goto('/app.html');
  await page.evaluate(async (h) => (await import(h)).deskSamples('pdf'), HARNESS);
  await page.evaluate(() => { location.hash = '/t/ocr'; });
  await page.getByLabel('Заменить имеющийся текст').check();
  await page.locator('.bench-do .btn').click();
  await expect(page.locator('.results')).toContainText('Распознано: 2 страницы', within(40));
  await page.getByRole('button', { name: 'На стол' }).click();
  const texts: Record<string, string> = await page.evaluate(async (h) => (await import(h)).deskTexts(), HARNESS);
  const [was, now] = ['Договор.pdf', 'Договор с текстом.pdf'].map((n) => texts[n].match(/[а-яё]{4,}/gi)!.length);
  expect(was).toBeGreaterThan(150);
  expect(now / was).toBeGreaterThan(0.98);
  expect(now / was).toBeLessThan(1.05);
});

/** Таблица на столе, инструмент открыт, кнопка нажата */
async function toPdf(page: Page) {
  await page.goto('/app.html');
  await page.evaluate(async (h) => (await import(h)).deskSamples('xlsx'), HARNESS);
  await page.evaluate(() => { location.hash = '/t/office-to-pdf'; });
  await page.locator('.bench-do .btn').click();
}

/** Браузер не даёт памяти больше, чем most кусков по 64 КБ */
const scarce = (page: Page, most: number) => page.route('**/office-worker.js', async (r) => {
  const answer = await r.fetch();
  const limit = `{ const Real = WebAssembly.Memory; WebAssembly.Memory = function (o) { if (o.maximum > ${most}) throw new RangeError('Out of memory'); return new Real(o); }; WebAssembly.Memory.prototype = Real.prototype; }\n`;
  await r.fulfill({ response: answer, body: limit + await answer.text() });
});

test('загрузку LibreOffice можно остановить и начать снова', async ({ page }) => {
  allow(45);
  let gone = 0;
  page.on('requestfailed', (r) => { if (r.url().includes('soffice.wasm.gz')) gone++; });
  await page.route('**/soffice.wasm.gz', () => {});
  await toPdf(page);
  await expect(page.getByRole('heading', { name: /LibreOffice/ })).toBeVisible();
  await page.getByRole('button', { name: 'Остановить' }).click();
  await expect(page.locator('.bench-do .btn')).toBeEnabled({ timeout: 1000 });
  await expect.poll(() => gone).toBe(1);
  await page.unroute('**/soffice.wasm.gz');
  await page.locator('.bench-do .btn').click();
  await expect(page.locator('.results h2')).toContainText('Готово', within(30));
});

test('когда LibreOffice не загрузился или не запустился, виноватым назван не файл', async ({ page }) => {
  allow(45);
  await page.route('**/soffice.data.gz', (r) => r.abort());
  await toPdf(page);
  await expect(page.locator('.toast')).toContainText('Проверьте интернет', within(15));
  await page.unroute('**/soffice.data.gz');
  await page.route('**/office-worker.js', (r) => r.fulfill({ contentType: 'text/javascript', headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' }, body: 'throw new Error("нет")' }));
  await toPdf(page);
  await expect(page.locator('.toast')).toContainText('LibreOffice не запустился', within(15));
  await page.unroute('**/office-worker.js');
  // Телефон, на котором нет и гигабайта свободной памяти
  await scarce(page, 0);
  await toPdf(page);
  await expect(page.locator('.toast')).toContainText('не хватило памяти', within(15));
});

test('LibreOffice работает и там, где браузер обещает ему меньше четырёх гигабайт', async ({ page }) => {
  allow(45);
  await scarce(page, 24576);
  await toPdf(page);
  await expect(page.locator('.results h2')).toContainText('Готово', within(30));
});
