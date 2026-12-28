import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { allow, taken, within } from './bench';

const HARNESS = '/tests/e2e/harness.ts';
const goto = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const put = (page: Page, ...kinds: string[]) => page.evaluate(async ([h, k]) => (await import(h as string)).deskSamples(...(k as string[])), [HARNESS, kinds]);

test('сертификат создаётся, подписывает файл, а проверка видит подпись и чужую правку', async ({ page }) => {
  allow(60);
  await page.goto('/app.html');
  await put(page, 'pdf');
  await goto(page, '/t/certificate');
  await page.getByLabel('Имя и фамилия').fill('Анна Белова');
  await page.getByLabel('Организация').fill('ООО «Север»');
  await page.getByLabel('Пароль к файлу').fill('тихий-пароль-7');
  await page.locator('.bench-do .btn').click();
  await expect(page.locator('.results h2')).toBeVisible(within(20));
  const pfx = await taken(page, () => page.locator('.results').getByRole('button', { name: 'Скачать', exact: true }).click());
  expect(pfx.name).toMatch(/\.(pfx|p12)$/);

  await goto(page, '/t/sign');
  const [box] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /Выбрать файл/ }).click()]);
  await box.setFiles({ name: pfx.name, mimeType: 'application/x-pkcs12', buffer: pfx.bytes });
  // Неверный пароль объясняется словами
  await page.getByLabel('Пароль сертификата').fill('не тот');
  await page.locator('.bench-do .btn').click();
  await expect(page.locator('.toast, .results').filter({ hasText: /парол/i }).first()).toBeVisible(within(15));
  const back = page.getByRole('button', { name: 'Изменить настройки' });
  if (await back.isVisible()) await back.click();
  await page.getByLabel('Пароль сертификата').fill('тихий-пароль-7');
  await page.getByLabel('Причина').fill('Утверждаю');
  await page.locator('.bench-do .btn').click();
  await expect(page.locator('.results h2')).toContainText('Готово', within(20));
  await page.getByRole('button', { name: 'На стол' }).click();

  await goto(page, '/t/verify');
  // Подписанный файл открывается сам, хотя на столе он не первый
  const card = page.locator('.sign-card');
  await expect(card).toContainText('Анна Белова', within(15));
  await expect(card).toContainText('Документ не меняли после подписи');
  await expect(card).toContainText('Утверждаю');
  await page.getByRole('button', { name: 'Договор.pdf' }).click();
  await expect(page.locator('.page-screen')).toContainText('Электронных подписей в файле нет');
  await page.getByRole('button', { name: 'Договор-подписан.pdf' }).click();

  // Подправить один байт в подписанной части: проверка обязана это заметить
  await page.evaluate(async () => {
    const { useDesk, updateFile } = await (await import('/tests/e2e/harness.ts' as string)).desk();
    const f = useDesk.getState().files.at(-1);
    const bytes = f.bytes.slice();
    const text = new TextDecoder('latin1').decode(bytes);
    const at = text.indexOf('/MediaBox');
    bytes[text.indexOf(']', at) - 1] ^= 1;
    updateFile(f.id, { bytes });
  });
  await expect(card).toContainText('После подписи документ изменили', within(15));
});

test('сравнение находит отличия, ведёт к ним и отдаёт отчёт', async ({ page }) => {
  await page.goto('/app.html');
  await page.evaluate(async (h) => {
    const H = await import(h);
    await H.deskSamples('pdf');
    (await H.desk()).addBytes([await H.secondVersion()]);
  }, HARNESS);
  await goto(page, '/t/compare');
  const changes = page.locator('.change');
  await expect(changes.first()).toBeVisible(within(20));
  expect(await changes.count()).toBeGreaterThanOrEqual(4);
  await expect(page.locator('.hits')).toContainText('пятнадцати');
  await changes.last().click();
  await expect(changes.last()).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.pair .now').first()).toBeVisible();
  const report = await taken(page, () => page.getByRole('button', { name: 'Отчёт в PDF' }).click());
  expect(report.name).toMatch(/\.pdf$/);
  expect(report.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  await page.getByRole('radio', { name: 'Наложить' }).click();
  await expect(page.locator('.overlap canvas')).toHaveCount(2);
});

test('слово ищется сразу во всех файлах, находки выгружаются таблицей', async ({ page }) => {
  await page.goto('/app.html');
  await put(page, 'pdf', 'long', 'form');
  await goto(page, '/t/search');
  await page.getByRole('searchbox', { name: 'Что найти' }).fill('поставщик');
  await expect(page.locator('.hits section')).toHaveCount(3, within(15));
  await page.locator('.hit').nth(2).click();
  await expect(page.locator('.pv-page .now').first()).toBeVisible();
  const table = await taken(page, () => page.getByRole('button', { name: 'Таблицей' }).click());
  const rows = table.bytes.toString('utf8').trim().split(/\r?\n/);
  expect(rows.length - 1).toBe(Number((await page.locator('.bench-bar [role="status"]').textContent())!.match(/\d+/)![0]));
  // Ошибка в выражении объясняется, а не роняет экран
  await page.getByLabel('Регулярное выражение').check();
  await page.getByRole('searchbox', { name: 'Что найти' }).fill('(\\d');
  await expect(page.locator('.search-form')).toContainText(/выражени/i);
  await page.getByRole('searchbox', { name: 'Что найти' }).fill('\\d{2}\\.\\d{2}\\.\\d{4}');
  await expect(page.locator('.hit').first()).toBeVisible();
});

test('сведения, контрольные суммы и чтение вслух показывают настоящие данные', async ({ page }) => {
  // Вслух во время проверок не читаем: голос подменён, фразы сменяются сами
  await page.addInitScript(() => {
    const said: string[] = ((window as unknown as { said: string[] }).said = []);
    SpeechSynthesis.prototype.speak = function (u) {
      said.push(u.text);
      setTimeout(() => u.onend?.(new Event('end') as SpeechSynthesisEvent), 60);
    };
    SpeechSynthesis.prototype.cancel = () => {};
    // Так выглядит список в Linux: простой русский голос в нём не первый, а рядом его подражания
    const voices = [['Afrikaans', 'af'], ['Russian (Classic)', 'ru-CL'], ['Russian+Adam', 'ru'], ['Russian', 'ru']];
    SpeechSynthesis.prototype.getVoices = () => voices.map(([name, lang]) => ({ name, lang, voiceURI: name, localService: true, default: false }));
    Object.defineProperty(SpeechSynthesisUtterance.prototype, 'voice', { writable: true, value: null });
  });
  await page.goto('/app.html');
  await put(page, 'pdf', 'scan');
  await goto(page, '/t/stats');
  await expect(page.locator('.facts')).toContainText('Страницы');
  await expect(page.locator('.facts')).toContainText('A4');
  await goto(page, '/t/checksum');
  await expect(page.locator('.sum code').first()).toHaveText(/^[0-9a-f]{64}$/, within(15));
  const sum = (await page.locator('.sum code').first().textContent())!;
  await page.getByLabel('Сумма для сверки').fill(sum.toUpperCase().replace(/(.{8})/g, '$1 '));
  await expect(page.locator('.note.good')).toContainText('Договор.pdf');
  // Так сумму отдаёт кнопка на странице выпуска в GitHub
  await page.getByLabel('Сумма для сверки').fill('');
  await expect(page.locator('.note.good')).toHaveCount(0);
  await page.getByLabel('Сумма для сверки').fill(`sha256:${sum}`);
  await expect(page.locator('.note.good')).toContainText('Договор.pdf');
  await page.getByLabel('Сумма для сверки').fill('0'.repeat(64));
  await expect(page.locator('.field, .page-screen')).toContainText(['Ни у одного файла такой суммы нет']);
  await goto(page, '/t/read-aloud');
  await expect(page.locator('.reader canvas')).toBeVisible();
  const voice = page.getByLabel('Голос');
  await expect(voice).toHaveValue('Russian');
  await expect(voice.locator('option')).toHaveText(['Russian (Classic) (ru-CL)', 'Russian (ru)', 'Afrikaans (af)']);
  await page.getByRole('button', { name: 'Читать', exact: true }).click();
  await expect(page.locator('.reader .mark').first()).toBeVisible();
  // Дочитала первую страницу и сама перешла ко второй
  await expect(page.locator('.pv-bar')).toContainText('2 из 2', within(10));
  const said = await page.evaluate(() => (window as unknown as { said: string[] }).said.join(' '));
  expect(said).toContain('Предмет договора');
});

test('проверка PDF/A называет нарушения, кнопка их исправляет, и повторная проверка чистая', async ({ page }) => {
  allow(40);
  await page.goto('/app.html');
  await put(page, 'loose');
  await goto(page, '/t/check-pdfa');
  await expect(page.getByRole('heading', { name: 'Это обычный PDF, не архивный' })).toBeVisible();
  const faults = page.locator('.rules').first();
  await expect(faults).toContainText('Шрифты не вложены');
  await expect(faults).toContainText('Helvetica');
  await expect(faults).toContainText('Страницы: 2');
  await expect(faults).toContainText('счёт.xml');

  // В третьей части вложение остаётся, а не выбрасывается
  await page.getByLabel('Сверять с').selectOption('3B');
  await page.getByRole('button', { name: 'Преобразовать в PDF/A-3b' }).click();
  await expect(page.locator('.results h2')).toBeVisible(within(20));
  await expect(page.locator('.results')).toContainText('вложены недостающие шрифты: Helvetica');
  await expect(page.locator('.results')).not.toContainText('Осталось исправить');
  await page.locator('.results').getByRole('button', { name: 'Заменить исходные' }).click();

  await goto(page, '/t/check-pdfa');
  await expect(page.getByRole('heading', { name: 'Нарушений PDF/A-3b не нашлось' })).toBeVisible();
  await expect(page.locator('.rules')).toHaveCount(1);
  // Для уровня A не хватает разметки, и предложить можно только 3b
  await page.getByLabel('Сверять с').selectOption('3A');
  await expect(page.getByRole('heading', { name: 'Файл не соответствует PDF/A-3a' })).toBeVisible();
  await expect(page.locator('.rules').first()).toContainText('Документ не размечен');
});

test('сценарий сохраняется в файл и возвращается из него', async ({ page }) => {
  await page.goto('/app.html#/scenarios');
  await page.locator('.slip').first().click();
  // Готовый маршрут после первой же правки становится своим, а у своих есть меню
  const name = 'Сканы бухгалтерии';
  await page.getByRole('textbox', { name: 'Название сценария' }).fill(name);
  await page.getByRole('textbox', { name: 'Название сценария' }).press('Tab');
  await goto(page, '/scenarios');
  await page.getByRole('button', { name: `Действия со сценарием ${name}` }).click();
  const file = await taken(page, () => page.getByRole('menuitem', { name: 'Сохранить в файл' }).click());
  expect(file.name).toBe(`${name}.json`);
  await goto(page, '/scenarios');
  const [box] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Взять из файла' }).click()]);
  await box.setFiles({ name: file.name, mimeType: 'application/json', buffer: file.bytes });
  await expect(page).toHaveURL(/#\/scenarios\/.+/);
  await expect(page.getByRole('textbox', { name: 'Название сценария' })).toHaveValue(name);
  await goto(page, '/scenarios');
  await expect(page.getByRole('button', { name: `Действия со сценарием ${name}` })).toHaveCount(2);
  // Чужой файл не принимается, и видно почему
  const [again] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Взять из файла' }).click()]);
  await again.setFiles({ name: 'заметки.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
  await expect(page.locator('.toast')).toContainText('не сценарий Listo');
});

test('язык распознавания скачивается один раз и дальше берётся из памяти', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'В проверках WebKit забывает скачанное, как только страницу обновили');
  // Вместо немецкого словаря отдаём английский: проверяем загрузку, а не немецкий
  allow(60);
  let asked = 0;
  await page.route('https://cdn.jsdelivr.net/**', (r) => {
    asked++;
    expect(r.request().url()).toContain('/deu/');
    return r.fulfill({ status: 200, contentType: 'application/gzip', headers: { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' }, body: readFileSync('public/vendor/tesseract/lang/eng.traineddata.gz') });
  });
  await page.goto('/app.html');
  await page.waitForSelector('main');
  const text = () => page.evaluate(async (h) => (await import(h)).textOf('ocr', { langs: ['deu'], output: 'txt', pages: '1' }), HARNESS);
  expect((await text()).length).toBeGreaterThan(40);
  expect(asked).toBe(1);
  await page.reload();
  await page.waitForSelector('main');
  expect((await text()).length).toBeGreaterThan(40);
  expect(asked).toBe(1);
  await page.unroute('https://cdn.jsdelivr.net/**');
});

test('набранное не пропадает, если экран перерисовался посреди ввода', async ({ page }) => {
  await page.goto('/app.html#/settings');
  const name = page.getByLabel('Ваше имя');
  await expect(name).toBeVisible();
  // В Safari это выходит само: ответ хранилища приходит, когда буквы уже стоят в поле, а программа о них ещё не узнала
  await page.evaluate(async () => {
    const { useSettings } = await import('/src/app/settings.ts' as string);
    const { useLibrary } = await import('/src/app/library.ts' as string);
    for (const type of ['input', 'change']) document.addEventListener(type, () => {
      useSettings.setState((s: { recentTools: string[] }) => ({ recentTools: [...s.recentTools] }));
      useLibrary.setState((s: { list: unknown[] }) => ({ list: [...s.list] }));
    }, true);
  });
  await name.focus();
  await page.keyboard.insertText('Анна');
  await page.keyboard.insertText(' Белова');
  await page.keyboard.press('Home');
  // Курсор тоже остаётся на месте: вторая вставка встаёт сразу за первой
  await page.keyboard.insertText('Г-жа ');
  await page.keyboard.insertText('проф. ');
  await expect(name).toHaveValue('Г-жа проф. Анна Белова');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('listo.settings')!).author)).toBe('Г-жа проф. Анна Белова');

  await goto(page, '/library');
  await page.getByRole('button', { name: 'Создать печать' }).first().click();
  const middle = page.getByLabel('В середине');
  await middle.fill('Принято');
  await page.keyboard.insertText('!');
  await expect(middle).toHaveValue('Принято!');
  const font = page.getByLabel('Шрифт');
  const was = await font.inputValue();
  await font.focus();
  await page.keyboard.press('ArrowDown');
  await expect(font).not.toHaveValue(was);
});

test('меню слушается клавиатуры: стрелки ходят по пунктам, Esc закрывает, а фокус возвращается на место', async ({ page }) => {
  await page.goto('/app.html#/sample');
  const sheet = page.locator('.fsheet').first();
  const dots = sheet.getByRole('button', { name: /^Действия с файлом/ });
  const items = page.getByRole('menuitem');
  await dots.focus();
  await page.keyboard.press('Enter');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(items.last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(items).toHaveCount(0);
  await expect(dots).toBeFocused();
  // Меню в точке щелчка закрывает та же клавиша
  await sheet.click({ button: 'right' });
  await expect(items.first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(items).toHaveCount(0);
});
