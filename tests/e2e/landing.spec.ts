import { devices, expect, test, type Page } from '@playwright/test';
import { LANGS } from '../../src/i18n/list';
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
    // Картинку как раз сменили на следующую: спросим ещё раз
    if (await i.decode().then(() => false, () => true)) return 0;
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

/** Что на листе сейчас отмечено этим цветом или этой линией */
const marked = (page: Page, by: string) => page.locator('#read-sheet').evaluate((sheet, by) => [...sheet.querySelectorAll('i')].filter((x) => (by.startsWith('#') ? x.style.getPropertyValue('--mark') === by : x.classList.contains(by))).map((x) => x.textContent).join(''), by);

test('маркером ведут по словам, щелчок отмечает предложение, ответ ложится в переписку', async ({ page }) => {
  const errors = await open(page);
  const sheet = page.locator('#read-sheet');
  await sheet.scrollIntoViewIfNeeded();
  expect(await marked(page, '#ffe066')).toBe('в течение десяти рабочих дней');
  const undo = page.getByRole('button', { name: 'Вернуть как было' });
  await expect(undo).toBeHidden();

  // Маркер ложится ровно от слова до слова, даже если рука ушла между строк
  await page.getByRole('radio', { name: 'Зелёный' }).check();
  const word = async (text: string) => (await sheet.locator('i').getByText(text, { exact: true }).boundingBox())!;
  const [a, b] = [await word('Товар'), await word('адресу:')];
  await page.mouse.move(a.x + 4, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 4, b.y + b.height + 3, { steps: 6 });
  await page.mouse.up();
  expect(await marked(page, '#a6e3a1')).toBe('Товар доставляется по адресу:');

  // Щелчок берёт предложение целиком, второй снимает
  const line = page.getByRole('option', { name: /^Контактный телефон/ });
  await expect(line).toHaveAttribute('aria-selected', 'false');
  await line.click();
  await expect(line).toHaveAttribute('aria-selected', 'true');
  expect(await marked(page, '#a6e3a1')).toContain('sklad@example.com.');
  await line.click();
  await expect(line).toHaveAttribute('aria-selected', 'false');

  // Ластик снимает и цвет, и линию
  await page.getByRole('radio', { name: 'Ластик' }).check();
  await page.getByRole('option', { name: /^3\.2\./ }).click();
  expect(await marked(page, 'underline')).toBe('');

  // Цвет есть только у маркера: выбрали цвет, значит, взяли маркер
  await page.getByRole('radio', { name: 'Голубой' }).check();
  await expect(page.getByRole('radio', { name: 'Маркер', exact: true })).toBeChecked();

  // С клавиатуры
  await page.getByRole('radio', { name: 'Зачеркнуть' }).check();
  await page.getByRole('option', { name: /^2\. Сроки/ }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  expect(await marked(page, 'strike')).toBe('2.1. Поставка осуществляется в течение десяти рабочих дней после получения предоплаты в размере 30% от суммы Договора.');

  await page.getByRole('textbox', { name: 'Ответить' }).fill('Согласен');
  await page.keyboard.press('Enter');
  await expect(page.locator('#talk li')).toHaveCount(3);
  await expect(page.locator('#talk li').last()).toHaveText('ВыСогласен');

  await undo.click();
  await expect(undo).toBeHidden();
  await expect(page.locator('#talk li')).toHaveCount(2);
  expect([await marked(page, '#ffe066'), await marked(page, '#a6e3a1'), await marked(page, 'strike'), await marked(page, 'underline')]).toEqual(['в течение десяти рабочих дней', '', '', 'обстоятельствами непреодолимой силы.']);
  await expect(page.getByRole('link', { name: 'Открыть свой PDF', exact: true }).first()).toHaveAttribute('href', /app\.html/);
  expect(errors).toEqual([]);
});

test('на телефоне палец вбок ведёт маркер, а вниз листает страницу', { tag: '@chrome' }, async ({ browser }) => {
  const page = await (await browser.newContext({ ...devices['Pixel 7'], locale: 'ru-RU' })).newPage();
  await open(page);
  const sheet = page.locator('#read-sheet');
  await sheet.evaluate((x) => x.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const cdp = await page.context().newCDPSession(page);
  const swipe = async (from: [number, number], to: [number, number]) => {
    const at = ([x, y]: [number, number]) => [{ x, y, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from) });
    for (let k = 1; k <= 8; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at([from[0] + ((to[0] - from[0]) * k) / 8, from[1] + ((to[1] - from[1]) * k) / 8]) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const word = async (text: string) => (await sheet.locator('i').getByText(text, { exact: true }).boundingBox())!;
  await page.getByRole('radio', { name: 'Зелёный' }).check({ force: true });
  const [a, b] = [await word('Товар'), await word('доставляется')];
  await swipe([a.x + 4, a.y + 9], [b.x + b.width - 4, b.y + 9]);
  expect(await marked(page, '#a6e3a1')).toBe('Товар доставляется');

  const [top, marks] = [await page.evaluate(() => scrollY), await marked(page, '#a6e3a1')];
  await swipe([a.x + 40, a.y + 150], [a.x + 44, a.y - 60]);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(top + 60);
  expect(await marked(page, '#a6e3a1')).toBe(marks);
  // Ничего не торчит за край экрана
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.context().close();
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
  // Пролистывается плитка, а не страница. Safari пересчитывает ширину страницы не сразу после того, как окно сжали.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('шапка размывает то, что под ней', async ({ page }) => {
  await open(page);
  // Стекло видит страницу, только пока у шапки нет имени для перехода: такое имя отрезает её от всего, что ниже
  await expect(page.locator('.bar')).toHaveCSS('view-transition-name', 'none');
  expect(await page.locator('.bar').evaluate((x) => getComputedStyle(x, '::before').backdropFilter)).toContain('blur');
});

test('поиск по скану подсвечивает слова, инструменты находятся по народным названиям', async ({ page }) => {
  await open(page);
  await expect(page.locator('#scan-count')).toHaveText('Совпадений: 2');
  await page.getByRole('button', { name: 'Соколов' }).click();
  await expect(page.locator('#scan-count')).toHaveText('Совпадений: 2');
  await page.getByLabel('Найти на скане').fill('31 января');
  await expect(page.locator('#scan-count')).toHaveText('Совпадений: 1');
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

test('на телефоне у сравнения виден заголовок: его строки не читаются как продолжение того, что готовится', async ({ page }) => {
  await open(page);
  const title = page.locator('.ways caption');
  const width = () => title.evaluate((e) => Math.round(e.getBoundingClientRect().width));
  await expect(page.locator('.next + .ways')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(title).toHaveText('Что добавляет программа');
  await expect.poll(width).toBeGreaterThan(200);
  // На широком экране столбцы подписаны, и заголовок остаётся только для чтения с экрана
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(width).toBe(1);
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

test('файл не читается или пуст: сайт говорит об этом и никуда не уходит', async ({ page }) => {
  await page.addInitScript(() => { const read = Blob.prototype.arrayBuffer; File.prototype.arrayBuffer = function () { return this.name === 'Занят.txt' ? Promise.reject(new DOMException('', 'NotReadableError')) : read.call(this); }; });
  await open(page);
  const choose = async (...names: string[]) => {
    const [box] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Выбрать файлы' }).click()]);
    await box.setFiles(names.map((name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(name === 'Пустой.txt' ? '' : 'Привет') })));
  };
  await choose('Заметка.txt', 'Занят.txt');
  await expect(page.locator('#drop-state')).toContainText('Не удалось прочитать «Занят.txt»');
  await choose('Пустой.txt');
  await expect(page.locator('#drop-state')).toContainText('Файл «Пустой.txt» пустой');
  await expect(page).toHaveURL(/\/ru\/$/);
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

/** Браузер, который старше поповера: Chrome до 114, Safari до 17, Firefox до 125. Незнакомый селектор он выбрасывает вместе со всем правилом, а незнакомый атрибут не замечает */
const beforePopover = async (page: Page) => {
  await page.addInitScript(() => { for (const k of ['popover', 'showPopover', 'hidePopover', 'togglePopover']) Reflect.deleteProperty(HTMLElement.prototype, k); });
  await page.route('**/*', async (r) => {
    const type = r.request().resourceType();
    if (!['document', 'stylesheet', 'script'].includes(type)) return r.fallback();
    const response = await r.fetch();
    const text = (await response.text()).replaceAll(':popover-open', ':unheard-of');
    await r.fulfill({ response, body: type === 'document' ? text.replace(/ popover(?=target=|[ >])/g, ' data-popover') : text });
  });
};

for (const old of [false, true]) test(`на телефоне меню не лежит на ролике, открывается кнопкой и закрывается${old ? ', и в браузере без поповера тоже' : ''}`, async ({ browser, browserName }) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 720 }, hasTouch: true, isMobile: browserName !== 'firefox' })).newPage();
  if (old) await beforePopover(page);
  const errors = await open(page);
  const button = page.getByRole('button', { name: 'Меню' });
  const link = page.locator('#menu').getByRole('link', { name: 'Сканы' });
  await expect(link).toBeHidden();
  await plays(page);
  await page.locator('#film').getByRole('link', { name: 'Смотреть ролик' }).tap();
  await expect(page.locator('#film video')).toBeVisible();
  // Кнопка и открывает, и закрывает
  await button.tap();
  await expect(link).toBeVisible();
  await button.tap();
  await expect(link).toBeHidden();
  await button.tap();
  await page.keyboard.press('Escape');
  await expect(link).toBeHidden();
  // Касание мимо меню, по ролику. Плеер не отдаёт странице щелчок, поэтому при открытом меню касание проходит сквозь него.
  // По кнопке здесь касание по точке: tap() у кнопки двигает страницу
  await page.locator('#film video').evaluate((v) => v.scrollIntoView({ block: 'end', behavior: 'instant' }));
  const under = () => page.evaluate(() => document.elementFromPoint(195, 700)!.tagName);
  expect(await under()).toBe('VIDEO');
  const at = (await button.boundingBox())!;
  await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
  await expect(link).toBeVisible();
  expect(await under()).not.toBe('VIDEO');
  await page.touchscreen.tap(195, 700);
  await expect(link).toBeHidden();
  expect(await under()).toBe('VIDEO');
  await button.tap();
  await link.tap();
  await expect(link).toBeHidden();
  await expect(page.locator('#scan')).toBeInViewport();
  expect(errors).toEqual([]);
});

test('телефон лежит на боку: меню выше экрана, но до последней строки можно долистать', async ({ browser, browserName }) => {
  const page = await (await browser.newContext({ viewport: { width: 664, height: 390 }, hasTouch: true, isMobile: browserName !== 'firefox' })).newPage();
  await open(page);
  await page.getByRole('button', { name: 'Меню' }).tap();
  const last = page.locator('#menu a').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
});

test('язык выбирается по браузеру, меняется в списке и запоминается вместе с программой', async ({ browser }) => {
  const page = await (await browser.newContext({ locale: 'ru-RU' })).newPage();
  // Русского читателя с английской страницы переводит на русскую
  await page.goto('/');
  await expect(page).toHaveURL(/\/ru\/$/);
  await expect(page.locator('h1')).toContainText('Правьте, переводите');
  const menu = page.locator('#tongue');
  await menu.locator('summary').click();
  await expect(menu.getByRole('link')).toHaveText(LANGS.map(([, title]) => title));
  await expect(menu.locator('[aria-current]')).toHaveText('Русский');
  await menu.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL(/localhost:\d+\/$/);
  await expect(page.locator('h1')).toContainText('Edit, translate');
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  // Выбор человека сильнее языка браузера, и программа открывается на нём же
  await page.reload();
  await expect(page.locator('h1')).toContainText('Edit, translate');
  await page.goto('/ru/');
  await expect(page).toHaveURL(/localhost:\d+\/$/);
  await page.getByRole('link', { name: 'Open Listo' }).first().click();
  await expect(page.locator('h1')).toContainText('PDF');
  await expect(page.getByRole('link', { name: 'Workflows' }).first()).toBeVisible();
});

test('с английской страницы переводит на язык браузера, если сайт его знает', async ({ browser }) => {
  await Promise.all([['de-AT', 'de'], ['es-MX', 'es'], ['fr-CA', 'fr'], ['pt-BR', 'pt'], ['ja-JP', 'en']].map(async ([locale, lang]) => {
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    await page.goto('/privacy.html');
    await expect(page.locator('html')).toHaveAttribute('lang', lang!);
    expect(new URL(page.url()).pathname).toBe(lang === 'en' ? '/privacy.html' : `/${lang}/privacy.html`);
    await context.close();
  }));
});

test('список языков закрывается щелчком мимо, клавишей Esc и уходом клавишей Tab', async ({ page }) => {
  await open(page);
  const menu = page.locator('#tongue');
  const summary = menu.locator('summary');
  const german = menu.getByRole('link', { name: 'Deutsch' });
  await summary.click();
  await expect(german).toBeVisible();
  await page.locator('.hero .lead').click();
  await expect(german).toBeHidden();
  await summary.press('Enter');
  await expect(german).toBeVisible();
  await german.press('Escape');
  await expect(german).toBeHidden();
  await expect(summary).toBeFocused();
  await summary.press('Enter');
  await menu.getByRole('link').last().press('Tab');
  await expect(german).toBeHidden();
  await expect(page.locator('#theme')).toBeFocused();
});

const TALK = {
  en: { matches: 'Matches', find: 'merge', tool: 'Merge', clear: 'Clear extra stamps' },
  de: { matches: 'Treffer', find: 'zusammenfügen', tool: 'Zusammenfügen', clear: 'Weitere Stempel entfernen' },
  es: { matches: 'Coincidencias', find: 'unir', tool: 'Unir', clear: 'Quitar los sellos de más' },
  fr: { matches: 'Résultats\u00a0', find: 'fusionner', tool: 'Fusionner', clear: 'Effacer les tampons en trop' },
  pt: { matches: 'Ocorrências', find: 'juntar', tool: 'Juntar', clear: 'Remover os carimbos a mais' },
};
for (const [lang, talk] of Object.entries(TALK)) {
  test(`на странице ${lang} нет русских слов, и всё на ней работает`, async ({ browser }) => {
    const page = await (await browser.newContext({ locale: lang })).newPage();
    const errors = await open(page, lang === 'en' ? '/' : `/${lang}/`);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.locator('.imprint.first')).toHaveCSS('opacity', '1', within(6));
    const words = await page.evaluate(() => {
      // Буква «Я» в значке перевода не слово
      const icons = [...document.querySelectorAll('svg text')].map((e) => e.textContent);
      const text = document.body.innerText + [...document.querySelectorAll('[aria-label],[placeholder],[alt],[title]')].map((e) => ['aria-label', 'placeholder', 'alt', 'title'].map((a) => e.getAttribute(a) ?? '').join(' ')).join(' ');
      return [...new Set(text.match(/[а-яё]+/gi) ?? [])].filter((w) => !icons.includes(w));
    });
    expect(words).toEqual(['Русский']);
    // Слово, с которого начинается поиск, на листе не одно, а число и месяц встречаются раз
    await expect(page.locator('#scan-count')).toHaveText(new RegExp(`^${talk.matches}: ([2-9]|\\d\\d)$`));
    await page.locator('.tries button').last().click();
    await expect(page.locator('#scan-count')).toHaveText(`${talk.matches}: 1`);
    await page.locator('#tools-form input').fill(talk.find);
    await expect(page.locator('#tools-found li').first()).toContainText(talk.tool);
    await page.locator('#stamper').press('Enter');
    await expect(page.locator('.extra')).toHaveCount(1);
    await page.getByRole('button', { name: talk.clear }).click();
    await expect(page.locator('.extra')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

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

/** Что видно о ролике снаружи: какой файл играет, какие субтитры есть и какие включены */
const reel = (page: Page) => page.locator('#film video').evaluate((v: HTMLVideoElement) => ({
  file: new URL(v.currentSrc || v.src).pathname, controls: v.controls, inline: v.playsInline, going: !v.paused,
  has: [...v.textTracks].map((t) => t.language), on: [...v.textTracks].filter((t) => t.mode === 'showing').map((t) => t.language),
}));
/** Бывают сборки браузеров без H.264. Ролик в них вечно загружается, и проверяется всё, кроме самого показа. Спрашивать до нажатия */
const plays = async (page: Page) => {
  const can = await page.evaluate(() => !!document.createElement('video').canPlayType('video/mp4; codecs="avc1.64002A, mp4a.40.2"'));
  if (!can) await page.route('**/film/*.mp4', () => {});
  return can;
};

test('ролик не качается, пока не попросят, и играет на своём месте с субтитрами на языке страницы', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/film/')) asked.push(r.url()); });
  const errors = await open(page);
  const film = page.locator('#film');
  await film.scrollIntoViewIfNeeded();
  await expect(film.getByRole('heading')).toContainText('74');
  await expect.poll(() => film.locator('.on-light img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1920);
  expect(asked).toEqual([]);
  const before = (await film.locator('.reel').boundingBox())!;
  const can = await plays(page);
  await film.getByRole('link', { name: 'Смотреть ролик' }).click();
  await expect(film.locator('video')).toBeFocused();
  await expect(film.getByRole('link')).toBeHidden();
  // Свои субтитры страница включает, когда ролик открылся
  await expect.poll(() => reel(page)).toEqual({ file: '/film/listo.mp4', controls: true, inline: true, going: true, has: LANGS.map(([code]) => code), on: can ? ['ru'] : expect.any(Array) });
  // Плеер встал на место обложки: рамка та же, и страница под ней не дёрнулась
  const after = (await film.locator('.reel').boundingBox())!;
  expect(after.width).toBeCloseTo(before.width, 1);
  expect(after.height).toBeCloseTo(before.height, 1);
  // Ролик со всех сторон заходит под край рамки. Встань он с ней вровень, при дробных размерах она просвечивала бы полоской.
  // Меряем разом: страница в это время плавно едет к ролику
  expect(await film.locator('.reel').evaluate((e) => {
    const out = e.getBoundingClientRect(), film = e.querySelector('video')!.getBoundingClientRect();
    return [out.left - film.left, out.top - film.top, film.right - out.right, film.bottom - out.bottom].map(Math.round);
  })).toEqual([2, 2, 2, 2]);
  // Из-за этого рамку есть куда прокрутить, и браузер так и делает, когда с клавиатуры доходят до кнопок у самого края
  await film.locator('.reel').evaluate((e) => { e.scrollTop = 2; });
  await expect.poll(() => film.locator('.reel').evaluate((e) => e.scrollTop)).toBe(0);
  if (can) {
    await expect.poll(() => film.locator('video').evaluate((v: HTMLVideoElement) => Math.round(v.duration))).toBe(74);
    // Под плеером не осталось ни обложки, ни чёрной подложки: на скруглённых углах просвечивает и то и другое
    await expect(film.locator('.on-light img')).toBeHidden();
    expect(await film.locator('video').evaluate((v) => getComputedStyle(v).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    // Сам показ ждать не будем: на сервере без звуковой карты он может и стоять. Перемотаем туда, где голос о языках молчит
    await film.locator('video').evaluate((v: HTMLVideoElement) => { v.pause(); v.currentTime = 34.6; });
    await expect.poll(() => film.locator('video').evaluate((v: HTMLVideoElement) => [...v.textTracks].flatMap((t) => [...(t.activeCues ?? [])]).map((c) => (c as VTTCue).text).join()), { timeout: 15_000 }).toBe('Читает сканы на 59 языках.');
  }
  expect(errors).toEqual([]);
});

test('на английской странице субтитры есть, но человек включает их сам', async ({ browser }) => {
  const page = await (await browser.newContext({ locale: 'en' })).newPage();
  await open(page, '/');
  const can = await plays(page);
  await page.getByRole('link', { name: 'Watch the film' }).click();
  // Какие субтитры включить, браузер решает, пока открывает ролик
  if (can) await expect.poll(() => page.locator('#film video').evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 15_000 }).toBeGreaterThan(1);
  expect(await reel(page)).toMatchObject({ file: '/film/listo.mp4', has: LANGS.map(([code]) => code), on: [] });
});

test('субтитры на языке страницы включаются и в браузере, который не хочет показывать их сам', async ({ page }) => {
  // Так ведёт себя Safari, когда субтитры в настройках телефона или компьютера не включены: на default он не смотрит
  await page.addInitScript(() => Object.defineProperty(HTMLTrackElement.prototype, 'default', { get: () => false, set: () => {} }));
  await open(page, '/de/');
  test.skip(!(await plays(page)), 'Включаются они, когда ролик открылся, а H.264 здесь нет');
  await page.getByRole('link', { name: 'Film ansehen' }).click();
  await expect.poll(() => reel(page)).toMatchObject({ on: ['de'] });
});

test('браузер переключил субтитры, пока открывал ролик: страница возвращает свои, а выбор человека не трогает', async ({ page }) => {
  // Так делает Safari на iPhone, где язык не тот, что у страницы: решает ещё раз, когда узнаёт язык звука
  await page.addInitScript(() => {
    document.addEventListener('loadeddata', (e) => { for (const t of (e.target as HTMLVideoElement).textTracks) t.mode = t.language === 'fr' ? 'showing' : 'disabled'; }, true);
    document.addEventListener('playing', () => { document.documentElement.dataset.film = 'playing'; }, true);
  });
  await open(page, '/de/');
  test.skip(!(await plays(page)), 'Включаются они, когда ролик открылся, а H.264 здесь нет');
  await page.getByRole('link', { name: 'Film ansehen' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-film', 'playing');
  expect(await reel(page)).toMatchObject({ on: ['de'] });
  // Человек выбрал другие субтитры, остановил ролик и пустил дальше
  await page.locator('#film video').evaluate(async (v: HTMLVideoElement) => {
    for (const t of v.textTracks) t.mode = t.language === 'es' ? 'showing' : 'disabled';
    v.pause();
    delete document.documentElement.dataset.film;
    await v.play();
  });
  await expect(page.locator('html')).toHaveAttribute('data-film', 'playing');
  expect(await reel(page)).toMatchObject({ on: ['es'] });
});

test('на телефоне ролик вертикальный, помещается на экран и начинается с касания', async ({ browser, browserName }) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: browserName !== 'firefox' })).newPage();
  await open(page);
  const film = page.locator('#film');
  await film.scrollIntoViewIfNeeded();
  const box = (await film.locator('.reel').boundingBox())!;
  expect(box.height / box.width).toBeCloseTo(16 / 9, 1);
  expect(box.height).toBeLessThan(664);
  const can = await plays(page);
  await film.getByRole('link', { name: 'Смотреть ролик' }).tap();
  await expect.poll(() => reel(page)).toMatchObject({ file: '/film/listo-phone.mp4', inline: true, on: can ? ['ru'] : expect.any(Array) });
  // Телефон повернули посреди ролика: он становится меньше, но края не обрезаются
  await page.setViewportSize({ width: 664, height: 390 });
  await expect.poll(async () => (await film.locator('.reel').boundingBox())!.height).toBeLessThan(390);
  expect(await film.locator('video').evaluate((v) => getComputedStyle(v).objectFit)).toBe('contain');
  // Телефон лежит на боку: там удобнее широкий
  const flat = await (await browser.newContext({ viewport: { width: 664, height: 390 }, hasTouch: true, isMobile: browserName !== 'firefox' })).newPage();
  await open(flat);
  const wide = (await flat.locator('#film .reel').boundingBox())!;
  expect(wide.width / wide.height).toBeCloseTo(16 / 9, 1);
  expect(wide.height).toBeLessThan(390);
  await plays(flat);
  await flat.getByRole('link', { name: 'Смотреть ролик' }).tap();
  expect(await reel(flat)).toMatchObject({ file: '/film/listo.mp4' });
});

test('ролик не открылся: страница говорит об этом, и можно нажать ещё раз', async ({ page }) => {
  await page.route('**/film/*.mp4', (r) => r.abort());
  await open(page);
  const film = page.locator('#film');
  // Экранный диктор прочтёт сообщение, только если место для него было на странице заранее
  await expect(film.getByRole('status')).toHaveCount(1);
  await film.getByRole('link', { name: 'Смотреть ролик' }).click();
  await expect(film.getByRole('status')).toContainText('Ролик не открылся');
  await expect(film.locator('video')).toHaveCount(0);
  await expect(film.getByRole('link', { name: 'Смотреть ролик' })).toBeFocused();
  await page.unroute('**/film/*.mp4');
  const can = await plays(page);
  await film.getByRole('link', { name: 'Смотреть ролик' }).click();
  await expect(film.locator('video')).toBeVisible();
  await expect(film.getByRole('status')).toBeEmpty();
  // Связь может пропасть и посреди ролика: на его место возвращаются обложка и кнопка
  if (can) await expect(film.locator('.on-light img')).toBeHidden();
  await film.locator('video').dispatchEvent('error');
  await expect(film.locator('.on-light img')).toBeVisible();
  await expect(film.getByRole('link', { name: 'Смотреть ролик' })).toBeVisible();
});

test('без скриптов кнопка ролика открывает сам файл', async ({ browser, request }) => {
  const page = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
  await page.goto('/fr/');
  const href = await page.getByRole('link', { name: 'Voir la vidéo' }).evaluate((a: HTMLAnchorElement) => a.href);
  const answer = await request.head(href);
  expect([answer.status(), answer.headers()['content-type']]).toEqual([200, 'video/mp4']);
});

test('снимки программы переключаются', async ({ page }) => {
  await open(page);
  for (const [name, id] of [['Просмотр', 'viewer'], ['Страницы', 'pages'], ['Стол', 'home'], ['Редактор', 'editor']]) {
    await page.getByRole('radio', { name, exact: true }).check();
    await expect(page.locator(`figure[data-for=${id}] .on-light img`)).toBeVisible();
    await expect(page.locator('.show figure:visible')).toHaveCount(1);
  }
});

test('на любом языке и при любой ширине шапка помещается в строку, а страница не едет вбок', { tag: '@chrome' }, async ({ browser }) => {
  test.setTimeout(180_000);
  const all = [320, 360, 390, 430, 540, 620, 621, 700, 701, 768, 820, 860, 861, 940, 1000, 1001, 1024, 1060, 1080, 1100, 1140, 1180, 1200, 1280, 1366, 1440, 1920];
  // Шапка у страниц с текстом одна, поэтому все ширины проверяет одна из них, а остальные только те, где текст меняет вид
  const few = [320, 360, 390, 620, 621, 768, 1024, 1440];
  const wrong: string[] = [];
  await Promise.all(LANGS.map(async ([lang]) => {
    const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript((lang) => localStorage.setItem('listo.settings', JSON.stringify({ lang })), lang);
    for (const [at, widths] of [['', all], ['privacy.html', all], ['help.html', few], ['security.html', few], ['terms.html', few], ['404.html', few]] as const) {
      await page.goto(`/${lang === 'en' || at === '404.html' ? '' : `${lang}/`}${at}`);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        wrong.push(...await page.evaluate(async (name) => {
          // Сразу после смены ширины часть размеров ещё от прежнего окна
          for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
          const bad: string[] = [];
          const root = document.documentElement;
          if (root.scrollWidth > innerWidth) bad.push(`страница шире окна на ${root.scrollWidth - innerWidth}`);
          const seen = (e: Element) => e.checkVisibility() && e.getBoundingClientRect().width > 0;
          // Соседи в шапке не заходят друг на друга, и каждый в одну строку
          const row = [...document.querySelectorAll('.bar .logo, .bar nav:not(:popover-open) > a, .bar-side > *')].filter(seen).map((e) => [e.textContent!.trim().slice(0, 14) || e.id, e.getBoundingClientRect()] as const);
          row.forEach(([text, r], i) => {
            if (r.left < 0 || r.right > innerWidth) bad.push(`«${text}» за краем`);
            if (r.height > 44) bad.push(`«${text}» в две строки`);
            const next = row[i + 1];
            if (next && next[1].left < r.right + 3) bad.push(`«${text}» заходит на «${next[0]}»`);
          });
          // Кнопки и переключатели не вылезают из своих мест
          for (const e of document.querySelectorAll('.go, .ghost, .seg, .more, .foot a, .read-kit, .modes b, .modes span:not(.mode), .tries button, td, th, dt, dd, .text :is(h1, h2, p, li)')) {
            if (!seen(e)) continue;
            const r = e.getBoundingClientRect();
            const scroller = e.closest('.pair, .contract, .bill, .note, .read-sheet');
            if (!scroller && (r.left < -1 || r.right > innerWidth + 1)) bad.push(`«${e.textContent!.trim().slice(0, 24)}» за краем страницы`);
            if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') bad.push(`«${e.textContent!.trim().slice(0, 24)}» не помещается: ${e.scrollWidth} из ${e.clientWidth}`);
          }
          return bad.map((x) => `${name}: ${x}`);
        }, `${lang}/${at} ${width}`));
      }
    }
    await context.close();
  }));
  expect(wrong).toEqual([]);
});

test('переход к разделу не оставляет под шапкой конец прошлого', async ({ browser }) => {
  const wrong: string[] = [];
  await Promise.all([[1280, 800], [390, 780]].map(async ([width, height]) => {
    const page = await (await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' })).newPage();
    await open(page);
    wrong.push(...await page.evaluate(async (width) => {
      const bad: string[] = [];
      const bar = document.querySelector('header')!.getBoundingClientRect().bottom;
      const ids = [...new Set([...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href')!))].filter((id) => document.querySelector(`section${id}`));
      if (ids.length < 5) bad.push(`ссылок на разделы всего ${ids.length}`);
      for (const id of ids) {
        location.hash = id;
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        const to = document.querySelector(id)!;
        const top = to.getBoundingClientRect().top;
        const title = to.querySelector('h2')!.getBoundingClientRect();
        if (title.top < bar || title.bottom > innerHeight) bad.push(`${id}: заголовка раздела не видно`);
        const walk = document.createTreeWalker(document.querySelector('main')!, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent!.trim() || to.contains(n) || !n.parentElement!.checkVisibility()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          const r = range.getBoundingClientRect();
          if (r.width && r.bottom > bar + 1 && r.top < top) bad.push(`${id}: под шапкой видно «${n.textContent!.trim().slice(0, 30)}»`);
        }
      }
      return bad.map((x) => `${width} ${x}`);
    }, width));
  }));
  expect(wrong).toEqual([]);
});

test('язык, выбранный раньше, чем загрузились скрипты, не теряется', async ({ browser }) => {
  // Немецкий браузер и медленная сеть: страница уже на экране, а скрипты ещё в пути
  const context = await browser.newContext({ locale: 'de-DE' });
  const page = await context.newPage();
  await page.route('**/*', (r) => { if (r.request().resourceType() !== 'script') void r.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page).toHaveURL(/\/de\/$/);
  const visited: string[] = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) visited.push(new URL(f.url()).pathname); });
  for (const [code, name] of [['en', 'English'], ['es', 'Español'], ['pt', 'Português']]) {
    await page.locator('#tongue summary').click();
    await page.locator('#tongue').getByRole('link', { name }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', code!);
  }
  expect(visited).toEqual(['/', '/es/', '/pt/']);
  await context.close();
});

test('на телефоне языки лежат в меню, а на странице о данных в шапке', async ({ browser, browserName }) => {
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: browserName !== 'firefox' });
  const page = await context.newPage();
  await open(page, '/de/');
  await expect(page.locator('#tongue')).toBeHidden();
  await page.getByRole('button', { name: 'Menü' }).click();
  const list = page.locator('#menu').getByRole('group', { name: 'Sprache' });
  await expect(list.getByRole('link')).toHaveText(LANGS.map(([, title]) => title));
  await list.getByRole('link', { name: 'Español' }).click();
  await expect(page).toHaveURL(/\/es\/$/);
  // Пока страница открывается, её высота меняется, и щелчок у самого низа попадает мимо ссылки
  await page.waitForLoadState();
  await page.getByRole('contentinfo').getByRole('link', { name: 'Tus datos' }).click();
  await expect(page).toHaveURL(/\/es\/privacy\.html$/);
  await page.locator('#tongue summary').click();
  await page.locator('#tongue').getByRole('link', { name: 'Português' }).click();
  await expect(page).toHaveURL(/\/pt\/privacy\.html$/);
  await context.close();
});
