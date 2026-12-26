import { devices, expect, test, type Page } from '@playwright/test';
import { within } from './bench';

const open = async (page: Page, at = '/ru/') => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(at);
  return errors;
};

test('печать опускается на договор, ставится нажатием и стирается', async ({ page }) => {
  const errors = await open(page);
  const first = page.locator('.imprint.first');
  await expect(first).toHaveCSS('opacity', '1', within(6));
  const sheet = page.locator('#contract');
  await sheet.click({ position: { x: 420, y: 60 } });
  await expect(page.locator('.extra')).toHaveCount(1);
  await page.locator('#stamper').press('Enter');
  await expect(page.locator('.extra')).toHaveCount(2);
  await page.getByRole('button', { name: 'Стереть лишние' }).click();
  await expect(page.locator('.extra')).toHaveCount(0);
  await expect(first).toBeVisible();
  expect(errors).toEqual([]);
});

test('без движения печать сразу стоит на месте', async ({ browser }) => {
  const page = await (await browser.newContext({ reducedMotion: 'reduce' })).newPage();
  await open(page);
  await expect(page.locator('.imprint.first')).toHaveCSS('opacity', '1');
  await expect(page.locator('#stamper')).not.toHaveClass(/up|down/);
});

test('конструктор рисует печать с введённым названием, она двигается и меняет наложение', async ({ page }) => {
  await open(page);
  const img = page.locator('#stuck img');
  const before = await img.getAttribute('src');
  await page.getByLabel('В середине').fill('Ромашка');
  // Страница ещё плавно едет к полю. click дожидается, пока она остановится, а с force он попал бы мимо
  await page.locator('.inks label', { hasText: 'Красные' }).click();
  await expect(page.getByLabel('Красные')).toBeChecked();
  await expect(img).not.toHaveAttribute('src', before!);
  await expect(img).toHaveAttribute('src', /^blob:/);
  // Красные чернила действительно красные. Печать перерисовывается дважды: сначала с новым названием, потом с новым цветом
  await expect.poll(() => img.evaluate(async (i: HTMLImageElement) => {
    await i.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 100;
    const g = c.getContext('2d')!;
    g.drawImage(i, 0, 0, 100, 100);
    const d = g.getImageData(0, 0, 100, 100).data;
    let [r, b] = [0, 0];
    for (let k = 0; k < d.length; k += 4) if (d[k + 3] > 100) { r += d[k]; b += d[k + 2]; }
    return r / Math.max(1, b);
  })).toBeGreaterThan(3);
  await page.locator('#modes label', { hasText: 'Разница' }).click();
  await expect(page.locator('#stuck')).toHaveCSS('mix-blend-mode', 'difference');
  const a = (await page.locator('#stuck').boundingBox())!;
  await page.locator('#stuck').press('ArrowLeft');
  await expect.poll(async () => (await page.locator('#stuck').boundingBox())!.x).toBeLessThan(a.x - 5);
  // hover дожидается, пока страница перестанет прокручиваться, иначе мышь промахнётся
  await page.locator('#stuck').hover();
  const b = (await page.locator('#stuck').boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 120, b.y + b.height / 2 + 40, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await page.locator('#stuck').boundingBox())!.x).toBeLessThan(b.x - 100);
});

test('в отмеченное место ставится подпись, список говорит, кто уже подписал', async ({ page }) => {
  const errors = await open(page);
  const rows = page.locator('#signers li');
  await expect(rows).toHaveText([/А\. С\. Петрова\s*подписано/, /М\. Ю\. Орлов\s*ждёт подписи/]);
  const spot = page.getByRole('button', { name: 'Подпись, М. Ю. Орлов' });
  await expect(spot).toHaveAttribute('aria-pressed', 'false');
  await spot.click();
  await expect(spot).toHaveAttribute('aria-pressed', 'true');
  await expect(rows.nth(1)).toHaveText(/подписано/);
  await spot.press('Space');
  await expect(rows.nth(1)).toHaveText(/ждёт подписи/);
  await expect(page.getByRole('link', { name: 'Запросить подписи', exact: true }).first()).toHaveAttribute('href', /app\.html#\/t\/ask-signatures$/);
  expect(errors).toEqual([]);
});

test('листок и его перевод видны рядом, на телефоне второй пролистывается', async ({ page }) => {
  await open(page);
  const pair = page.getByRole('group', { name: 'Листок до перевода и после' });
  await pair.scrollIntoViewIfNeeded();
  const sheets = pair.locator('img');
  await expect(sheets).toHaveCount(2);
  for (const i of [0, 1]) await expect.poll(() => sheets.nth(i).evaluate((x: HTMLImageElement) => x.complete && x.naturalWidth)).toBe(1190);
  const [a, b] = [(await sheets.nth(0).boundingBox())!, (await sheets.nth(1).boundingBox())!];
  expect(Math.abs(a.y - b.y)).toBeLessThan(1);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(() => pair.evaluate((x) => x.scrollWidth - x.clientWidth)).toBeGreaterThan(150);
  // Пролистывается плитка, а не страница
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('шапка размывает то, что под ней', async ({ page }) => {
  await open(page);
  // Стекло видит страницу, только пока у шапки нет имени для перехода: такое имя отрезает её от всего, что ниже
  await expect(page.locator('.bar')).toHaveCSS('view-transition-name', 'none');
  expect(await page.locator('.bar').evaluate((x) => getComputedStyle(x, '::before').backdropFilter)).toContain('blur');
});

test('поиск по скану подсвечивает слова, инструменты находятся по народным названиям', async ({ page }) => {
  await open(page);
  await expect(page.locator('#scan-count')).toHaveText('Нашлось 2 места');
  await page.getByRole('button', { name: 'Соколов' }).click();
  await expect(page.locator('#scan-count')).toHaveText('Нашлось 2 места');
  await page.getByLabel('Найти на скане').fill('31 января');
  await expect(page.locator('#scan-count')).toHaveText('Нашлось 1 место');
  await expect(page.locator('#scan-words i')).toHaveCount(2);
  await page.getByLabel('Найти на скане').fill('жираф');
  await expect(page.locator('#scan-count')).toContainText('Такого на скане нет');
  const find = page.getByLabel('Что нужно сделать?');
  await find.fill('склеить');
  await expect(page.locator('#tools-found li').first()).toContainText('Объединить');
  await find.fill('ъъъ');
  await expect(page.locator('#tools-none')).toBeVisible();
  await find.fill('пароль');
  await find.press('Enter');
  await expect(page).toHaveURL(/app\.html#\/t\/(protect|unlock)$/);
});

test('в разделе «Скачать» выделен файл для своей системы', async ({ browser }) => {
  const computers = [
    ['Win32', 'x86', 'Установщик', 'Listo-Setup.exe'],
    ['MacIntel', 'arm', 'Чип Apple', 'Listo-Mac-arm64.dmg'],
    ['MacIntel', 'x86', 'Intel', 'Listo-Mac-x64.dmg'],
    ['Linux x86_64', 'x86', 'Ubuntu, Debian', 'Listo-Linux.deb'],
  ] as const;
  const context = await browser.newContext({ locale: 'ru-RU' });
  for (const [platform, architecture, name, file] of computers) {
    const page = await context.newPage();
    await page.addInitScript(([platform, architecture]) => {
      Object.defineProperty(navigator, 'platform', { get: () => platform });
      Object.defineProperty(navigator, 'userAgentData', { get: () => ({ getHighEntropyValues: async () => ({ architecture }) }) });
    }, [platform, architecture]);
    const errors = await open(page);
    const best = page.locator('.files .go');
    await expect(best).toHaveText(name);
    await expect(best).toHaveAttribute('href', `https://github.com/DoniKhodjaev/listo/releases/latest/download/${file}`);
    expect(errors).toEqual([]);
  }
  // Телефону программу не предлагаем
  const phone = await (await browser.newContext({ ...devices['iPhone 15'], locale: 'ru-RU' })).newPage();
  await open(phone);
  await expect(phone.locator('.files .go')).toHaveText('Открыть Listo');
});

test('файл с сайта оказывается на столе программы', async ({ page }) => {
  await open(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Выбрать файлы' }).click();
  await (await chooser).setFiles([{ name: 'Заметка.txt', mimeType: 'text/plain', buffer: Buffer.from('Привет') }, { name: 'Вторая.md', mimeType: 'text/markdown', buffer: Buffer.from('# Привет') }]);
  await expect(page).toHaveURL(/app\.html$/);
  await expect(page.locator('.fsheet')).toHaveCount(2);
  await expect(page.locator('.fsheet').first()).toContainText('Заметка.txt');
  // Второй раз те же файлы не появляются
  await page.goto('/app.html');
  await expect(page.locator('.fsheet')).toHaveCount(2);
});

test('образец открывается по ссылке', async ({ page }) => {
  await open(page);
  await page.getByRole('link', { name: 'Открыть образец договора' }).click();
  await expect(page.locator('.fsheet')).toContainText('Договор поставки № 18.pdf');
  await expect(page).toHaveURL(/app\.html#\/$/);
  // По той же ссылке второй раз: образец уже на столе, копия не нужна
  await open(page);
  await page.goto('/app.html#/sample');
  await expect(page).toHaveURL(/app\.html#\/$/);
  await expect(page.locator('.fsheet')).toHaveCount(1);
});

test('на телефоне меню открывается и ведёт к разделу, разделы инструментов свёрнуты', async ({ browser, browserName }) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: browserName !== 'firefox' })).newPage();
  await open(page);
  await expect(page.getByRole('link', { name: 'Сканы' })).toBeHidden();
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByRole('link', { name: 'Сканы' }).click();
  await expect(page.getByRole('link', { name: 'Сканы' })).toBeHidden();
  await expect(page.locator('#scan')).toBeInViewport();
  await expect(page.getByRole('link', { name: 'Водяной знак' })).toBeHidden();
  await page.locator('summary', { hasText: 'Оформление и правка' }).click();
  await expect(page.getByRole('link', { name: 'Водяной знак' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('язык выбирается по браузеру, меняется ссылкой и запоминается вместе с программой', async ({ browser }) => {
  const page = await (await browser.newContext({ locale: 'ru-RU' })).newPage();
  // Русского читателя с английской страницы переводит на русскую
  await page.goto('/');
  await expect(page).toHaveURL(/\/ru\/$/);
  await expect(page.locator('h1')).toContainText('Файлы остаются у');
  await page.locator('.bar .tongue').click();
  await expect(page).toHaveURL(/localhost:\d+\/$/);
  await expect(page.locator('h1')).toContainText('Your files stay');
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  // Выбор человека сильнее языка браузера, и программа открывается на нём же
  await page.reload();
  await expect(page.locator('h1')).toContainText('Your files stay');
  await page.goto('/ru/');
  await expect(page).toHaveURL(/localhost:\d+\/$/);
  await page.getByRole('link', { name: 'Open Listo' }).first().click();
  await expect(page.locator('h1')).toContainText('PDF');
  await expect(page.getByRole('link', { name: 'Workflows' }).first()).toBeVisible();
});

test('на английской странице нет русских слов, и всё на ней работает', async ({ browser }) => {
  const page = await (await browser.newContext({ locale: 'en-US' })).newPage();
  const errors = await open(page, '/');
  await expect(page.locator('.imprint.first')).toHaveCSS('opacity', '1', within(6));
  const words = await page.evaluate(() => {
    // Буква «Я» в значке перевода не слово
    const icons = [...document.querySelectorAll('svg text')].map((e) => e.textContent);
    const text = document.body.innerText.split('\n').filter((l) => !icons.includes(l.trim())).join(' ') + [...document.querySelectorAll('[aria-label],[placeholder],[alt]')].map((e) => ['aria-label', 'placeholder', 'alt'].map((a) => e.getAttribute(a) ?? '').join(' ')).join(' ');
    return [...new Set(text.match(/[а-яё]+/gi) ?? [])];
  });
  expect(words).toEqual(['Русский']);
  await expect(page.locator('#scan-count')).toHaveText('Found in 3 places');
  await page.getByRole('button', { name: '31 January' }).click();
  await expect(page.locator('#scan-count')).toHaveText('Found in 1 place');
  await page.getByPlaceholder('What do you need to do?').fill('merge');
  await expect(page.locator('#tools-found li').first()).toContainText('Merge');
  await page.locator('#stamper').press('Enter');
  await expect(page.locator('.extra')).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear extra stamps' }).click();
  await expect(page.locator('.extra')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('тёмная тема включается кнопкой, меняет снимки и доходит до программы', async ({ page }) => {
  await open(page);
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Тёмная тема' }).click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('figure[data-for=editor] .on-dark img')).toBeVisible();
  await expect(page.locator('figure[data-for=editor] .on-light img')).toBeHidden();
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.goto('/app.html');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.goto('/ru/');
  await page.getByRole('radio', { name: 'Как в системе' }).check();
  await expect(root).toHaveAttribute('data-theme', 'light');
});

test('снимки программы переключаются', async ({ page }) => {
  await open(page);
  for (const [name, id] of [['Страницы', 'pages'], ['Стол', 'home'], ['Сценарий', 'workflow'], ['Редактор', 'editor']]) {
    await page.getByRole('radio', { name, exact: true }).check();
    await expect(page.locator(`figure[data-for=${id}] .on-light img`)).toBeVisible();
    await expect(page.locator('.show figure:visible')).toHaveCount(1);
  }
});
