import { rmSync, writeFileSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { allow, plainPicker, read, within } from './bench';

const H = '/tests/e2e/harness.ts';
const open = async (page: Page) => {
  await plainPicker(page);
  await page.goto('/app.html');
  await expect(page.getByRole('button', { name: 'Выбрать файлы' }).first()).toBeVisible();
};

test('повреждённый PDF чинится прямо на столе и дальше работает как обычный', async ({ page }) => {
  await open(page);
  await page.evaluate(async (h) => (await import(h)).deskHurt(), H);
  await expect(page.locator('.toast')).toContainText('«Потерянный.pdf» был повреждён, теперь починен', within(15));
  await expect(page.locator('.toast')).toContainText('Файл на диске не изменился');
  await expect.poll(() => page.evaluate(async (h) => (await (await import(h)).desk()).useDesk.getState().files.map((f: { pages?: number; broken?: string }) => [f.pages, f.broken])[0], H)).toEqual([2, undefined]);
  // От оборванной картинки на столе видна уцелевшая часть
  await expect(page.locator('.fsheet').filter({ hasText: 'Обрывок.png' }).locator('img')).toBeVisible();
  await page.evaluate(() => { location.hash = '/t/rotate'; });
  await page.locator('.bench-do .btn').click();
  await expect(page.locator('.results h2')).toContainText('Готово', within(15));
});

// Телефону под нагрузкой не хватает памяти: вместо картинки он отдаёт пустоту или забывает уже готовую
for (const [what, empty, lost, drawn] of [['не отдал с первого раза', 1, 0, true], ['потерял', 0, 1, true], ['не отдаёт совсем', 1e3, 0, false], ['теряет каждый раз', 0, 1e3, false]] as const) {
  test(`картинку страницы браузер ${what}: битой её никто не увидит`, async ({ page }) => {
    await page.addInitScript((left) => {
      const make = URL.createObjectURL.bind(URL);
      const can = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (ok, ...rest) { if (left.empty-- > 0) ok(null); else can.call(this, ok, ...rest); };
      URL.createObjectURL = (x) => {
        const url = make(x);
        if (x instanceof Blob && x.type.startsWith('image/') && left.lost-- > 0) URL.revokeObjectURL(url);
        return url;
      };
    }, { empty, lost });
    await open(page);
    await page.evaluate(async (h) => (await import(h)).deskSamples('pdf'), H);
    const fine = async (sheet: Locator) => {
      if (drawn) await expect.poll(() => sheet.locator('img').evaluateAll((all: HTMLImageElement[]) => all.map((x) => x.complete && x.naturalWidth > 0)), within(15)).toEqual([true]);
      else await expect(sheet.locator('.blank')).toHaveText('PDF', within(15));
    };
    await fine(page.locator('.desk .fsheet'));
    await expect(page.locator('.desk .fmeta')).toContainText('стр');
    await page.evaluate(() => { location.hash = '/t/rotate'; });
    await page.locator('.bench-do .btn').click();
    await fine(page.locator('.results .fsheet'));
  });
}

/** Сколько чернил на листах просмотра: у белого листа их нет */
const ink = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLCanvasElement>('.rd .page canvas')].reduce((sum, sheet) => {
  const c = new OffscreenCanvas(100, 140);
  const g = c.getContext('2d')!;
  if (sheet.width) g.drawImage(sheet, 0, 0, 100, 140);
  return sum + g.getImageData(0, 0, 100, 140).data.filter((v, i, all) => i % 4 === 0 && v < 200 && all[i + 3] > 0).length;
}, 0));

test('страница пришла из воркера пустой: Listo просит её ещё раз', async ({ page }) => {
  await page.addInitScript(() => {
    let left = 4;
    const Real = Worker;
    // Safari, у которого перезапустился процесс графики, отдаёт вместо картинки null или картинку, от которой ничего не осталось
    window.Worker = class extends Real {
      override set onmessage(hear: (e: MessageEvent) => void) {
        super.onmessage = (e) => {
          const { result } = e.data ?? {};
          if (!(result instanceof ImageBitmap) || left-- <= 0) return hear(e);
          if (left % 2) result.close();
          hear(new MessageEvent('message', { data: { ...e.data, result: left % 2 ? result : null } }));
        };
      }
    };
  });
  const wrong: string[] = [];
  page.on('pageerror', (e) => wrong.push(e.message));
  await read(page, 'pdf');
  await expect.poll(() => ink(page), within(15)).toBeGreaterThan(100);
  expect(wrong).toEqual([]);
});

test('Safari перезапустил графику и стёр листы: они рисуются заново сами', async ({ page }) => {
  await page.addInitScript(() => {
    // По этому классу узнают Safari. Листы стираем сами, а сторожу говорим то, что в эту минуту сказал бы браузер
    const w = window as { GestureEvent?: unknown; guard?: HTMLCanvasElement };
    w.GestureEvent = class {};
    const get = HTMLCanvasElement.prototype.getContext as (...x: unknown[]) => RenderingContext | null;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...x: unknown[]) {
      if (x[0] !== 'webgl') return get.apply(this, x);
      w.guard = this;
      return {};
    } as never;
  });
  await read(page, 'pdf');
  const was = await ink(page);
  expect(was).toBeGreaterThan(100);
  await page.evaluate(() => { for (const c of document.querySelectorAll<HTMLCanvasElement>('.rd .page canvas')) c.getContext('bitmaprenderer')!.transferFromImageBitmap(null); });
  expect(await ink(page)).toBe(0);
  await expect.poll(() => page.evaluate(() => !!(window as { guard?: unknown }).guard)).toBe(true);
  // Не отменить это событие — и браузер решит, что возвращать нечего
  expect(await page.evaluate(() => (window as { guard?: HTMLCanvasElement }).guard?.dispatchEvent(new Event('webglcontextlost', { cancelable: true })))).toBe(false);
  await page.evaluate(() => (window as { guard?: HTMLCanvasElement }).guard!.dispatchEvent(new Event('webglcontextrestored')));
  await expect.poll(() => ink(page), within(15)).toBe(was);
});

test('раздел, который не загрузился, не гасит остальную программу', async ({ page }) => {
  await page.route('**/screens/Settings*', (r) => r.abort());
  await open(page);
  await page.evaluate(() => { location.hash = '/settings'; });
  await expect(page.getByRole('heading', { name: 'Раздел не открылся' })).toBeVisible();
  await page.getByRole('button', { name: 'Вернуться к столу' }).click();
  await expect(page.getByRole('button', { name: 'Выбрать файлы' }).first()).toBeVisible();
  await page.unroute('**/screens/Settings*');
  await page.evaluate(() => { location.hash = '/settings'; });
  await expect(page.getByRole('button', { name: 'Обновить страницу' })).toBeVisible();
  await page.getByRole('button', { name: 'Обновить страницу' }).click();
  await expect(page.getByRole('heading', { name: 'Настройки' })).toBeVisible();
});

async function twoPages() {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.addPage();
  return Buffer.from(await doc.save());
}

/** Выбрать файл в окне, как это сделает человек */
async function choose(page: Page, name: string, mimeType: string, buffer: Buffer) {
  const [box] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Выбрать файлы' }).first().click()]);
  await box.setFiles({ name, mimeType, buffer });
}

test('связь пропала, пока загружался движок: файл не назван испорченным и открывается сам, когда она вернулась', async ({ page }) => {
  allow(40);
  let cut = true;
  await page.route(/\/pdfium[^/]*\.wasm$/, (r) => (cut ? r.abort() : r.continue()));
  await open(page);
  await choose(page, 'Договор.pdf', 'application/pdf', await twoPages());
  await expect(page.locator('.toast')).toContainText('Проверьте интернет', within(10));
  const sheet = page.locator('.fsheet');
  await expect(sheet).not.toContainText('Не открывается');
  await page.evaluate(() => { location.hash = '/view'; });
  await expect(page.locator('.pane-pick')).toContainText('Проверьте интернет', within(10));
  cut = false;
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect(page.locator('.page canvas[data-ready]').first()).toBeVisible(within(10));
  await page.evaluate(() => { location.hash = '/'; });
  await expect(sheet.locator('img')).toBeVisible(within(10));
  await expect(sheet).toContainText('2 страницы');
});

for (const [what, wasm, tool, picture, setup] of [
  ['кодировщик снимков', /\/mozjpeg_enc[^/]*\.wasm$/, 'image-compress', true, (page: Page) => page.getByLabel('Формат').selectOption({ label: 'JPG' })],
  ['движок паролей', /\/qpdf[^/]*\.wasm$/, 'protect', false, (page: Page) => page.locator('input[type=password]').first().fill('123')],
] as const) {
  test(`связь пропала, пока загружался ${what}: второй запуск работает без перезагрузки страницы`, async ({ page }) => {
    allow(40);
    let cut = true;
    await page.route(wasm, (r) => (cut ? r.abort() : r.continue()));
    await open(page);
    const shot = await page.screenshot();
    await page.evaluate((tool) => { location.hash = `/t/${tool}`; }, tool);
    await choose(page, picture ? 'Снимок.png' : 'Договор.pdf', picture ? 'image/png' : 'application/pdf', picture ? shot : await twoPages());
    await setup(page);
    await page.locator('.bench-do .btn').click();
    await expect(page.locator('.toast')).toContainText('Проверьте интернет', within(10));
    cut = false;
    await page.locator('.bench-do .btn').click();
    await expect(page.locator('.results h2')).toContainText('Готово', within(15));
  });
}

test('один файл из пачки не читается: остальные ложатся на стол, а о нём сказано', async ({ page }, info) => {
  await open(page);
  const [whole, gone, empty] = ['Целый.txt', 'Пропал.txt', 'Пустой.txt'].map((n) => info.outputPath(n));
  writeFileSync(whole, 'Привет');
  writeFileSync(gone, 'Был');
  writeFileSync(empty, '');
  await page.evaluate(() => document.body.append(Object.assign(document.createElement('input'), { type: 'file', multiple: true, id: 'brought' })));
  await page.locator('#brought').setInputFiles([gone, whole, empty]);
  // Браузер о файле уже знает, а на диске его больше нет. С тем, который держит другая программа, выходит так же.
  rmSync(gone);
  await page.evaluate(async (h) => { await (await (await import(h)).desk()).addFiles((document.getElementById('brought') as HTMLInputElement).files); }, H);
  await expect(page.locator('.fsheet .fname')).toHaveText(['Целый.txt']);
  await expect(page.locator('.toast').filter({ hasText: 'Не удалось прочитать: «Пропал.txt»' })).toBeVisible();
  await expect(page.locator('.toast').filter({ hasText: 'размер 0 байт: «Пустой.txt»' })).toBeVisible();
});

test('файл не читается: об этом сказано везде, где его выбирают', async ({ page }) => {
  await page.addInitScript(() => { File.prototype.arrayBuffer = () => Promise.reject(new DOMException('', 'NotReadableError')); });
  await open(page);
  const choose = async (hash: string, name: string) => {
    await page.evaluate((h) => { location.hash = h; }, hash);
    const [box] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name, exact: true }).first().click()]);
    await box.setFiles({ name: 'Занят.png', mimeType: 'image/png', buffer: Buffer.from('x') });
    const told = page.locator('.toast').filter({ hasText: 'Не удалось прочитать: «Занят.png»' });
    await expect(told).toBeVisible();
    await told.getByRole('button', { name: 'Закрыть' }).click();
    await expect(told).toHaveCount(0);
  };
  await choose('/', 'Выбрать файлы');
  await choose('/t/scan', 'Выбрать фото');
  await choose('/library', 'Из файла');
  await choose('/scenarios', 'Взять из файла');
});

test('архив с файлами раскрывается на столе', async ({ page }) => {
  await open(page);
  const zip = zipSync({ 'Акты/Первый.txt': strToU8('Первый акт'), 'Акты/Второй.md': strToU8('# Второй акт'), '__MACOSX/._Первый.txt': strToU8('x') });
  const [box] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Выбрать файлы' }).first().click()]);
  await box.setFiles({ name: 'Акты.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await expect(page.locator('.toast')).toContainText('«Акты.zip» это архив');
  await page.getByRole('button', { name: 'Распаковать' }).click();
  await expect(page.locator('.fsheet .fname')).toHaveText(['Акты.zip', 'Второй.md', 'Первый.txt']);
  await expect(page.locator('.toast').filter({ hasText: 'достали файлов: 2' })).toBeVisible();
});

test('о потерянной части файла сказано в любом результате', async ({ page }) => {
  allow(45);
  await open(page);
  const w = await page.evaluate(async (h) => (await import(h)).warnings(), H);
  const lost = 'картинка повреждена, часть её пропала: 2.png';
  expect(w).toEqual({ alone: lost, any: lost, merge: `«Комикс.cbz»: ${lost}`, healthy: undefined, chain: lost, joined: `«Комикс.cbz»: ${lost}` });
});
