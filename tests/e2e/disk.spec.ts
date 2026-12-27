import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { within } from './bench';

/** Настоящее место на диске без окна выбора: внутренняя папка, которую браузер отводит странице */
async function sit(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/app.html');
  await page.evaluate(async () => {
    const h = await import('/tests/e2e/harness.ts' as string);
    const desk = await h.desk();
    const root = await navigator.storage.getDirectory();
    const at = (name: string) => root.getFileHandle(name, { create: true });
    const write = async (name: string, bytes: Uint8Array) => { const w = await (await at(name)).createWritable(); await w.write(bytes as BufferSource); await w.close(); };
    const D = {
      at, write,
      sample: async (kind: string) => (await h.sample(kind)).bytes as Uint8Array,
      read: async (name: string) => new Uint8Array(await (await (await at(name)).getFile()).arrayBuffer()),
      /** Открыть файл с этого места, как двойным щелчком */
      async open(name: string) {
        const handle = await at(name);
        const [f] = await desk.addFiles([{ file: await handle.getFile(), handle }], { once: true });
        location.hash = `/view/${f.id}`;
        return f.id as string;
      },
      notes: async (name: string) => (await h.notesIn(await D.read(name))) as string[],
      names: () => desk.useDesk.getState().files.map((f: { name: string }) => f.name) as string[],
    };
    (window as unknown as { D: typeof D }).D = D;
  });
  return errors;
}
interface Disk {
  sample(kind: string): Promise<Uint8Array>;
  write(name: string, bytes: Uint8Array): Promise<void>;
  open(name: string): Promise<string>;
  at(name: string): Promise<FileSystemFileHandle>;
  read(name: string): Promise<Uint8Array>;
  notes(name: string): Promise<string[]>;
  names(): string[];
}
declare global { interface Window { D: Disk } }

const lay = (page: Page, name: string, kind = 'long') => page.evaluate(async ([n, k]) => { await window.D.write(n, await window.D.sample(k)); return window.D.open(n); }, [name, kind] as const);
const notes = (page: Page, name: string) => page.evaluate((n) => window.D.notes(n), name);
/** Пометить слово маркером. Места выше середины окна: внизу всплывают сообщения */
async function mark(page: Page, nth: number) {
  await expect(page.locator('.page canvas[data-ready]').first()).toBeVisible(within(10));
  await page.keyboard.press('h');
  const box = (await page.locator('.page-slot').first().boundingBox())!;
  await page.mouse.dblclick(box.x + box.width * 0.4, box.y + box.height * [0.3, 0.162][nth]);
  await expect(dot(page)).toBeVisible();
}
/** Точка на вкладке: есть правки, которых нет в файле */
const dot = (page: Page) => page.locator('.ed-tab i');

test('правки ложатся поверх исходного файла, а повторное открытие показывает тот же документ', { tag: '@chrome' }, async ({ page }) => {
  const errors = await sit(page);
  const id = await lay(page, 'Книга.pdf');
  await mark(page, 0);
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('Сохранено: Книга.pdf', within(10));
  expect(await notes(page, 'Книга.pdf')).toEqual(['highlight']);
  await expect(dot(page)).toHaveCount(0);

  // Открыли тот же файл ещё раз: на столе он по-прежнему один
  expect(await page.evaluate(() => window.D.open('Книга.pdf'))).toBe(id);
  // Место на диске помнится и после перезагрузки
  await page.waitForTimeout(300);
  await page.reload();
  await sit(page);
  await page.evaluate((id) => { location.hash = `/view/${id}`; }, id);
  await mark(page, 1);
  await page.keyboard.press('Control+s');
  await expect(page.locator('.toast')).toContainText('Сохранено: Книга.pdf', within(10));
  expect(await notes(page, 'Книга.pdf')).toEqual(['highlight', 'highlight']);
  expect(await page.evaluate(() => window.D.names())).toEqual(['Книга.pdf']);
  expect(errors).toEqual([]);
});

test('чужие правки в файле на диске не затираются без спроса', { tag: '@chrome' }, async ({ page }) => {
  await sit(page);
  await lay(page, 'Договор.pdf');
  await mark(page, 0);
  // Тем временем файл сохранили в другой программе
  await page.evaluate(async () => window.D.write('Договор.pdf', await window.D.sample('form')));
  await page.keyboard.press('Control+s');
  await expect(page.locator('.toast')).toContainText('изменила другая программа', within(10));
  expect(await notes(page, 'Договор.pdf')).toEqual([]);
  await page.getByRole('button', { name: 'Записать поверх' }).click();
  await expect(page.locator('.toast').last()).toContainText('Сохранено: Договор.pdf', within(10));
  expect(await notes(page, 'Договор.pdf')).toEqual(['highlight']);
});

test('файл, который поменяли на диске, открывается новым, а правки с прежнего остаются рядом', { tag: '@chrome' }, async ({ page }) => {
  await sit(page);
  const id = await lay(page, 'Отчёт.pdf');
  await expect(page.locator('.page canvas[data-ready]').first()).toBeVisible(within(10));
  await page.evaluate(async () => window.D.write('Отчёт.pdf', await window.D.sample('pdf')));
  // Правок не было: новое содержимое приходит на то же место
  expect(await page.evaluate(() => window.D.open('Отчёт.pdf'))).toBe(id);
  await mark(page, 0);
  await page.evaluate(async () => window.D.write('Отчёт.pdf', await window.D.sample('long')));
  expect(await page.evaluate(() => window.D.open('Отчёт.pdf'))).not.toBe(id);
  await expect(page.locator('.ed-tab')).toHaveCount(2);
  expect(await page.evaluate(async (id) => (await (await import('/tests/e2e/harness.ts' as string)).savedNotes(id)).length, id)).toBe(1);
});

test('«Сохранить как» спрашивает место, и дальше документ живёт там', { tag: '@chrome' }, async ({ page }) => {
  await sit(page);
  await lay(page, 'Черновик.pdf');
  await mark(page, 0);
  await page.evaluate(() => { (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = async (o: { suggestedName: string }) => { window.name = o.suggestedName; return window.D.at('Готово.pdf'); }; });
  await page.keyboard.press('Control+Shift+s');
  await expect(page.locator('.toast')).toContainText('Сохранено: Готово.pdf', within(10));
  expect(await page.evaluate(() => window.name)).toBe('Черновик.pdf');
  expect([await notes(page, 'Готово.pdf'), await notes(page, 'Черновик.pdf')]).toEqual([['highlight'], []]);
  await expect(page.getByRole('tab')).toHaveText('Готово.pdf');
  await mark(page, 1);
  await page.keyboard.press('Control+s');
  // Чтение может попасть на миг, когда программа заменяет файл: тогда спросим ещё раз
  await expect.poll(() => notes(page, 'Готово.pdf').catch(() => null), within(10)).toEqual(['highlight', 'highlight']);
  expect(await notes(page, 'Черновик.pdf')).toEqual([]);
});

test('браузер не дал записать: предлагаем скачать копию', { tag: '@chrome' }, async ({ page }) => {
  await sit(page);
  await lay(page, 'Чужой.pdf');
  await mark(page, 0);
  await page.evaluate(() => { const p = FileSystemHandle.prototype as unknown as Record<string, unknown>; p.queryPermission = async () => 'prompt'; p.requestPermission = async () => 'denied'; });
  await page.keyboard.press('Control+s');
  await expect(page.locator('.toast')).toContainText('Браузер не разрешил изменить файл', within(10));
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Скачать копию' }).click()]);
  expect(d.suggestedFilename()).toBe('Чужой.pdf');
  expect(await notes(page, 'Чужой.pdf')).toEqual([]);
});

test('закрытая вкладка напоминает о правках, которых нет на диске, и на столе они отмечены', { tag: '@chrome' }, async ({ page }) => {
  await sit(page);
  await lay(page, 'Акт.pdf');
  await mark(page, 0);
  await page.getByRole('button', { name: 'Закрыть документ' }).click();
  await expect(page.locator('.toast')).toContainText('Правки в «Акт.pdf» остались на столе', within(10));
  await page.evaluate(() => { location.hash = '/'; });
  await expect(page.locator('.fname i')).toBeVisible();
  await page.locator('.fsheet').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Сохранить в исходный файл' }).click();
  await expect(page.locator('.toast').last()).toContainText('Сохранено: Акт.pdf', within(10));
  await expect(page.locator('.fname i')).toHaveCount(0);
  expect(await notes(page, 'Акт.pdf')).toEqual(['highlight']);
});

test('папка, брошенная в окно, раскрывается вместе с вложенными, а лишнее остаётся в стороне', { tag: '@chrome' }, async ({ page }, info) => {
  await sit(page);
  const pdf = Buffer.from(await page.evaluate(async () => [...(await window.D.sample('book'))]));
  const root = info.outputPath('Договоры');
  mkdirSync(path.join(root, 'архив'), { recursive: true });
  for (const name of ['Скан 10.pdf', 'Скан 2.pdf', 'архив/Старый.pdf', '~$Договор.docx', '.DS_Store', 'программа.exe']) writeFileSync(path.join(root, name), pdf);
  const empty = info.outputPath('Пусто');
  mkdirSync(empty);
  const cdp = await page.context().newCDPSession(page);
  const drop = async (...files: string[]) => {
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, x: 640, y: 300, data: { items: [], files, dragOperationsMask: 1 } });
  };
  await drop(root);
  await expect.poll(() => page.evaluate(() => window.D.names()), within(8)).toEqual(['Старый.pdf', 'Скан 2.pdf', 'Скан 10.pdf']);
  await drop(empty);
  await expect(page.locator('.toast')).toContainText('В папке нет файлов, которые открывает Listo', within(8));
  await expect(page.locator('.fsheet')).toHaveCount(3);
});

test('папка, о которой браузер рассказал сам, приносит файлы вместе с их местом на диске', { tag: '@chrome' }, async ({ page }) => {
  await sit(page);
  const got = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('Счета', { create: true });
    const inner = await dir.getDirectoryHandle('2025', { create: true });
    for (const [d, name] of [[dir, 'Счёт 1.pdf'], [inner, 'Счёт 7.pdf']] as const) {
      const w = await (await d.getFileHandle(name, { create: true })).createWritable();
      await w.write((await window.D.sample('book')) as BufferSource);
      await w.close();
    }
    const { brought } = await (await import('/tests/e2e/harness.ts' as string)).drop();
    const item = { kind: 'file', getAsFile: () => new File([], 'Счета'), webkitGetAsEntry: () => ({ isDirectory: true }), getAsFileSystemHandle: async () => dir };
    const { list, folders } = await brought({ items: [item] });
    return { folders, files: list.map((x: { file: File; handle?: FileSystemFileHandle }) => [x.file.name, x.handle?.name]) };
  });
  expect(got).toEqual({ folders: 1, files: [['Счёт 7.pdf', 'Счёт 7.pdf'], ['Счёт 1.pdf', 'Счёт 1.pdf']] });
});

test('окно выбора файлов приносит и их место на диске', { tag: '@chrome' }, async ({ page }) => {
  await sit(page);
  await page.evaluate(async () => {
    await window.D.write('Выбранный.pdf', await window.D.sample('book'));
    (window as unknown as { showOpenFilePicker: unknown }).showOpenFilePicker = async () => [await window.D.at('Выбранный.pdf')];
    location.hash = '/view';
  });
  await page.getByRole('button', { name: 'Выбрать файлы' }).click();
  await expect(page.locator('.page canvas[data-ready]').first()).toBeVisible(within(10));
  await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toBeVisible();
});

test('PDF из папки открывается в установленном сайте сразу, а место на диске остаётся при нём', { tag: '@chrome' }, async ({ page }) => {
  // Так Chrome и Edge передают файлы сайту, который поставили как программу
  await page.addInitScript(() => Object.defineProperty(window, 'launchQueue', { value: { setConsumer(give: unknown) { Object.assign(window, { give }); } } }));
  const errors = await sit(page);
  const give = (...names: string[]) => page.evaluate(async (names) => (window as unknown as { give(p: object): void }).give({ files: await Promise.all(names.map((n) => window.D.at(n))) }), names);
  await page.evaluate(async () => { for (const [name, kind] of [['Договор.pdf', 'pdf'], ['Книга.pdf', 'book']]) await window.D.write(name, await window.D.sample(kind)); });
  await give('Договор.pdf', 'Книга.pdf');
  await expect(page.locator('.page canvas[data-ready]').first()).toBeVisible(within(10));
  await expect(page.getByRole('tab')).toHaveText(['Договор.pdf', 'Книга.pdf']);
  await expect(page).toHaveTitle('Договор.pdf — Listo');
  await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toBeVisible();
  // Тот же файл ещё раз: второй копии на столе не появляется
  await give('Книга.pdf');
  await page.getByRole('tab', { name: 'Книга.pdf' }).click();
  await expect(page).toHaveTitle('Книга.pdf — Listo');
  expect(await page.evaluate(() => window.D.names())).toEqual(['Договор.pdf', 'Книга.pdf']);
  expect(errors).toEqual([]);
});

test('окно выбора понимает списки файлов всех инструментов', { tag: '@chrome' }, async ({ page }) => {
  await sit(page);
  const said = await page.evaluate(async () => {
    const h = await import('/tests/e2e/harness.ts' as string);
    const { openDialog } = await h.desk();
    const w = window as unknown as { showOpenFilePicker(o: object): Promise<unknown> };
    const real = w.showOpenFilePicker.bind(window);
    const asked: object[] = [];
    w.showOpenFilePicker = (o) => { asked.push(o); return Promise.reject(new DOMException('', 'AbortError')); };
    const lists: string[] = await h.accepts();
    for (const list of lists) await openDialog(list);
    const names: string[] = [];
    // Последний список негодный нарочно: такие браузер отвергает сразу, а с годными окно не открывается уже по другой причине
    for (const o of [...asked, { types: [{ accept: { 'image/*': ['heic'] } }] }]) names.push(await real(o).then(() => 'открылось', (e: Error) => e.name));
    return { lists: lists.length, asked: asked.length, names };
  });
  expect(said.asked).toBe(said.lists);
  expect(said.names.pop()).toBe('TypeError');
  expect(said.names).not.toContain('TypeError');
});
