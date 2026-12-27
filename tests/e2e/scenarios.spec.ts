import { expect, test, type Page } from '@playwright/test';
import { allow, within } from './bench';

/** Несколько файлов разного вида за один запуск: сценарии, папка на автомате, общая склейка */
const HARNESS = '/tests/e2e/harness.ts';

const open = async (page: Page, ...kinds: string[]) => {
  await page.goto('/app.html');
  await page.evaluate(async ([h, k]) => { await (await import(h as string)).deskSamples(...(k as string[])); }, [HARNESS, kinds] as const);
};
const legs = (page: Page) => page.locator('.leg b');

test('пачка из PDF, картинки и заметки проходит маршрут за один запуск', async ({ page }) => {
  await open(page, 'pdf', 'image', 'md');
  await page.goto('/app.html#/scenarios/ready-draft');
  await page.getByRole('button', { name: 'Запустить: 3 файла' }).click();
  await expect(page.locator('.results h2')).toContainText('Готово: 3 файла');
  await page.getByRole('button', { name: 'На стол' }).click();
  await expect(page).toHaveURL(/#\/$/);
  const r = await page.evaluate(async (h) => (await import(h)).deskTexts(), HARNESS);
  expect(Object.keys(r).sort()).toEqual(['Договор (2).pdf', 'Договор.pdf', 'Заметки.pdf', 'Картинка.pdf']);
  expect(await page.evaluate(async (h) => (await import(h)).deskFinds('ЧЕРНОВИК'), HARNESS)).toEqual({ 'Договор.pdf': 0, 'Договор (2).pdf': 2, 'Заметки.pdf': 1, 'Картинка.pdf': 1 });
  for (const name of ['Договор (2).pdf', 'Заметки.pdf', 'Картинка.pdf']) {
    expect(r[name], name).toMatch(/1 из \d/);
  }
});

const HEAD = ['Любые файлы в PDF', 'Впечатать поля и пометки', 'Очистить от скрытого'];
test('правка готового маршрута делает из него свой, шаги переставляются', async ({ page }) => {
  await open(page, 'pdf');
  await page.goto('/app.html#/scenarios/ready-send');
  await expect(legs(page)).toHaveText(['Любые файлы в PDF', 'Впечатать поля и пометки', 'Очистить от скрытого', 'Сжать']);
  await page.getByRole('button', { name: 'Добавить шаг' }).click();
  await page.getByLabel('Найти действие').fill('пароль');
  await page.getByRole('button', { name: 'Поставить пароль' }).click();
  await expect(page).not.toHaveURL(/ready-send/);
  // Новый шаг встаёт перед паролем: после пароля файл уже закрыт
  await page.getByRole('button', { name: 'Добавить шаг' }).click();
  await page.getByLabel('Найти действие').fill('номера');
  await page.getByLabel('Найти действие').press('Enter');
  await expect(legs(page)).toHaveText(['Любые файлы в PDF', 'Впечатать поля и пометки', 'Очистить от скрытого', 'Сжать', 'Номера страниц', 'Поставить пароль']);
  await page.getByRole('button', { name: /Переставить «Номера страниц»/ }).press('ArrowUp');
  await expect(legs(page)).toHaveText([...HEAD, 'Номера страниц', 'Сжать', 'Поставить пароль']);
  await page.getByRole('button', { name: /Переставить «Поставить пароль»/ }).press('ArrowUp');
  await expect(page.locator('.leg .wrong')).toHaveText('Поставьте последним: следующий шаг снимет пароль.');
  await expect(page.getByRole('button', { name: /^Запустить/ })).toBeDisabled();
  // Своё переживает перезагрузку
  const url = page.url();
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page).toHaveURL(url);
  await expect(legs(page)).toHaveText([...HEAD, 'Номера страниц', 'Поставить пароль', 'Сжать']);
});

test('битый файл не останавливает остальные', async ({ page }) => {
  await open(page, 'pdf', 'broken-epub');
  await page.goto('/app.html#/scenarios/ready-draft');
  await page.getByRole('button', { name: 'Запустить: 2 файла' }).click();
  await expect(page.locator('.results h2')).toContainText('Готово: 1 файл', within(30));
  await expect(page.locator('.results .note.bad')).toContainText('Битая.epub');
});

test('новый файл в папке обрабатывается сам, готовое ничего не затирает', { tag: '@chrome' }, async ({ page }) => {
  allow(40);
  await open(page, 'pdf');
  // Вместо системного окна отдаём папки из собственного хранилища браузера
  await page.evaluate(async (h) => {
    const root = await navigator.storage.getDirectory();
    const from = await root.getDirectoryHandle('Входящие', { create: true });
    const to = await root.getDirectoryHandle('Готовое', { create: true });
    const queue = [from, to];
    Object.assign(window, { showDirectoryPicker: async () => queue.shift() });
    const put = async (d: FileSystemDirectoryHandle, name: string, bytes: Uint8Array) => {
      const w = await (await d.getFileHandle(name, { create: true })).createWritable();
      await w.write(bytes as BufferSource);
      await w.close();
    };
    const { sample } = await import(h);
    await put(from, 'Старый.pdf', (await sample('pdf')).bytes);
    await put(to, 'Новый.pdf', new Uint8Array([1, 2, 3]));
    Object.assign(window, { drop: async () => { await put(from, '~$временный.docx', new Uint8Array([1])); await put(from, 'Новый.pdf', (await sample('pdf')).bytes); } });
  }, HARNESS);
  await page.goto('/app.html#/scenarios/ready-draft');
  await page.getByRole('button', { name: 'Следить за папкой' }).click();
  await page.getByLabel('Папка с новыми файлами').click();
  await page.getByLabel('Папка для готовых файлов').click();
  await page.getByRole('button', { name: 'Начать следить' }).click();
  await expect(page.locator('.watching')).toContainText('Жду новые файлы');
  await page.evaluate(() => (window as unknown as { drop(): Promise<void> }).drop());
  await expect(page.locator('.watching')).toContainText('Готово: 1, последний файл «Новый (2).pdf»', within(20));
  const names = await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Готовое');
    const out: [string, number][] = [];
    for await (const f of (dir as unknown as { values(): AsyncIterable<FileSystemFileHandle> }).values()) out.push([f.name, (await f.getFile()).size]);
    return Object.fromEntries(out);
  });
  expect(Object.keys(names).sort()).toEqual(['Новый (2).pdf', 'Новый.pdf']);
  expect(names['Новый.pdf']).toBe(3);
  expect(names['Новый (2).pdf']).toBeGreaterThan(10_000);
  await page.getByRole('button', { name: 'Больше не следить' }).click();
  await expect(page.locator('.watching')).toHaveCount(0);
});

test('«Объединить» складывает документы, картинки и таблицы вперемешку', async ({ page }) => {
  await open(page, 'pdf', 'image', 'csv', 'eml');
  await page.goto('/app.html#/t/merge');
  await page.getByRole('button', { name: 'Объединить: 4 файла' }).click();
  await expect(page.locator('.results h2')).toContainText('Готово: 1 файл');
  await page.getByRole('button', { name: 'На стол' }).click();
  const r = await page.evaluate(async (h) => (await import(h)).deskTexts(), HARNESS);
  const joined = r['Объединённый документ.pdf'] ?? Object.values(r).at(-1);
  for (const word of ['Договор поставки', 'Анна', 'второе', 'Договор во вложении']) expect(joined).toContain(word);
});

test('письмо ложится на лист правильно, даже если скрытая рамка получила ширину не сразу', async ({ page }) => {
  // Safari раздаёт рамкам размеры отложенной задачей. Здесь та же задержка сделана нарочно: первые полсекунды рамка нулевой ширины
  await page.addInitScript(() => {
    const put = Element.prototype.append;
    Element.prototype.append = function (this: Element, ...a: (Node | string)[]) {
      const f = a[0];
      if (!(f instanceof HTMLIFrameElement) || f.style.visibility !== 'hidden') return put.apply(this, a);
      const { width } = f.style;
      f.style.width = '0px';
      put.apply(this, a);
      setTimeout(() => (f.style.width = width), 500);
    };
  });
  await open(page, 'eml');
  await page.goto('/app.html#/t/email-to-pdf');
  await page.locator('.btn.main').last().click();
  await expect(page.locator('.results h2')).toContainText('Готово: 1 файл');
  await page.getByRole('button', { name: 'На стол' }).click();
  const r = await page.evaluate(async (h) => (await import(h)).deskTexts(), HARNESS);
  expect(Object.values(r).at(-1)).toContain('Договор во вложении');
});
