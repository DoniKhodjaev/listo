import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { allow, within } from './bench';

/** То, чем сайт в браузере похож на программу: установка, несколько вкладок, «Поделиться», шрифты компьютера */

const names = (page: Page) => page.locator('.fsheet .fname').allTextContents();
const lay = (page: Page, list: [name: string, text: string][]) => page.evaluate(async (list) => {
  const h = await import('/tests/e2e/harness.ts' as string);
  const desk = await h.desk();
  desk.addBytes(list.map(([name, text]) => ({ name, bytes: new TextEncoder().encode(text) })));
  await desk.whenStored();
}, list);
const sheet = (page: Page, kind = 'pdf') => page.evaluate(async (kind) => {
  const h = await import('/tests/e2e/harness.ts' as string);
  const desk = await h.desk();
  const [f] = desk.addBytes([await h.sample(kind)]);
  await desk.whenStored();
  return f.id as string;
}, kind);

/** Chrome предлагает установку только настоящему сайту: здесь говорим за него */
const offer = (page: Page) => page.evaluate(() => {
  const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: async () => { (window as { asked?: boolean }).asked = true; }, userChoice: Promise.resolve({ outcome: 'accepted' }),
  });
  dispatchEvent(e);
  return e.defaultPrevented;
});

/** Соседняя вкладка уснула посреди записи и держит хранилище: остальным оно не отвечает. Возвращает, как её разбудить. */
async function asleep(context: BrowserContext): Promise<() => Promise<void>> {
  const near = await context.newPage();
  await near.goto('/favicon.svg');
  await near.evaluate(() => new Promise<void>((ok) => {
    const db = indexedDB.open('listo');
    db.onsuccess = () => {
      const tx = db.result.transaction(['files', 'assets', 'kv'], 'readwrite');
      const hold = () => { if (!(window as { up?: boolean }).up) tx.objectStore('kv').get('order').onsuccess = hold; };
      tx.objectStore('kv').get('order').onsuccess = () => { hold(); ok(); };
    };
  }));
  return () => near.evaluate(() => { (window as { up?: boolean }).up = true; });
}

/** Вкладку спрятали или снова открыли */
const away = (page: Page, hidden: boolean) => page.evaluate((hidden) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
}, hidden);

async function other(browser: Browser, o: { agent: string; platform: string; phone?: boolean }): Promise<Page> {
  const context = await browser.newContext({ userAgent: o.agent, locale: 'ru-RU', ...(o.phone ? { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true } : {}) });
  await context.addInitScript((platform) => Object.defineProperty(navigator, 'platform', { get: () => platform }), o.platform);
  return context.newPage();
}
const IPHONE = { agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1', platform: 'iPhone', phone: true };
const SAFARI = { agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15', platform: 'MacIntel' };

test('сайт предлагает поставить себя как программу, а после установки говорит, что всё в порядке', { tag: '@chrome' }, async ({ page }) => {
  await page.goto('/app.html#/settings');
  const part = page.locator('.settings section', { hasText: 'Установка' });
  await expect(part).toContainText('Отдельная программа для');
  await expect(part.getByRole('button', { name: 'Установить' })).toHaveCount(0);
  expect(await offer(page)).toBe(true);
  await part.getByRole('button', { name: 'Установить' }).click();
  expect(await page.evaluate(() => (window as { asked?: boolean }).asked)).toBe(true);
  await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
  await expect(part).toContainText('Listo установлен');
});

test('подсказка об установке видна тому, кто вернулся к своим файлам, и закрывается навсегда', { tag: '@chrome' }, async ({ page }) => {
  await page.goto('/app.html');
  await offer(page);
  await lay(page, [['Записка.txt', 'раз']]);
  await expect(page.locator('.fsheet')).toHaveCount(1);
  await expect(page.locator('.tip-line')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.fsheet')).toHaveCount(1);
  await offer(page);
  await expect(page.locator('.tip-line')).toContainText('можно поставить как программу');
  await page.getByRole('button', { name: 'Больше не показывать' }).click();
  await expect(page.locator('.tip-line')).toHaveCount(0);
  await page.reload();
  await offer(page);
  await expect(page.locator('.fsheet')).toHaveCount(1);
  await expect(page.locator('.tip-line')).toHaveCount(0);
});

test('на iPhone и в Safari на Mac сказано, где нажать', { tag: '@chrome' }, async ({ browser }) => {
  const phone = await other(browser, IPHONE);
  await phone.goto('/app.html#/settings');
  const part = phone.locator('.settings section', { hasText: 'Установка' });
  await expect(part).toContainText('«На экран „Домой“»');
  await expect(part).not.toContainText('Отдельная программа');
  const mac = await other(browser, SAFARI);
  await mac.goto('/app.html#/settings');
  await expect(mac.locator('.settings section', { hasText: 'Установка' })).toContainText('«Добавить в Dock»');
  await phone.context().close();
  await mac.context().close();
});

test('iPhone не приближает страницу, когда нажимают на поле, а другим телефонам масштаб никто не ограничивает', { tag: '@chrome' }, async ({ browser }) => {
  for (const [o, limit] of [[IPHONE, true], [{ agent: 'Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36', platform: 'Linux armv81', phone: true }, false], [SAFARI, false]] as const) {
    const page = await other(browser, o);
    await page.goto('/app.html');
    expect((await page.locator('meta[name=viewport]').getAttribute('content'))!.includes('maximum-scale=1')).toBe(limit);
    await page.context().close();
  }
});

test('две вкладки показывают один и тот же стол, а спрятанная догоняет, когда к ней вернулись', async ({ page, context }) => {
  await page.goto('/app.html');
  const second = await context.newPage();
  await second.goto('/app.html');
  await lay(page, [['Первый.txt', 'раз'], ['Второй.txt', 'два']]);
  await expect(second.locator('.fsheet')).toHaveCount(2);
  await away(second, true);
  await lay(page, [['Третий.txt', 'три']]);
  await page.evaluate(async () => {
    const desk = await (await import('/tests/e2e/harness.ts' as string)).desk();
    const f = desk.useDesk.getState().files;
    desk.removeFiles([f[0].id]);
    desk.updateFile(f[1].id, { name: 'Другое имя.txt' });
  });
  await page.waitForTimeout(400);
  expect(await names(second)).toEqual(['Первый.txt', 'Второй.txt']);
  await away(second, false);
  await expect.poll(() => names(second)).toEqual(['Другое имя.txt', 'Третий.txt']);
  // Сценарии и настройки тоже одни на всех
  await second.goto('/app.html#/settings');
  await page.goto('/app.html#/settings');
  await page.getByLabel('Ваше имя').fill('Анна');
  await expect(second.getByLabel('Ваше имя')).toHaveValue('Анна');
  await page.getByRole('button', { name: 'Стереть всё' }).click();
  await second.evaluate(() => { (window as { before?: boolean }).before = true; });
  await page.getByRole('dialog').getByRole('button', { name: 'Стереть всё' }).click();
  // Вторая вкладка перезагружается сама
  await second.waitForFunction(() => !(window as { before?: boolean }).before && document.querySelector('main'));
  await second.goto('/app.html');
  await expect(second.getByText('Перетащите файлы сюда')).toBeVisible();
});

test('правки из одной вкладки видны в другой, а недописанное здесь не пропадает', async ({ page, context }) => {
  await page.goto('/app.html');
  const id = await sheet(page);
  const second = await context.newPage();
  for (const p of [page, second]) {
    await p.goto(`/app.html#/editor/${id}`);
    await expect(p.locator('.page canvas[data-ready]').first()).toBeVisible(within(10));
  }
  const add = (p: Page, text: string) => p.evaluate(async ([id, text]) => {
    const e = await (await import('/tests/e2e/harness.ts' as string)).editor();
    e.add(id, [{ id: text, kind: 'text', page: 0, x: 60, y: 60, w: 200, h: 30, angle: 0, text, font: 'arial', size: 14, color: '#000000' }]);
  }, [id, text] as const);
  const objects = (p: Page) => p.evaluate(async (id) => (await (await import('/tests/e2e/harness.ts' as string)).editor()).docOf(id)?.objects.map((o: { id: string }) => o.id), id);
  await add(page, 'из первой');
  await page.evaluate(() => { location.hash = '/'; });
  await expect.poll(() => objects(second), within(10)).toEqual(['из первой']);
  // Во второй начали править и не закончили, а в первой документ снова поменялся
  await add(second, 'из второй');
  await page.evaluate(async (id) => {
    const h = await import('/tests/e2e/harness.ts' as string);
    (await h.desk()).updateFile(id, { bytes: (await h.sample('long')).bytes });
  }, id);
  await expect(second.locator('.toast')).toContainText('Здесь остались ваши правки');
  expect(await objects(second)).toEqual(['из первой', 'из второй']);
});

test('стёртое в одной вкладке исчезает и из спрятанной', async ({ page, context }) => {
  await page.goto('/app.html');
  await lay(page, [['Тайна.txt', 'никому']]);
  const second = await context.newPage();
  await second.goto('/app.html');
  await expect(second.locator('.fsheet')).toHaveCount(1);
  await away(second, true);
  await page.goto('/app.html#/settings');
  await page.getByRole('button', { name: 'Стереть всё' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Стереть всё' }).click();
  // Окно закрылось, а сообщение, которое вышло в тот же миг, осталось
  await expect(page.locator('.toast')).toHaveText('Всё стёрто');
  await expect(second.getByText('Перетащите файлы сюда')).toBeVisible();
});

test('стёртые сценарии не возвращаются вместе с новыми', async ({ page }) => {
  const make = (name: string) => page.evaluate(async (name) => {
    const { blankScenario, makeStep, putScenario } = await (await import('/tests/e2e/harness.ts' as string)).scenarios();
    putScenario({ ...blankScenario(), name, steps: [makeStep('flatten')] });
  }, name);
  const saved = () => page.evaluate(async () => {
    const d = await (await import('/tests/e2e/harness.ts' as string)).store();
    return ((await d.get('kv', 'scenarios')) ?? []).map((s: { name: string }) => s.name);
  });
  await page.goto('/app.html#/settings');
  await make('Прежний');
  await expect.poll(saved).toEqual(['Прежний']);
  await page.getByRole('button', { name: 'Стереть всё' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Стереть всё' }).click();
  await expect(page.locator('.toast')).toHaveText('Всё стёрто');
  await make('Новый');
  await expect.poll(saved).toEqual(['Новый']);
});

test('программа работает, даже если хранилище браузера не отвечает, а когда оно очнётся, всё возвращается', async ({ page, context }) => {
  allow(60);
  const things = () => page.evaluate(async () => {
    const h = await import('/tests/e2e/harness.ts' as string);
    const [{ useLibrary }, { useScenarios }] = [await h.library(), await h.scenarios()];
    return { library: useLibrary.getState().list.map((a: { name: string }) => a.name).sort(), scenarios: useScenarios.getState().list.map((s: { name: string }) => s.name).sort() };
  });
  const make = (name: string) => page.evaluate(async (name) => {
    const h = await import('/tests/e2e/harness.ts' as string);
    const [{ saveAsset }, { blankScenario, makeStep, putScenario }] = [await h.library(), await h.scenarios()];
    saveAsset({ type: 'image', name, bytes: await h.picture(60, 40), mime: 'image/png', width: 60, height: 40 });
    putScenario({ ...blankScenario(), name, steps: [makeStep('flatten')] });
  }, name);
  await page.goto('/app.html');
  await lay(page, [['Вчерашний.txt', 'раз']]);
  await make('Вчера');
  await page.waitForTimeout(600);
  await page.evaluate(async () => (await (await import('/tests/e2e/harness.ts' as string)).incoming()).leave([{ name: 'С сайта.txt', bytes: new TextEncoder().encode('раз') }]));
  const wake = await asleep(context);

  // Ссылка «Открыть пример» и сам просмотр хранилища не ждут
  await page.goto('/favicon.svg');
  await page.goto('/app.html#/sample');
  await expect(page.locator('.fsheet')).toHaveCount(1, within(15));
  await page.getByRole('button', { name: 'Открыть', exact: true }).first().click();
  await expect(page.locator('.page canvas[data-ready]').first()).toBeVisible(within(10));
  await expect(page.locator('.toast')).toContainText('Хранилище браузера не отвечает', within(10));
  // Библиотека и сценарии тоже открываются, и новое в них можно сделать
  await page.goto('/app.html#/library');
  await expect(page.getByRole('heading', { name: 'Подписи' })).toBeVisible();
  await page.goto('/app.html#/scenarios');
  await expect(page.getByText('Привести скан в порядок')).toBeVisible();
  await make('Сегодня');
  // Стереть сейчас нельзя, и программа не делает вид, что стёрла
  await page.goto('/app.html#/settings');
  await page.getByRole('button', { name: 'Стереть всё' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Стереть всё' }).click();
  await expect(page.locator('.toast', { hasText: 'Стереть не получилось' })).toBeVisible();
  // Сайт тоже не застывает на «Открываю»
  const site = await context.newPage();
  await site.goto('/ru/');
  const [chooser] = await Promise.all([site.waitForEvent('filechooser'), site.locator('#pick').click()]);
  await chooser.setFiles({ name: 'Письмо.txt', mimeType: 'text/plain', buffer: Buffer.from('раз') });
  await expect(site.locator('#drop-state')).toContainText('Откройте Listo и положите файл там', within(10));

  await wake();
  await page.goto('/app.html#/');
  await expect.poll(() => names(page), within(10)).toEqual(['Вчерашний.txt', 'Договор поставки № 18.pdf', 'С сайта.txt']);
  await expect.poll(things).toEqual({ library: ['Вчера', 'Сегодня'], scenarios: ['Вчера', 'Сегодня'] });
  await page.waitForTimeout(600);
  await page.reload();
  await expect.poll(() => names(page), within(10)).toEqual(['Вчерашний.txt', 'Договор поставки № 18.pdf', 'С сайта.txt']);
  await expect.poll(things).toEqual({ library: ['Вчера', 'Сегодня'], scenarios: ['Вчера', 'Сегодня'] });
});

test('порядок файлов на столе переживает перезагрузку', async ({ page }) => {
  await page.goto('/app.html');
  await lay(page, [['Б.txt', '2'], ['А.txt', '1'], ['В.txt', '3']]);
  await page.evaluate(async () => (await (await import('/tests/e2e/harness.ts' as string)).desk()).sortFiles('name'));
  await expect.poll(() => names(page)).toEqual(['А.txt', 'Б.txt', 'В.txt']);
  await lay(page, [['0.txt', '0']]);
  await page.reload();
  await expect.poll(() => names(page)).toEqual(['А.txt', 'Б.txt', 'В.txt', '0.txt']);
});

test('на столе видно последнее содержимое файла, даже если прежнее дочиталось и нарисовалось позже', async ({ page }) => {
  await page.goto('/app.html');
  const id = await sheet(page);
  const img = page.locator('.fsheet img');
  const wide = () => img.evaluate((i: HTMLImageElement) => i.naturalWidth > i.naturalHeight);
  await expect(img).toBeVisible();
  for (const what of ['open', 'render'] as const) {
    // Файл поменяли, и пока его читали или рисовали, поменяли ещё раз
    await page.evaluate(async ({ id, what }) => {
      const h = await import('/tests/e2e/harness.ts' as string);
      const desk = await h.desk();
      const { call } = await import('/src/worker/client.ts' as string);
      const long = await h.sample('long');
      const [side] = await call('rotatePages', [await h.sample('plan'), { angle: 90 }]);
      const View = (await desk.viewOf(desk.fileById(id))).constructor;
      const owner = (what === 'open' ? View : View.prototype) as Record<string, (...a: unknown[]) => Promise<unknown>>;
      const real = owner[what];
      await new Promise<void>((ready) => {
        owner[what] = async function (...a) {
          owner[what] = real;
          const got = await real.apply(this, a);
          ready();
          await new Promise<void>((go) => { (window as { go?: () => void }).go = go; });
          return got;
        };
        desk.updateFile(id, { bytes: long.bytes });
      });
      desk.updateFile(id, { bytes: side.bytes });
    }, { id, what });
    await expect.poll(wide).toBe(true);
    await expect(page.locator('.fsheet .fmeta')).toContainText('1 страница');
    await page.evaluate(() => (window as { go?: () => void }).go!());
    await page.waitForTimeout(400);
    expect(await wide(), what).toBe(true);
    await expect(page.locator('.fsheet .fmeta'), what).toContainText('1 страница');
    await page.evaluate(async (id) => {
      const h = await import('/tests/e2e/harness.ts' as string);
      (await h.desk()).updateFile(id, { bytes: (await h.sample('pdf')).bytes });
    }, id);
    await expect.poll(wide).toBe(false);
  }
});

test('с телефона готовый файл уходит в другую программу, даже если собирали его долго', { tag: '@chrome' }, async ({ browser }) => {
  const page = await other(browser, IPHONE);
  await page.addInitScript(() => {
    const w = window as { sent?: string[]; late?: boolean };
    Object.assign(navigator, {
      canShare: () => true,
      share: async (d: ShareData) => {
        if (w.late) { w.late = false; throw new DOMException('Must be handling a user gesture', 'NotAllowedError'); }
        w.sent = d.files!.map((f) => `${f.name} ${f.type}`);
      },
    });
  });
  const sent = () => page.evaluate(() => (window as { sent?: string[] }).sent);
  await page.goto('/app.html');
  await sheet(page);
  await page.getByRole('button', { name: 'Действия с файлом' }).click();
  await page.getByRole('menuitem', { name: 'Поделиться' }).click();
  await expect.poll(sent).toEqual(['Договор.pdf application/pdf']);
  // Рамку внутри страницы Safari на телефоне не печатает, зато «Напечатать» есть в том же меню
  await page.evaluate(() => { delete (window as { sent?: string[] }).sent; });
  await page.getByRole('button', { name: 'Действия с файлом' }).click();
  await page.getByRole('menuitem', { name: 'Напечатать' }).click();
  await expect.poll(sent).toEqual(['Договор.pdf application/pdf']);
  await page.goto('/app.html#/t/scan-effect');
  await page.locator('.btn.main').last().click();
  await expect(page.locator('.results h2')).toBeVisible(within(20));
  await page.evaluate(() => { (window as { late?: boolean; sent?: string[] }).late = true; });
  await page.locator('.results-do').getByRole('button', { name: 'Поделиться' }).click();
  await page.locator('.toast').getByRole('button', { name: 'Поделиться' }).click();
  await expect.poll(sent).toEqual([expect.stringMatching(/\.pdf application\/pdf$/)]);
  await page.context().close();
});

test('на iPhone PDF скачивается, а не открывается вместо программы', { tag: '@chrome' }, async ({ browser }) => {
  for (const [who, type] of [[IPHONE, 'application/octet-stream'], [{ ...IPHONE, platform: 'Linux armv81' }, 'application/pdf']] as const) {
    const page = await other(browser, who);
    await page.goto('/app.html#/sample');
    await page.waitForSelector('.fsheet');
    await page.evaluate(() => { location.hash = '#/view'; });
    await page.waitForSelector('.page canvas[data-ready]');
    // PDF с его настоящим видом Safari показывает прямо в этой вкладке
    await page.evaluate(() => { const real = URL.createObjectURL; URL.createObjectURL = (x: Blob) => { (window as { given?: string }).given = x.type; return real(x); }; });
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Скачать PDF' }).click()]);
    expect(file.suggestedFilename()).toMatch(/\.pdf$/);
    expect(await page.evaluate(() => (window as { given?: string }).given)).toBe(type);
    await page.context().close();
  }
});

test('пока смотрят другую вкладку, ход работы виден в названии', async ({ page }) => {
  await page.goto('/app.html');
  await sheet(page, 'long');
  await page.goto('/app.html#/t/scan-effect');
  await expect(page).toHaveTitle(/^Эффект скана — Listo$|— Listo$/);
  const title = await page.title();
  await away(page, true);
  await page.evaluate(() => {
    const w = window as { seen?: string[] };
    w.seen = [];
    new MutationObserver(() => w.seen!.push(document.title)).observe(document.querySelector('title')!, { childList: true, characterData: true, subtree: true });
    [...document.querySelectorAll<HTMLButtonElement>('.btn.main')].at(-1)!.click();
  });
  await expect(page).toHaveTitle(`(готово) ${title}`, within(30));
  expect(await page.evaluate(() => (window as { seen?: string[] }).seen!.some((x) => /^\(\d+ %\) /.test(x)))).toBe(true);
  await away(page, false);
  await expect(page).toHaveTitle(title);
});

test('шрифт с компьютера попадает в библиотеку прямо из браузера', { tag: '@chrome' }, async ({ page, context }) => {
  await context.grantPermissions(['local-fonts']);
  await page.goto('/app.html#/library');
  await page.getByRole('button', { name: /^Взять (из|с)/ }).click();
  const rows = page.getByRole('dialog').locator('.finder .row');
  await expect(rows.first()).toBeVisible(within(10));
  await rows.first().click();
  await expect(page.locator('.toast')).toContainText('в библиотеке');
  await expect(page.locator('.lib-card .lib-font')).toHaveCount(1);
});

test('в слишком старом браузере вместо пустого окна сказано, что делать', async ({ browser }) => {
  for (const [locale, title, link] of [['ru-RU', 'Для Listo нужен браузер поновее', /\/ru\/#download$/], ['en-US', 'Listo needs a newer browser', /:\d+\/#download$/]] as const) {
    const context = await browser.newContext({ locale });
    await context.addInitScript(() => { delete (window as { OffscreenCanvas?: unknown }).OffscreenCanvas; });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/app.html');
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.locator('main, .top')).toHaveCount(0);
    await page.locator('#old a').click();
    await expect(page).toHaveURL(link);
    expect(errors).toEqual([]);
    await context.close();
  }
});

test('WebP получается и в браузере, который писать его не умеет', async ({ page }) => {
  await page.goto('/app.html');
  const [first, second] = await page.evaluate(async () => {
    const { browserEnv } = await import('/src/worker/browser-env.ts' as string) as typeof import('../../src/worker/browser-env');
    // Так отвечает Safari: просили WebP, а пришёл PNG
    const real = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = function () { return real.call(this, { type: 'image/png' }); };
    const env = browserEnv(location.href, () => Promise.reject(new Error('не нужно')));
    const data = new Uint8ClampedArray(40 * 20 * 4);
    for (let i = 0; i < data.length; i += 4) data.set((i / 4) % 40 < 20 ? [200, 30, 40, 255] : [0, 0, 0, 0], i);
    const look = async (quality?: number) => {
      const bytes = await env.encodeImage({ width: 40, height: 20, data }, 'image/webp', quality);
      const r = await env.decodeImage(bytes, 'image/webp');
      const at = (x: number) => [...r.data.slice((10 * 40 + x) * 4, (10 * 40 + x) * 4 + 4)];
      return { head: String.fromCharCode(...bytes.slice(0, 4), ...bytes.slice(8, 12)), size: [r.width, r.height], left: at(8), right: at(32) };
    };
    return [await look(1), await look(0.8)];
  });
  expect(first).toEqual({ head: 'RIFFWEBP', size: [40, 20], left: [200, 30, 40, 255], right: [0, 0, 0, 0] });
  expect(second).toMatchObject({ head: 'RIFFWEBP', size: [40, 20] });
  second.left.forEach((v, i) => expect(Math.abs(v - [200, 30, 40, 255][i])).toBeLessThan(12));
  expect(second.right[3]).toBe(0);
});
