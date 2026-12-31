import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { plainPicker } from '../e2e/bench';
import { host } from './static';

/** Страница догрузила свои файлы. На событие networkidle полагаться нельзя: в Firefox оно иногда не приходит, хотя всё давно на месте. */
const settled = (page: Page) => expect.poll(() => page.evaluate(async () => {
  const files = () => performance.getEntriesByType('resource').length;
  const before = files();
  await new Promise((r) => setTimeout(r, 500));
  return document.readyState === 'complete' && document.fonts.status === 'loaded' && files() === before;
}), { timeout: 30_000 }).toBe(true);
const isolated = (page: Page) => expect.poll(() => page.evaluate(() => crossOriginIsolated).catch(() => false), { timeout: 15_000 }).toBe(true);
const filled = async (page: Page, url: string) => {
  await page.goto(`${url}app.html#/settings`);
  await expect(page.getByText('уже работают без интернета')).toBeVisible({ timeout: 40_000 });
};

/** Положить на стол скан: договор из примера, снятый как будто сканером */
const scan = async (page: Page, url: string) => {
  // Открыть программу заново надо до примера: положив его, она сама уходит на главный экран, а Safari из-за этого бросает перезагрузку
  await page.goto(`${url}app.html`);
  await page.goto(`${url}app.html#/sample`);
  // Старый Mac на Intel, занятый соседними проверками, собирает пример дольше пяти секунд
  await expect(page.locator('.fsheet')).toContainText('Договор поставки № 18.pdf', { timeout: 20_000 });
  await page.goto(`${url}app.html#/t/scan-effect`);
  await page.locator('.run .btn.main, .btn.main').last().click();
  await expect(page.locator('.results h2')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'На стол' }).click();
  await expect(page.locator('.fsheet')).toHaveCount(2);
};
const recognized = async (page: Page, url: string) => {
  await page.goto(`${url}app.html#/t/ocr`);
  await page.locator('.btn.main').last().click();
  await expect(page.locator('.results h2')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.results')).toContainText('Распознано: 2 страницы');
};

test('программа открывается, работает и распознаёт текст, когда сервера больше нет', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const site = await host();
  await page.goto(`${site.url}app.html`);
  await isolated(page);
  await filled(page, site.url);
  await site.stop();
  await scan(page, site.url);
  await recognized(page, site.url);
  // Модели для трудных сканов скачать не успели: текст всё равно есть, а о том, что ошибок больше, сказано
  await expect(page.locator('.results')).toContainText('Модель для трудных сканов не загрузилась');
  expect(errors).toEqual([]);
});

test('движок моделей лежит в сборке один раз, и вместе с программой его не качают', () => {
  const list = JSON.parse(/const FILES = (\[.*?\]);/s.exec(readFileSync('dist/sw.js', 'utf8'))![1]) as [string, string, number, string][];
  expect(list.filter(([f]) => f.includes('ort-wasm')).map(([f, , , group]) => [f, group])).toEqual([['vendor/ort/ort-wasm-simd-threaded.wasm', 'nets']]);
});

test('модели для трудных сканов сервер отдаёт один раз, по первой просьбе, и дальше они работают без него', async ({ page }) => {
  const site = await host({}, {}, 'no-store');
  await page.goto(`${site.url}app.html`);
  await isolated(page);
  await filled(page, site.url);
  const models = () => site.hits.filter((x) => /^vendor\/(ocr|ort)\//.test(x)).sort();
  expect(models()).toEqual([]);
  await scan(page, site.url);
  await recognized(page, site.url);
  await expect(page.locator('.results')).not.toContainText('не загрузилась');
  const asked = models();
  expect(asked).toContain('vendor/ocr/lines.onnx');
  expect(asked).toEqual([...new Set(asked)]);
  // Иероглифов на листе не ждали
  expect(asked.join()).not.toContain('han');
  await site.stop();
  await page.goto(`${site.url}app.html`);
  await page.reload();
  await recognized(page, site.url);
  await expect(page.locator('.results')).not.toContainText('не загрузилась');
});

test('с сайта программа открывается сразу с общей памятью, а присланный файл попадает на стол', async ({ page, browserName }) => {
  const site = await host();
  await page.goto(site.url);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.getByRole('link', { name: 'Открыть Listo' }).first().click();
  await expect(page).toHaveURL(/app\.html/);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  // Дальше то, чего Safari сайтам не даёт: файлы из «Поделиться» других программ
  if (browserName === 'webkit') return site.stop();
  await page.evaluate(() => {
    const form = document.createElement('form');
    form.method = 'POST';
    form.enctype = 'multipart/form-data';
    form.action = './share';
    const input = document.createElement('input');
    input.type = 'file';
    input.name = 'files';
    const box = new DataTransfer();
    box.items.add(new File(['Привет'], 'Записка с телефона.txt', { type: 'text/plain' }));
    input.files = box.files;
    form.append(input);
    document.body.append(form);
    form.submit();
  });
  await expect(page.locator('.fsheet')).toContainText('Записка с телефона.txt');
  await site.stop();
});

test('ролик на сайте берётся с сервера, а копия программы для работы без интернета о нём не знает', async ({ page }) => {
  expect(readFileSync('dist/sw.js', 'utf8')).not.toContain('film/');
  const site = await host();
  await page.goto(`${site.url}de/`);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const asked = () => [...new Set(site.hits.filter((x) => x.startsWith('film/')))].sort();
  expect(asked()).toEqual([]);
  // Бывают сборки браузеров без H.264: ролик они попросят, а до субтитров дело не дойдёт
  const can = await page.evaluate(() => !!document.createElement('video').canPlayType('video/mp4; codecs="avc1.64002A, mp4a.40.2"'));
  await page.getByRole('link', { name: 'Film ansehen' }).click();
  if (can) await expect.poll(asked).toEqual(['film/de.vtt', 'film/listo.mp4']);
  else await expect.poll(asked).toContain('film/listo.mp4');
  expect(site.missed).toEqual([]);
  await site.stop();
});

test('файл, положенный на сайте при первом заходе, не пропадает, и Word после этого работает', async ({ page }) => {
  // sw.js ещё в пути, поэтому программа откроется без общей памяти и должна сама себя перезагрузить
  const site = await host({ 'sw.js': 1200 });
  await page.goto(site.url);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#pick').click();
  await (await chooser).setFiles([{ name: 'Первый.txt', mimeType: 'text/plain', buffer: Buffer.from('Привет') }, { name: 'Второй.txt', mimeType: 'text/plain', buffer: Buffer.from('И ещё') }]);
  await expect(page).toHaveURL(/app\.html/);
  await expect.poll(() => page.evaluate(() => crossOriginIsolated).catch(() => false), { timeout: 15_000 }).toBe(true);
  await expect(page.locator('.fsheet')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.fsheet').first()).toContainText('Первый.txt');
  await site.stop();
});

test('работник без сети включился, пока программа ещё загружалась: общая память всё равно появляется', async ({ page }) => {
  // sw.js встанет на место, когда app.html уже запрошен, но ещё не пришёл: такую страницу он сам не подхватит
  const site = await host({ 'app.html': 1500 });
  await page.addInitScript(() => { if (location.pathname.endsWith('app.html')) sessionStorage.first ??= navigator.serviceWorker.controller ? 'под ним' : 'без него'; });
  await page.goto(site.url);
  await page.waitForTimeout(700);
  await page.goto(`${site.url}app.html`);
  await isolated(page);
  expect(await page.evaluate(() => sessionStorage.first)).toBe('без него');
  await site.stop();
});

test('связь моргнула: файл программы приходит со второго раза, и страница ничего не замечает', async ({ page }) => {
  const rare = 'vendor/libreoffice/soffice.data.gz';
  const site = await host({}, { [rare]: 300 });
  await page.goto(`${site.url}app.html`);
  await isolated(page);
  expect(await page.evaluate((f) => fetch(f).then((r) => r.status, String), rare)).toBe(200);
  await site.stop();
});

/** Главный файл программы: пока его нет, рисовать страницу некому */
const main = () => /src="\.\/(assets\/app-[^"]+\.js)"/.exec(readFileSync('dist/app.html', 'utf8'))![1];

test('связь моргнула при самом первом входе: страница пробует ещё раз сама', async ({ page }) => {
  const site = await host({}, { [main()]: 300 });
  await page.goto(`${site.url}app.html`);
  await expect(page.getByRole('link', { name: 'Инструменты' }).first()).toBeVisible({ timeout: 15_000 });
  await site.stop();
});

test('связи нет: вместо пустого окна страница говорит, что делать, и ждёт', async ({ page }) => {
  const site = await host({}, { [main()]: 60_000 });
  await page.goto(`${site.url}app.html`);
  await expect(page.getByRole('heading', { name: 'Listo не загрузился' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Попробовать ещё раз' })).toBeVisible();
  // Сама собой страница больше не перезагружается
  const before = site.hits.filter((x) => x === 'app.html').length;
  await page.waitForTimeout(3000);
  expect(site.hits.filter((x) => x === 'app.html').length).toBe(before);
  await site.stop();
});

/** Файл, который странице самой не нужен: его просит только копия для работы без интернета */
const RARE = 'vendor/tesseract/lang/rus.traineddata.gz';

test('связь пропала, пока Listo сохранял себя для работы без интернета: остальное он докачивает сам', async ({ page }) => {
  const site = await host({}, { [RARE]: 4000 });
  await page.goto(`${site.url}app.html`);
  await isolated(page);
  await filled(page, site.url);
  await site.stop();
});

test('интернет вернулся, и копия докачивается сразу, а не когда-нибудь потом', async ({ page }) => {
  const site = await host({}, { [RARE]: 60_000 });
  const asked = () => site.hits.filter((x) => x === RARE).length;
  await page.goto(`${site.url}app.html`);
  await isolated(page);
  await page.goto(`${site.url}app.html#/settings`);
  await expect(page.getByText('Остальное загрузится, когда появится интернет')).toBeVisible({ timeout: 40_000 });
  const before = asked();
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect.poll(asked, { timeout: 2500 }).toBeGreaterThan(before);
  await site.stop();
});

test('браузер остановил фоновую загрузку посередине: через полминуты тишины она начинается снова @chrome', async ({ page, context }) => {
  const site = await host({ [RARE]: 2500 });
  await page.clock.install();
  await page.goto(`${site.url}app.html`);
  await isolated(page);
  await page.goto(`${site.url}app.html#/settings`);
  await expect.poll(() => site.hits.includes(RARE), { timeout: 40_000 }).toBe(true);
  const cdp = await context.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await page.waitForTimeout(500);
  await expect(page.getByText('уже работают без интернета')).toHaveCount(0);
  await page.clock.fastForward(35_000);
  await expect(page.getByText('уже работают без интернета')).toBeVisible({ timeout: 20_000 });
  await site.stop();
});

test('на диске нет места: Listo говорит об этом и не качает одно и то же снова и снова @chrome', async ({ page, context }) => {
  const site = await host();
  await page.clock.install();
  await page.goto(`${site.url}app.html`);
  await isolated(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(site.url).origin, quotaSize: 12e6 });
  await page.goto(`${site.url}app.html#/settings`);
  await expect(page.getByText('На диске не хватает места для остального')).toBeVisible({ timeout: 40_000 });
  const before = site.hits.length;
  await page.clock.fastForward(600_000);
  await page.waitForTimeout(2500);
  expect(site.hits.slice(before)).toEqual([]);
  await site.stop();
});

test('LibreOffice загружается один раз и дальше переводит Word без сервера', async ({ page }) => {
  await plainPicker(page);
  const site = await host();
  await page.goto(`${site.url}app.html`);
  await isolated(page);
  await filled(page, site.url);
  await page.getByRole('button', { name: 'Загрузить остальное' }).click();
  await expect(page.getByText('Загружено всё')).toBeVisible({ timeout: 60_000 });
  await site.stop();
  await page.goto(`${site.url}app.html#/t/office-to-pdf`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Выбрать|Добавить/ }).first().click();
  await (await chooser).setFiles([{ name: 'Письмо.rtf', mimeType: 'application/rtf', buffer: Buffer.from('{\\rtf1\\ansi Hello from the office}') }]);
  await page.locator('.btn.main').last().click();
  await expect(page.locator('.results h2')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.results')).toContainText('Письмо.pdf');
});

test('сайт из подпапки: язык по браузеру и по выбору, все ссылки и файлы на месте', async ({ browser }) => {
  const site = await host();
  const visit = async (locale: string) => {
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(site.url);
    return { context, page, errors };
  };
  const en = await visit('en-US');
  await expect(en.page).toHaveURL(site.url);
  await expect(en.page.locator('html')).toHaveAttribute('lang', 'en');
  await en.page.locator('#tongue summary').click();
  await en.page.getByRole('banner').getByRole('link', { name: 'Русский' }).click();
  await expect(en.page).toHaveURL(`${site.url}ru/`);
  await expect(en.page.locator('h1')).toContainText('Правьте, переводите и подписывайте PDF');
  // Уйти, пока страница догружает свои файлы, для Firefox ошибка
  await settled(en.page);
  // Выбор запомнен: с русской страницы программа открывается по-русски, хотя браузер английский
  await en.page.getByRole('link', { name: /^Открыть/ }).first().click();
  await expect(en.page).toHaveURL(/\/listo\/app\.html/);
  await expect(en.page.getByRole('link', { name: 'Инструменты' }).first()).toBeVisible();

  const ru = await visit('ru-RU');
  await expect(ru.page).toHaveURL(`${site.url}ru/`);
  await settled(ru.page);
  await ru.page.locator('#tongue summary').click();
  await ru.page.getByRole('banner').getByRole('link', { name: 'English' }).click();
  await expect(ru.page).toHaveURL(site.url);
  await expect(ru.page.locator('h1')).toContainText('Edit, translate and sign PDFs');
  await ru.page.evaluate(async () => { for (const y of [0.25, 0.5, 0.75, 1]) { scrollTo(0, document.body.scrollHeight * y); await new Promise((r) => setTimeout(r, 300)); } });
  await settled(ru.page);
  expect(site.missed).toEqual([]);
  expect([...en.errors, ...ru.errors]).toEqual([]);
  await en.context.close();
  await ru.context.close();
  await site.stop();
});

test('новые языки в собранном сайте: страницы на месте, файлы к ним тоже', async ({ browser }) => {
  const site = await host();
  await Promise.all([['de-DE', 'de', 'PDFs bearbeiten, übersetzen und unterschreiben', /^Listo öffnen/, 'Werkzeuge'], ['es-ES', 'es', 'Edita, traduce y firma tus PDF', /^Abrir/, 'Herramientas'], ['fr-FR', 'fr', 'Modifiez, traduisez et signez vos PDF', /^Ouvrir/, 'Outils'], ['pt-BR', 'pt', 'Edite, traduza e assine PDFs', /^Abrir/, 'Ferramentas']].map(async ([locale, lang, title, open, tools]) => {
    const context = await browser.newContext({ locale: locale as string });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(site.url);
    await expect(page).toHaveURL(`${site.url}${lang}/`);
    await expect(page.locator('h1')).toContainText(title as string);
    await page.evaluate(async () => { for (const y of [0.25, 0.5, 0.75, 1]) { scrollTo(0, document.body.scrollHeight * y); await new Promise((r) => setTimeout(r, 300)); } });
    await settled(page);
    await page.getByRole('link', { name: open as RegExp }).first().click();
    await expect(page).toHaveURL(/\/listo\/app\.html/);
    // Приложений открывается четыре сразу, и медленному Firefox на сервере пяти секунд на это мало
    await expect(page.getByRole('link', { name: tools as string }).first()).toBeVisible({ timeout: 20_000 });
    expect(errors).toEqual([]);
    await context.close();
  }));
  expect(site.missed).toEqual([]);
  await site.stop();
});

test('страница о данных: с сайта открывается на его языке, язык и тема переключаются на месте', async ({ browser }) => {
  const site = await host();
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  const wrong: string[] = [];
  page.on('pageerror', (e) => wrong.push(e.message));
  await page.goto(site.url);
  await page.getByRole('contentinfo').getByRole('link', { name: 'Your data' }).click();
  await expect(page).toHaveURL(`${site.url}privacy.html`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/What Listo knows about\syou/);
  await page.getByRole('radio', { name: 'Dark' }).check({ force: true });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('#tongue summary').click();
  await page.getByRole('banner').getByRole('link', { name: 'Русский' }).click();
  await expect(page).toHaveURL(`${site.url}ru/privacy.html`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Что Listo знает о\sвас/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // Язык уже выбран: ссылка на английскую страницу приводит на русскую
  await page.goto(`${site.url}privacy.html`);
  await expect(page).toHaveURL(`${site.url}ru/privacy.html`);
  await page.getByRole('banner').getByRole('link', { name: 'Listo, главная' }).click();
  await expect(page).toHaveURL(`${site.url}ru/`);
  expect(wrong).toEqual([]);
  expect(site.missed).toEqual([]);
  await context.close();
  await site.stop();
});

test('по ссылкам внизу открывается каждая страница, а с неё соседние', async ({ page }) => {
  const site = await host();
  const wrong: string[] = [];
  page.on('pageerror', (e) => wrong.push(e.message));
  await page.goto(`${site.url}ru/`);
  for (const [link, file, title] of [['Вопросы и ответы', 'help', /Вопросы и\sответы/], ['Безопасность', 'security', 'Безопасность'], ['Ваши данные', 'privacy', /Что Listo знает о\sвас/], ['Условия использования', 'terms', 'Условия использования']] as const) {
    await page.getByRole('contentinfo').getByRole('link', { name: link }).click();
    await expect(page).toHaveURL(`${site.url}ru/${file}.html`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  }
  // Ответ про предупреждение Windows ведёт сразу к тому месту, где написано, как проверить файл
  await page.goto(`${site.url}ru/help.html`);
  await page.getByRole('link', { name: 'убедитесь, что файл настоящий' }).click();
  await expect(page).toHaveURL(`${site.url}ru/security.html#genuine`);
  await expect(page.getByRole('heading', { name: 'Как проверить, что программа настоящая' })).toBeInViewport();
  await page.goto(`${site.url}ru/`);
  await page.getByRole('contentinfo').getByRole('link', { name: 'Скачать' }).click();
  await expect(page.locator('#download')).toBeInViewport();
  expect(wrong).toEqual([]);
  expect(site.missed).toEqual([]);
  await site.stop();
});

test('неверный адрес: страница отвечает на своём языке, выглядит как сайт и ведёт обратно', async ({ browser }) => {
  const site = await host();
  const cases = [
    // Язык браузера, выбранный раньше язык, адрес, язык ответа, заголовок и ссылка с него
    ['en-US', '', 'nope', 'en', /There is no such\spage/, 'Questions and answers'],
    ['de-DE', '', 'nope/deep/', 'de', /Diese Seite gibt es\snicht/, 'Fragen und Antworten'],
    ['en-US', '', 'ru/old/page.html', 'ru', /Такой страницы\sнет/, 'Вопросы и ответы'],
    ['ru-RU', 'pt', 'es/nada', 'pt', /Esta página não\sexiste/, 'Perguntas e respostas'],
  ] as const;
  await Promise.all(cases.map(async ([locale, chosen, at, lang, title, help]) => {
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    if (chosen) await page.addInitScript((lang) => { if (!localStorage.getItem('listo.settings')) localStorage.setItem('listo.settings', JSON.stringify({ lang })); }, chosen);
    expect((await page.goto(site.url + at))!.status()).toBe(404);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    // Адрес бывает и глубоким, а оформление всё равно на месте
    await expect(page.locator('.go:visible')).toHaveCSS('border-radius', '99px');
    await expect(page).toHaveURL(site.url + at);
    await page.getByRole('link', { name: help }).click();
    await expect(page).toHaveURL(`${site.url}${lang === 'en' ? '' : `${lang}/`}help.html`);
    expect(errors).toEqual([]);
    await context.close();
  }));
  // Без скриптов язык не выбрать, поэтому видны все
  const plain = await browser.newContext({ javaScriptEnabled: false });
  const page = await plain.newPage();
  await page.goto(`${site.url}nope`);
  await expect(page.locator('h1:visible')).toHaveCount(6);
  await plain.close();
  // Ничего, кроме самих неверных адресов, не потерялось
  expect(site.missed.sort()).toEqual([...cases.map((x) => `/listo/${x[2]}`), '/listo/nope'].sort());
  await site.stop();
});

test('русская страница открывается и без сервера', async ({ page }) => {
  const site = await host();
  await page.goto(`${site.url}app.html`);
  await isolated(page);
  await filled(page, site.url);
  await site.stop();
  await page.goto(`${site.url}ru/`);
  await expect(page.locator('h1')).toContainText('Правьте, переводите и подписывайте PDF');
});
