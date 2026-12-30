import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { allow, softKeys, start, within } from './bench';

/** Диалог выбора файла отвечает сам */
async function give(page: Page, press: () => Promise<unknown>, file: { name: string; mimeType: string; buffer: Buffer } | string) {
  const [box] = await Promise.all([page.waitForEvent('filechooser'), press()]);
  await box.setFiles(file as string);
}
const zoomOf = async (page: Page) => Number(await page.locator('.canvas').first().getAttribute('data-z'));
const scrollOf = (page: Page) => page.locator('.canvas').first().evaluate((c) => [c.scrollLeft, c.scrollTop]);

test('лист двигается с пробелом и колёсиком мыши, инструмент остаётся', async ({ page }) => {
  const e = await start(page, 'long');
  await e.tool('Перо');
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Крупнее' }).click();
  await page.waitForTimeout(150);
  const box = (await page.locator('.canvas').first().boundingBox())!;
  const mid: [number, number] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(...mid);
  const was = await scrollOf(page);
  const near = await zoomOf(page);
  await page.keyboard.down('Space');
  await e.drag(mid, [mid[0] - 120, mid[1] - 200]);
  await page.keyboard.up('Space');
  const one = await scrollOf(page);
  expect(one[1] - was[1]).toBeCloseTo(200, -1);
  expect(await zoomOf(page)).toBe(near);
  await page.mouse.move(...mid);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(mid[0], mid[1] - 100, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  expect((await scrollOf(page))[1]).toBeGreaterThan(one[1] + 60);
  expect(await e.objects()).toEqual([]);
  await expect(page.locator('.ed-tools').getByRole('button', { name: 'Перо', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // Колесо с Ctrl приближает место под курсором
  const z = await zoomOf(page);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(z * 1.1);
  expect(e.errors).toEqual([]);
});

test('объекты выравниваются, раскладываются поровну и слушаются меню правой кнопки', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Фигуры');
  await e.pull(0, [60, 100], [120, 140]);
  await e.tool('Фигуры');
  await e.pull(0, [220, 180], [300, 200]);
  await e.tool('Фигуры');
  await e.pull(0, [400, 420], [440, 480]);
  await e.tool('Выбрать');
  await page.keyboard.press('Control+a');
  await expect(page.locator('.insp')).toContainText('3');
  await page.getByRole('button', { name: /^Выровнять .*верх/ }).click();
  let list = await e.objects();
  expect(new Set(list.map((o) => Math.round(o.y))).size).toBe(1);
  await page.getByRole('button', { name: 'Поровну в ряд' }).click();
  list = (await e.objects()).sort((a, b) => a.x - b.x);
  const gaps = [list[1].x - list[0].x - list[0].w, list[2].x - list[1].x - list[1].w];
  expect(gaps[0]).toBeCloseTo(gaps[1], 0);
  await page.keyboard.press('Escape');
  const first = list[0];
  // Фигура без заливки берётся за линию, а внутри неё лежит лист
  await page.mouse.click(...(await e.spot(0, first.x + first.w / 2, first.y)), { button: 'right' });
  await page.getByRole('menuitem', { name: /^Дублировать(?! лист)/ }).click();
  await expect.poll(async () => (await e.objects()).length).toBe(4);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await e.objects()).length).toBe(3);
  // Меню пустого места предлагает действия с листом
  await page.mouse.click(...(await e.spot(0, 300, 760)), { button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Вставить сюда' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(e.errors).toEqual([]);
});

test('щелчок колёсиком ничего не вставляет ни на лист, ни при закрытии вкладки', async ({ page }) => {
  const e = await start(page, 'pdf', 'long');
  await page.evaluate(() => { location.hash = `/editor/${window.ids[1]}`; });
  await expect(page.getByRole('tab')).toHaveCount(2);
  // В Linux выделенное само ложится в отдельный буфер, а колёсико вставляет его оттуда
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: 'Найти в документе' }).pressSequentially('чужие слова');
  await page.keyboard.press('ControlOrMeta+a');
  const box = (await page.locator('.canvas').first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 12);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'middle' });
  await page.waitForTimeout(300);
  expect(await e.objects(e.ids[1])).toEqual([]);
  await page.getByRole('tab').last().click({ button: 'middle' });
  await expect(page.getByRole('tab')).toHaveCount(1);
  await page.waitForTimeout(300);
  expect(await e.objects()).toEqual([]);
  expect(e.errors).toEqual([]);
});

test('подпись рисуется в поле и сразу оказывается на курсоре', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Подпись');
  await page.getByRole('button', { name: 'Создать подпись' }).click();
  // Safari на iPhone не видит запрета прокрутки на самом рисунке: палец двигал окно, и росчерк пропадал
  await expect(page.locator('.pad')).toHaveCSS('touch-action', 'none');
  const box = (await page.getByRole('img', { name: 'Поле для подписи' }).boundingBox())!;
  await e.drag([box.x + 60, box.y + 140], [box.x + 180, box.y + 40]);
  await e.drag([box.x + 180, box.y + 40], [box.x + 330, box.y + 130]);
  await expect(page.getByText('Распишитесь здесь')).toBeHidden();
  await page.getByRole('button', { name: 'Убрать последний штрих' }).click();
  await page.getByRole('button', { name: 'Сохранить подпись' }).click();
  await e.click(0, 200, 140);
  await expect.poll(async () => (await e.objects()).length).toBe(1);
  // Остался один штрих, снизу вверх: подпись вышла не шире пера, а во весь росчерк
  const [o] = await e.objects();
  expect(o.w / o.h).toBeCloseTo(120 / 100, 0);
  expect(e.errors).toEqual([]);
});

test('подпись снимается с фотографии и ложится на лист без серого фона', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Подпись');
  await page.getByRole('button', { name: 'Создать подпись' }).click();
  await page.getByRole('radio', { name: 'С фотографии' }).click();
  const photo = Buffer.from(await page.evaluate(() => window.H.signaturePhoto()), 'base64');
  await give(page, () => page.locator('dialog[open]').getByRole('button', { name: /фото/i }).first().click(), { name: 'Подпись.jpg', mimeType: 'image/jpeg', buffer: photo });
  const done = page.getByRole('button', { name: 'Сохранить подпись' });
  await expect(done).toBeEnabled(within(10));
  await done.click();
  const at = { x: 60, y: 90, w: 60, h: 30 };
  const clean = await page.evaluate(([id, r]) => window.H.tone(id as string, 0, r as never), [e.ids[0], at]);
  // Новая подпись сразу на курсоре
  await e.click(0, 200, 140);
  const [o] = await e.objects();
  expect(o).toMatchObject({ kind: 'image' });
  const file = await e.saved();
  expect(file.ok, file.log).toBe(true);
  const [r, g, b] = await page.evaluate(([id, r]) => window.H.tone(id as string, 0, r as never), [e.ids[0], { x: o.x + 2, y: o.y + 2, w: 8, h: 6 }]);
  // Угол картинки прозрачный: бумага под ним осталась белой
  expect(Math.min(r, g, b)).toBeGreaterThan(Math.min(...clean, 245) - 12);
  expect(e.errors).toEqual([]);
});

test('картинка берётся с компьютера, свой шрифт попадает в список и в файл', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Картинка');
  await give(page, () => page.locator('.insp').getByRole('button', { name: /файл|картинк|компьютер/i }).first().click(), 'tests/fixtures/photo.heic');
  await expect(page.locator('.insp .asset')).toHaveCount(1, within(10));
  await e.click(0, 300, 500);
  await expect.poll(async () => (await e.objects()).length).toBe(1);
  expect((await e.objects())[0]).toMatchObject({ kind: 'image' });
  await page.evaluate(() => { location.hash = '#/library'; });
  await give(page, () => page.locator('.lib section', { hasText: 'Свои шрифты' }).getByRole('button', { name: /^(Из файла|Добавить шрифт)$/ }).click(), 'public/fonts/pdf/Pacifico-Regular.ttf');
  await expect(page.locator('.lib-card')).toContainText(['Pacifico']);
  await page.evaluate((id) => { location.hash = `#/editor/${id}`; }, e.ids[0]);
  await page.waitForSelector('.page canvas[data-ready]');
  await e.tool('Текст');
  const font = page.locator('.insp').getByLabel('Шрифт');
  const own = await font.evaluate((s: HTMLSelectElement) => [...s.options].filter((o) => /Pacifico/.test(o.text)).map((o) => o.value));
  await font.selectOption(own[own.length - 1]);
  await e.click(0, 90, 720);
  await page.waitForSelector('.txt textarea');
  await page.keyboard.insertText('Своим шрифтом');
  await page.keyboard.press('Escape');
  const file = await e.saved();
  expect(file.ok, file.log).toBe(true);
  expect(file.text).toContain('Своим шрифтом');
  expect(e.errors).toEqual([]);
});

test('лист переставляется мышью в полосе листов', async ({ page }) => {
  const e = await start(page, 'pdf');
  const slot = (n: number) => page.locator('.thumbs .th').nth(n);
  const [a, b] = [(await slot(0).boundingBox())!, (await slot(1).boundingBox())!];
  const before = (await e.saved()).text;
  await e.drag([a.x + a.width / 2, a.y + 40], [b.x + b.width / 2, b.y + b.height - 6]);
  await expect.poll(async () => (await e.saved()).text.slice(0, 40)).not.toBe(before.slice(0, 40));
  const after = (await e.saved()).text;
  expect(after.length).toBeGreaterThan(before.length * 0.95);
  expect(after.indexOf('Предмет договора')).toBeGreaterThan(after.indexOf('Заключительные'));
  expect(e.errors).toEqual([]);
});

test('действия с листами, выбранные одно за другим, попадают на те листы, которые выбрали', async ({ page }) => {
  const e = await start(page, 'ladder');
  /** Два действия подряд: второе выбирают, пока первое ещё собирает файл */
  const both = (one: [string, ...unknown[]], two: [string, ...unknown[]]) => page.evaluate(async ([id, ...list]) => {
    const actions = await import('/src/editor/actions.ts' as string);
    await Promise.all(list.map(([what, ...args]) => actions[what as string](id, ...args)));
  }, [e.ids[0], one, two] as const);
  const order = async () => (await e.saved()).pages.map((p) => (p.width - 200) / 10);
  const back = () => page.evaluate((id) => { window.E.undo(id); window.E.undo(id); }, e.ids[0]);
  for (const [one, two, want] of [
    [['pageOp', 'copy', 0], ['pageOp', 'copy', 4], [1, 1, 2, 3, 4, 5, 5, 6, 7, 8, 9, 10]],
    [['pageOp', 'remove', 2], ['pageOp', 'remove', 4], [1, 2, 4, 6, 7, 8, 9, 10]],
    [['pageOp', 'down', 0], ['pageOp', 'down', 0], [2, 3, 1, 4, 5, 6, 7, 8, 9, 10]],
    [['pageOp', 'up', 1], ['pageOp', 'up', 1], [2, 1, 3, 4, 5, 6, 7, 8, 9, 10]],
    [['pageOp', 'copy', 8], ['movePage', 1, 9], [1, 3, 4, 5, 6, 7, 8, 9, 9, 2, 10]],
    [['pageOp', 'remove', 0], ['movePage', 1, 10], [3, 4, 5, 6, 7, 8, 9, 10, 2]],
  ] as [[string, ...unknown[]], [string, ...unknown[]], number[]][]) {
    await both(one, two);
    expect(await order(), `${one} и ${two}`).toEqual(want);
    await back();
    expect(await order(), 'после отмены').toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  }
  // Второй щелчок по «Убрать» приходит, когда листа уже нет: соседний лист он не трогает
  await both(['pageOp', 'remove', 2], ['pageOp', 'remove', 2]);
  expect(await order()).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10]);
  expect(e.errors).toEqual([]);
});

test('два пальца приближают лист', { tag: '@chrome' }, async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/app.html#/sample');
  await page.waitForSelector('.fsheet');
  await page.evaluate(() => { location.hash = '#/editor'; });
  await page.waitForSelector('.page canvas[data-ready]');
  const z = await zoomOf(page);
  const box = (await page.locator('.canvas').first().boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', d: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x - d, y, id: 1 }, { x: x + d, y, id: 2 }] });
  await touch('touchStart', 40);
  for (const d of [55, 70, 90, 110]) await touch('touchMove', d);
  await touch('touchEnd', 0);
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(z * 1.6);
  expect(errors).toEqual([]);
  await context.close();
});

test('на iPhone щипок меняет масштаб документа, даже если пальцы легли на панели вокруг листа', { tag: '@chrome' }, async ({ browser }) => {
  for (const platform of ['iPhone', 'Linux armv81']) {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });
    await context.addInitScript((platform) => Object.defineProperty(navigator, 'platform', { get: () => platform }), platform);
    const page = await context.newPage();
    await page.goto('/app.html#/sample');
    await page.waitForSelector('.fsheet');
    await page.evaluate(() => { location.hash = '#/view'; });
    await page.waitForSelector('.page canvas[data-ready]');
    const z = await zoomOf(page);
    const cdp = await context.newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...ys: number[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: ys.map((y, id) => ({ x: 195, y, id })) });
    /** Верхний палец на шапке, нижний на меню внизу: пальцы сходятся к середине */
    const squeeze = async (late: boolean) => {
      if (late) await touch('touchStart', 24);
      await touch('touchStart', 24, 776);
      for (const d of [40, 90, 140, 200]) await touch('touchMove', 24 + d, 776 - d);
      await touch('touchEnd');
    };
    for (const late of [false, true]) await squeeze(late);
    // Другие телефоны в ответ приближают саму страницу, и отнимать это у человека незачем
    if (platform === 'iPhone') await expect.poll(() => zoomOf(page)).toBeLessThan(z * 0.5);
    else expect(await zoomOf(page)).toBe(z);
    await context.close();
  }
});

test('если приблизили саму страницу, щипок по листу возвращает её, а документ ждёт', { tag: '@chrome' }, async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });
  const page = await context.newPage();
  await page.goto('/app.html#/sample');
  await page.waitForSelector('.fsheet');
  await page.evaluate(() => { location.hash = '#/view'; });
  await page.waitForSelector('.page canvas[data-ready]');
  const cdp = await context.newCDPSession(page);
  const scale = () => page.evaluate(() => visualViewport!.scale);
  const squeeze = async () => {
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', d = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: d ? [{ x: 195, y: 400 - d, id: 1 }, { x: 195, y: 400 + d, id: 2 }] : [] });
    await touch('touchStart', 200);
    for (const d of [180, 150, 120, 90, 60, 40]) await touch('touchMove', d);
    await touch('touchEnd');
  };
  const z = await zoomOf(page);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await expect.poll(scale).toBe(2);
  await squeeze();
  await expect.poll(scale).toBe(1);
  expect(await zoomOf(page)).toBe(z);
  await squeeze();
  await expect.poll(() => zoomOf(page)).toBeLessThan(z * 0.5);
  expect(await scale()).toBe(1);
  await context.close();
});

/** Касания подряд, как пальцем. Время проставлено в них самих: на занятом компьютере команды доходят дольше, чем длится пауза у человека. */
async function touches(page: Page, ...at: [x: number, y: number][]) {
  const cdp = await page.context().newCDPSession(page);
  const start = Date.now() / 1000 - 0.2 * at.length;
  for (const [i, [x, y]] of at.entries()) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }], timestamp: start + i * 0.18 });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: start + i * 0.18 + 0.05 });
  }
}
/** Касания в одном месте: быстро и не сдвигаясь */
const taps = (page: Page, x: number, y: number, times = 2) => touches(page, ...Array.from({ length: times }, (): [number, number] => [x, y]));

test('двойное касание приближает документ под пальцем, второе возвращает прежний вид', { tag: '@chrome' }, async ({ browser }) => {
  const { page, errors } = await phone(browser, 'openViewer');
  const z = await zoomOf(page);
  /** Какое место листа сейчас под пальцем, в точках листа */
  const under = (x: number, y: number) => page.evaluate(([x, y]) => {
    const r = document.querySelector('.page')!.getBoundingClientRect();
    const z = Number(document.querySelector<HTMLElement>('.canvas')!.dataset.z);
    return [(x - r.left) / z, (y - r.top) / z];
  }, [x, y]);
  const place = await under(240, 380);
  await taps(page, 240, 380);
  await expect.poll(() => zoomOf(page)).toBeCloseTo(z * 2.2, 2);
  const [x, y] = await under(240, 380);
  expect(Math.hypot(x - place[0], y - place[1])).toBeLessThan(2);
  await page.waitForTimeout(600);
  await taps(page, 200, 420);
  await expect.poll(() => zoomOf(page)).toBeCloseTo(z, 2);
  // Лист снова держится ширины окна, а не просто оказался такого же размера
  await page.setViewportSize({ width: 430, height: 760 });
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(z * 1.05);

  // Маркером два касания — это две пометки или ничего, но не приближение. И заметка открывается первым же касанием.
  await page.setViewportSize({ width: 390, height: 760 });
  await expect.poll(() => zoomOf(page)).toBeCloseTo(z, 2);
  await page.getByRole('button', { name: 'Маркер', exact: true }).tap();
  await page.waitForTimeout(600);
  await taps(page, 240, 380);
  await page.waitForTimeout(400);
  expect(await zoomOf(page)).toBeCloseTo(z, 2);
  expect(errors).toEqual([]);
  await page.context().close();
});

/** Второе касание, которое легло, едва поднялось первое, Safari на iPhone странице не отдаёт, но двойной щелчок из него делает */
const doubled = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  document.elementFromPoint(x, y)!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
}, [x, y]);

test('двойное касание работает, даже если второе касание Safari оставил себе', { tag: '@chrome' }, async ({ browser }) => {
  const { page, errors } = await phone(browser, 'openViewer');
  const z = await zoomOf(page);
  await taps(page, 240, 380, 1);
  await doubled(page, 240, 380);
  await expect.poll(() => zoomOf(page)).toBeCloseTo(z * 2.2, 2);
  // Мышью дважды щёлкают по слову: документ от этого не прыгает
  await page.waitForTimeout(800);
  await page.mouse.dblclick(200, 420);
  await page.waitForTimeout(400);
  expect(await zoomOf(page)).toBeCloseTo(z * 2.2, 2);
  expect(errors).toEqual([]);
  await page.context().close();
});

test('на весь экран пальцем листают у краёв листа, а середина показывает и прячет кнопки', { tag: '@chrome' }, async ({ browser }) => {
  const { page, id, errors } = await phone(browser, 'openViewer');
  const at = () => page.evaluate((id) => window.E.useEditor.getState().at[id] ?? 0, id);
  await page.getByRole('button', { name: 'Вид', exact: true }).tap();
  await page.getByRole('menuitem', { name: 'На весь экран' }).tap();
  const bar = page.locator('.full-bar');
  const seen = () => bar.evaluate((x) => Number(getComputedStyle(x).opacity));
  const exit = (await page.getByRole('button', { name: 'Выйти из полного экрана' }).boundingBox())!;
  const [x, y] = [exit.x + exit.width / 2, exit.y + exit.height / 2];
  await expect.poll(seen).toBe(1);
  await expect.poll(seen, within(8)).toBe(0);
  // Если до щелчка на экране проявится кнопка, Safari на iPhone решит, что касание было ради неё, и щелчка не пришлёт
  await page.evaluate(() => {
    const w = window as { early?: boolean };
    addEventListener('touchend', () => { w.early ||= !document.querySelector('.full-bar.quiet'); }, true);
  });
  await page.touchscreen.tap(350, 380);
  await expect.poll(at).toBe(1);
  await page.touchscreen.tap(40, 380);
  await expect.poll(at).toBe(0);
  expect(await seen()).toBe(0);
  // Погасшую кнопку вслепую не нажать: касание в этом месте только показывает полосу
  await page.touchscreen.tap(x, y);
  await expect.poll(seen).toBe(1);
  await expect(page.locator('.rd.full')).toBeVisible();
  expect(await page.evaluate(() => (window as { early?: boolean }).early)).toBe(false);
  await page.touchscreen.tap(195, 380);
  await expect.poll(seen).toBe(0);
  expect(await at()).toBe(0);
  await page.touchscreen.tap(195, 380);
  await expect.poll(seen).toBe(1);
  await page.touchscreen.tap(x, y);
  await expect(page.locator('.rd.full')).toHaveCount(0);
  expect(errors).toEqual([]);
  await page.context().close();
});

test('частые касания Listo забирает себе: Safari не приближает из-за них страницу, а галочки и ссылки работают', { tag: '@chrome' }, async ({ browser }) => {
  const { page, errors } = await phone(browser, 'openEditor');
  await page.evaluate(() => {
    const w = window as unknown as { taken: boolean[] };
    w.taken = [];
    addEventListener('click', (e) => w.taken.push(e.defaultPrevented));
  });
  const taken = () => page.evaluate(() => (window as unknown as { taken: boolean[] }).taken.splice(0));
  const quick = async (what: Locator, times: number) => {
    await what.scrollIntoViewIfNeeded();
    const b = (await what.boundingBox())!;
    await taps(page, b.x + b.width / 2, b.y + b.height / 2, times);
  };
  await quick(page.locator('.ed-zoom'), 3);
  await expect.poll(() => page.evaluate(() => (window as unknown as { taken: boolean[] }).taken.length)).toBe(3);
  // И по пустому месту: щелчок тоже не должен остаться ничьим
  await quick(page.locator('.page').first(), 2);
  await expect.poll(() => page.evaluate(() => (window as unknown as { taken: boolean[] }).taken.length)).toBe(5);
  expect(await taken()).not.toContain(false);

  await page.evaluate(() => { location.hash = '#/settings'; });
  const keep = page.locator('.check').filter({ has: page.getByRole('checkbox', { name: /Оставлять файлы на столе/ }) });
  const on = await keep.getByRole('checkbox').isChecked();
  await quick(keep, 1);
  await expect.poll(() => keep.getByRole('checkbox').isChecked()).toBe(!on);
  await quick(page.getByRole('navigation').getByRole('link', { name: 'Страницы' }), 1);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/pages');
  expect(await taken()).not.toContain(true);
  expect(errors).toEqual([]);
  await page.context().close();
});

/* ---------- Экранная клавиатура ---------- */

const KEYS = 340;
/** Телефон с открытым образцом: окно высотой 760 точек, из них клавиатура закроет 340 */
async function phone(browser: Browser, open: 'openViewer' | 'openEditor') {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 760 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/app.html');
  const [id] = await page.evaluate(async (open) => {
    window.H = (await import('/tests/e2e/harness.ts' as string)) as typeof window.H;
    window.E = await window.H.editor();
    return window.H[open]('pdf');
  }, open);
  await page.waitForSelector('.page canvas[data-ready]');
  /** Верх и низ предмета на экране */
  const span = (what: string) => page.locator(what).evaluate((x) => { const r = x.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; });
  /** Предмет целиком между верхом листа и клавиатурой */
  const above = async (what: string, top: number, line = 760 - KEYS) => {
    await expect.poll(async () => (await span(what))[1]).toBeLessThanOrEqual(line);
    expect((await span(what))[0]).toBeGreaterThanOrEqual(top);
  };
  return { page, id, errors, span, above, tool: (name: string) => page.locator('.ed-tools').getByRole('button', { name, exact: true }).tap() };
}

test('после касания на телефоне кнопка не остаётся подсвеченной и подсказка сама не всплывает', { tag: '@chrome' }, async ({ browser }) => {
  const { page, errors } = await phone(browser, 'openEditor');
  const button = page.locator('.ed-tools').getByRole('button', { name: 'Текст', exact: true });
  const back = () => button.evaluate((x) => getComputedStyle(x).backgroundColor);
  const was = await back();
  // Вслед за касанием iPhone шлёт движение мыши, которой нет. Кнопка под ним может быть уже другая: экран успел смениться
  const r = (await button.boundingBox())!;
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  expect(await button.evaluate((x) => x.matches(':hover'))).toBe(true);
  await page.waitForTimeout(900);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  expect(await back()).toBe(was);
  expect(errors).toEqual([]);
  await page.context().close();
});

test('на телефоне листы переставляют кнопкой под листом: она на виду и под неё хватает пальца', { tag: '@chrome' }, async ({ browser }) => {
  const { page, id, errors } = await phone(browser, 'openEditor');
  await page.getByRole('button', { name: 'Показать листы' }).tap();
  const more = page.getByRole('button', { name: 'Действия с листом 1' });
  await expect(more).toHaveCSS('opacity', '1');
  const r = (await more.boundingBox())!;
  expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(32);
  const first = () => page.evaluate((id) => window.H.saved(id).then((x) => x.text.slice(0, 40)), id);
  const was = await first();
  await more.tap();
  await page.getByRole('menuitem', { name: 'Опустить' }).tap();
  await expect.poll(first).not.toBe(was);
  expect(errors).toEqual([]);
  await page.context().close();
});

test('клавиатура на экране не закрывает заметку: над ней и карточка, и сам значок', { tag: '@chrome' }, async ({ browser }) => {
  const { page, errors, span, above, tool } = await phone(browser, 'openViewer');
  const [top, bottom] = await span('.canvas');
  await tool('Заметка');
  await page.touchscreen.tap(200, (top + bottom) / 2 + 130);
  await expect(page.locator('.nc textarea')).toBeFocused();
  await softKeys(page, KEYS);
  await above('.nc', top);
  await above('.frame.thin', top, (await span('.nc'))[0]);
  await page.locator('.nc').getByRole('button', { name: 'Закрыть' }).tap();
  await softKeys(page, 0);
  await expect.poll(() => span('.canvas')).toEqual([top, bottom]);
  expect(errors).toEqual([]);
  await page.context().close();
});

test('текст, который набирают внизу листа, поднимается над клавиатурой, а масштаб прежний', { tag: '@chrome' }, async ({ browser }) => {
  const { page, id, errors, span, above, tool } = await phone(browser, 'openEditor');
  await page.evaluate(() => window.E.useEditor.setState((s) => ({ zoom: s.zoom.map(() => 'page' as const) as typeof s.zoom })));
  await tool('Текст');
  const [top, bottom] = await span('.canvas');
  const z = await zoomOf(page);
  await page.touchscreen.tap(200, bottom - 60);
  await expect(page.locator('.txt textarea')).toBeFocused();
  await softKeys(page, KEYS);
  await above('.txt textarea', 52);
  expect(await zoomOf(page)).toBe(z);
  await page.keyboard.insertText('Согласовано');
  await softKeys(page, 0);
  await expect.poll(() => span('.canvas')).toEqual([top, expect.any(Number)]);
  expect(await page.evaluate((id) => window.E.docOf(id)!.objects.map((o) => o.kind === 'text' && o.text), id)).toEqual(['Согласовано']);

  // Свойства внизу экрана: поле адреса открыто для ввода и видно
  await page.keyboard.press('Escape');
  await tool('Ссылка');
  await page.touchscreen.tap(120, top + 160);
  const url = '.insp input[aria-label="Адрес ссылки"]';
  await expect(page.locator(url)).toBeFocused();
  await softKeys(page, KEYS);
  await above(url, 52);
  await softKeys(page, 0);

  // У заметки в редакторе курсор тоже остаётся в поле, хотя вслед за касанием приходит «нажатие мыши» по листу
  await page.keyboard.press('Escape');
  await tool('Заметка');
  await page.touchscreen.tap(120, top + 90);
  await expect(page.getByRole('textbox', { name: 'Текст заметки' })).toBeFocused();
  expect(errors).toEqual([]);
  await page.context().close();
});

test('окно с полем встаёт над клавиатурой, и под полем видно, что нашлось', { tag: '@chrome' }, async ({ browser }) => {
  const { page, errors, above, span } = await phone(browser, 'openViewer');
  await page.getByRole('button', { name: 'Найти инструмент' }).tap();
  await expect(page.getByRole('textbox', { name: 'Поиск инструмента' })).toBeFocused();
  await softKeys(page, KEYS);
  await above('dialog[open]', 0);
  await above('dialog[open] input', 0);
  expect(760 - KEYS - (await span('dialog[open] input'))[1]).toBeGreaterThan(110);
  // Список прокрутили до конца: последний инструмент виден целиком, а строка поиска осталась на месте
  const field = await span('dialog[open] input');
  await page.locator('.finder .row').last().evaluate((x) => x.scrollIntoView({ block: 'end' }));
  await above('.finder .row:last-child', field[1]);
  expect(await span('dialog[open] input')).toEqual(field);
  expect(errors).toEqual([]);
  await page.context().close();
});

test('пустой поиск на телефоне закрывается вместе с документом, а с запросом переходит следом и клавиатуру сам не поднимает', { tag: '@chrome' }, async ({ browser }) => {
  const { page, id, errors, span } = await phone(browser, 'openViewer');
  const field = page.getByRole('search').getByRole('textbox');
  const to = async (place: 'view' | 'editor') => { await page.evaluate((h) => { location.hash = h; }, `#/${place}/${id}`); await page.waitForSelector(`.ed${place === 'view' ? '.rd' : ':not(.rd)'} .page canvas[data-ready]`); };
  await page.getByRole('button', { name: 'Найти в документе' }).tap();
  await expect(field).toBeFocused();
  await to('editor');
  await expect(field).toHaveCount(0);
  // Пока ищут, свойства не отнимают место у листа
  await page.getByRole('button', { name: 'Найти в документе' }).tap();
  await expect(field).toBeFocused();
  await softKeys(page, KEYS);
  await expect(page.locator('.insp')).toBeHidden();
  await expect.poll(async () => { const [top, bottom] = await span('.canvas'); return bottom - top; }).toBeGreaterThan(200);
  await field.fill('Поставщик');
  await expect(page.locator('.findbar .num')).toContainText('1 из');
  await softKeys(page, 0);
  await to('view');
  await expect(field).toHaveValue('Поставщик');
  await expect(field).not.toBeFocused();
  expect(errors).toEqual([]);
  await page.context().close();
});

/* ---------- Телефон лежит на боку ---------- */

/** Телефон с вырезом экрана: по бокам закрыто по 59 точек, снизу 21, а по высоте браузер оставляет 343 */
const CUT = 59;
async function lying(browser: Browser) {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 852, height: 343 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: CUT, right: CUT, bottom: 21 } });
  await page.goto('/app.html');
  await page.evaluate(async () => {
    window.H = (await import('/tests/e2e/harness.ts' as string)) as typeof window.H;
    window.E = await window.H.editor();
    await window.H.deskSamples('pdf');
  });
  const go = async (hash: string, ready: string) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.locator(ready).first().waitFor(within(20)); };
  return { page, go };
}

test('телефон лежит на боку: под вырезом экрана нет ни кнопок, ни текста', { tag: '@chrome' }, async ({ browser }) => {
  allow(60);
  const { page, go } = await lying(browser);
  /** Что из нужного лежит в полосах, которых не видно */
  const covered = () => page.evaluate((cut) => {
    const out = new Set<string>();
    for (const x of [4, cut / 2, cut - 4, innerWidth - cut + 4, innerWidth - cut / 2, innerWidth - 4]) for (let y = 4; y < innerHeight; y += 8) {
      const hit = document.elementFromPoint(x, y)?.closest('button, a, input, select, textarea, label, h1, h2, h3, p, li, img, .page');
      if (hit) out.add(`${location.hash} ${hit.tagName.toLowerCase()} ${(hit.getAttribute('aria-label') ?? hit.textContent ?? '').slice(0, 30)}`);
    }
    return [...out];
  }, CUT);
  const screens = [['', '.desk .fsheet'], ['/t/compress', '.bench-do .btn'], ['/t/summary', '.bench-panel'], ['/view', '.page canvas[data-ready]'], ['/editor', '.page canvas[data-ready]'], ['/pages', '.leaf canvas[data-ready]'], ['/scenarios', '.page-screen, .scn, main h1'], ['/library', 'main h1'], ['/settings', '.settings']];
  const found: string[] = [];
  for (const [hash, ready] of screens) {
    await go(hash, ready);
    found.push(...(await covered()));
  }
  // Панель слева и окна тоже держатся в стороне
  await go('/view', '.page canvas[data-ready]');
  await page.getByRole('button', { name: 'Показать листы' }).tap();
  await expect(page.locator('.side .th').first()).toBeVisible();
  await page.waitForTimeout(400);
  found.push(...(await covered()).filter((x) => !x.includes('Закрыть панель')));
  await page.getByRole('button', { name: 'Спрятать листы' }).tap();
  await page.getByRole('button', { name: 'Найти инструмент' }).tap();
  await page.waitForTimeout(400);
  found.push(...(await covered()));
  expect(found).toEqual([]);
  await page.context().close();
});

test('телефон лежит на боку: листу остаётся большая часть экрана, а подпись ложится под палец', { tag: '@chrome' }, async ({ browser }) => {
  const { page, go } = await lying(browser);
  const high = () => page.locator('.canvas').evaluate((x) => x.clientHeight);
  await go('/view', '.page canvas[data-ready]');
  expect(await high()).toBeGreaterThanOrEqual(250);
  await go('/editor', '.ed:not(.rd) .page canvas[data-ready]');
  expect(await high()).toBeGreaterThanOrEqual(210);
  await page.locator('.ed-tools').getByRole('button', { name: 'Подпись', exact: true }).tap();
  await page.getByRole('button', { name: 'Создать подпись' }).tap();
  const pad = page.locator('dialog[open] .pad > svg');
  await page.waitForTimeout(400);
  const box = (await pad.boundingBox())!;
  // Поле видно целиком, и до кнопки «Сохранить» не нужно прокручивать
  expect(box.y + box.height).toBeLessThanOrEqual((await page.locator('dialog[open] .modal-foot').boundingBox())!.y + 1);
  const [from, to] = [box.x + 30, box.x + box.width - 30];
  const y = box.y + box.height / 2;
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(to, y, { steps: 12 });
  await page.mouse.up();
  const line = await pad.locator('> path').last().evaluate((x) => { const r = x.getBoundingClientRect(); return [r.left, r.right, (r.top + r.bottom) / 2]; });
  expect(Math.abs(line[0] - from)).toBeLessThan(6);
  // Перо сглаживает движение и к концу быстрого росчерка немного отстаёт
  expect(Math.abs(line[1] - to)).toBeLessThan(40);
  expect(Math.abs(line[2] - y)).toBeLessThan(6);
  await page.context().close();
});

test('телефон лежит на боку: набирают над клавиатурой, а шапка уступает ей место', { tag: '@chrome' }, async ({ browser }) => {
  const { page, go } = await lying(browser);
  const side = 176;
  const above = async (what: string) => {
    await expect.poll(() => page.locator(what).evaluate((x) => Math.round(x.getBoundingClientRect().bottom))).toBeLessThanOrEqual(343 - side);
    expect(await page.locator(what).evaluate((x) => Math.round(x.getBoundingClientRect().top))).toBeGreaterThanOrEqual(0);
  };
  await go('/view', '.page canvas[data-ready]');
  await page.locator('.ed-tools').getByRole('button', { name: 'Заметка', exact: true }).tap();
  await page.touchscreen.tap(300, 150);
  await softKeys(page, side);
  await above('.nc textarea');
  await softKeys(page, 0);
  await page.locator('.nc').getByRole('button', { name: 'Закрыть' }).tap();
  await go('/editor', '.ed:not(.rd) .page canvas[data-ready]');
  await page.locator('.ed-tools').getByRole('button', { name: 'Текст', exact: true }).tap();
  const c = (await page.locator('.canvas').boundingBox())!;
  await page.touchscreen.tap(c.x + c.width / 2, c.y + c.height - 40);
  await expect(page.locator('.txt textarea')).toBeFocused();
  await softKeys(page, side);
  await above('.txt textarea');
  // Лист занимает всё, что осталось над клавиатурой, и не уходит под неё
  expect(await page.locator('.canvas').evaluate((x) => x.clientHeight)).toBeGreaterThanOrEqual(150);
  expect(await page.locator('.canvas').evaluate((x) => Math.round(x.getBoundingClientRect().bottom))).toBeLessThanOrEqual(343 - side);
  await softKeys(page, 0);
  await go('/t/protect', '.bench-do .btn');
  await page.getByLabel('Пароль на открытие').tap();
  await softKeys(page, side);
  await above('input[type=password]:focus');
  await page.context().close();
});

test('на телефоне кнопка ведёт к настройкам инструмента и обратно к образцу', { tag: '@chrome' }, async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 700 } });
  try {
    const page = await context.newPage();
    await page.goto('/app.html');
    await page.evaluate(async (h) => (await import(h)).deskSamples('pdf'), '/tests/e2e/harness.ts');
    await page.goto('/app.html#/t/stamp');
    await expect(page.locator('.pv-page canvas')).toBeVisible();
    const top = (s: string) => page.locator(s).evaluate((x) => Math.round(x.getBoundingClientRect().top));
    const header = await page.locator('.top').evaluate((x) => x.getBoundingClientRect().height);
    const button = (name: string) => page.locator('.bench-go').getByRole('button', { name });
    // Настройки начинаются ниже края экрана: без кнопки о них не догадаться
    expect(await top('.bench-fields')).toBeGreaterThan(700);
    await button('Настройки').tap();
    await expect(button('Образец')).toBeVisible();
    await expect.poll(() => top('.bench-fields')).toBe(header);
    await button('Образец').tap();
    await expect(button('Настройки')).toBeVisible();
    await expect.poll(() => top('.pv')).toBeGreaterThanOrEqual(header);
    expect(await top('.pv')).toBeLessThan(300);
  } finally {
    await context.close();
  }
});

test('курсор встаёт в поле во время самого касания, иначе iPhone не откроет клавиатуру', { tag: '@chrome' }, async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 760 } });
  try {
    const page = await context.newPage();
    await page.goto('/app.html');
    await page.evaluate(async (h) => (await import(h)).deskSamples('pdf'), '/tests/e2e/harness.ts');
    await page.goto('/app.html#/editor');
    await expect(page.locator('.ed:not(.rd) .page canvas[data-ready]').first()).toBeVisible();
    // touchend приходит сразу за pointerup: открыть клавиатуру может только то, что получило курсор до него. Слушаем там, где
    // касание началось: ручку, на которую оно пришлось, могли уже убрать с листа, и до окна событие не дойдёт
    await page.evaluate(() => {
      const took = ((window as { took?: boolean[] }).took = [] as boolean[]);
      addEventListener('touchstart', (e) => e.target!.addEventListener('touchend', () => took.push(!!document.activeElement?.matches('textarea')), { once: true }));
    });
    /** По каждому касанию с прошлого вопроса: стоял ли к его концу курсор в поле */
    const took = () => page.evaluate(() => (window as { took?: boolean[] }).took!.splice(0));
    const ready = async () => (await took()).at(-1);
    const tool = (name: string) => page.locator('.ed-tools').getByRole('button', { name, exact: true });
    const field = page.locator('.txt textarea');

    await tool('Текст').tap();
    const c = (await page.locator('.canvas').boundingBox())!;
    await page.touchscreen.tap(c.x + c.width / 2, c.y + 180);
    expect(await ready(), 'новый текст').toBe(true);
    await expect(field).toBeFocused();
    await expect(page.locator('.spare')).toHaveCount(0);
    await page.keyboard.type('Привет');
    await expect(field).toHaveValue('Привет');

    await tool('Править').tap();
    await expect(field).toHaveCount(0);
    // Второй лист иногда дочитывается раньше первого, и просто первый кусок текста на странице был бы уже его
    await page.locator('[data-page="0"] .item:not(.img)').first().tap();
    expect(await ready(), 'текст страницы').toBe(true);
    await expect(field).toBeFocused();
    expect((await field.inputValue()).length).toBeGreaterThan(3);
    await expect(page.locator('.spare')).toHaveCount(0);

    // Второе касание подряд открывает надпись снова, даже если попало в ручку её рамки
    await tool('Выбрать').tap();
    await expect(field).toHaveCount(0);
    await page.waitForTimeout(500);
    const own = (await page.locator('.page .txt').first().boundingBox())!;
    await took();
    await touches(page, [own.x + 4, own.y + own.height / 2], [own.x + 12, own.y + own.height / 2 + 3]);
    expect(await took(), 'открывает второе касание, а не первое').toEqual([false, true]);
    await expect(field).toBeFocused();
    await tool('Выбрать').tap();
    await page.locator('.insp').getByRole('button', { name: 'Изменить текст' }).tap();
    await expect(field).toBeFocused();
    // Второе касание могло и не дойти: тогда Safari говорит только о двойном щелчке
    await tool('Выбрать').tap();
    await expect(field).toHaveCount(0);
    await page.waitForTimeout(500);
    const [x, y] = [own.x + 4, own.y + own.height / 2];
    await page.touchscreen.tap(x, y);
    await expect(field).toHaveCount(0);
    await doubled(page, x, y);
    await expect(field).toBeFocused();

    // Дата встаёт на лист готовой, клавиатура ей ни к чему
    await tool('Текст').tap();
    await page.locator('.insp').getByRole('radio', { name: 'Дата' }).tap();
    const free = (await page.locator('.canvas').boundingBox())!;
    await page.touchscreen.tap(free.x + free.width / 2, free.y + free.height - 60);
    expect(await ready(), 'дата').toBe(false);
    await expect(page.locator('.page .txt', { hasText: /\d{4}/ })).toHaveCount(1);
    await expect(field).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('телефон на боку: над клавиатурой осталась полоска, и поле видно в ней целиком', { tag: '@chrome' }, async ({ browser }) => {
  // Столько оставляет Safari в iOS 26: окно 874×338, а клавиатура занимает 277
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 874, height: 338 } });
  try {
    const page = await context.newPage();
    await page.goto('/app.html');
    await page.evaluate(async (h) => (await import(h)).deskSamples('pdf'), '/tests/e2e/harness.ts');
    await page.goto('/app.html#/t/protect');
    const field = page.locator('.bench-fields input[type=password]').first();
    await field.tap();
    await expect(field).toBeFocused();
    await softKeys(page, 277);
    await expect.poll(() => field.evaluate((x) => { const r = x.getBoundingClientRect(); return r.top >= 0 && r.bottom <= 61; })).toBe(true);
    await page.keyboard.type('abc');
    await expect(field).toHaveValue('abc');
  } finally {
    await context.close();
  }
});

test('на планшете поля инструмента и главная кнопка встают над клавиатурой', { tag: '@chrome' }, async ({ browser }) => {
  // Планшет лежит, планшет стоит, большой телефон лежит: на нём над клавиатурой остаются одни поля
  for (const [width, height, keys, button] of [[1180, 820, 400, true], [820, 1180, 420, true], [932, 370, 190, false]] as const) {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width, height } });
    try {
      const page = await context.newPage();
      await page.goto('/app.html');
      await page.evaluate(async (h) => (await import(h)).deskSamples('pdf'), '/tests/e2e/harness.ts');
      await page.goto('/app.html#/t/watermark');
      const field = page.getByPlaceholder('Все. Или');
      await field.tap();
      await expect(field).toBeFocused();
      await softKeys(page, keys);
      const box = (what: Locator) => what.evaluate((x) => { const r = x.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; });
      await expect.poll(async () => (await box(field))[1], `${width}: поле`).toBeLessThanOrEqual(height - keys);
      expect((await box(field))[0], `${width}: поле`).toBeGreaterThanOrEqual(0);
      const main = page.locator('.bench-go .btn.main');
      if (button) expect((await box(main))[1], `${width}: кнопка`).toBeLessThanOrEqual(height - keys);
      else await expect(main).toBeHidden();
      await softKeys(page, 0);
      await expect(main).toBeVisible();
      // Текст на самом низу листа поднимается над клавиатурой и не ложится к ней вплотную
      await page.goto('/app.html#/editor');
      await expect(page.locator('.ed:not(.rd) .page canvas[data-ready]').first()).toBeVisible();
      await page.locator('.ed-tools').getByRole('button', { name: 'Текст', exact: true }).tap();
      const c = (await page.locator('.canvas').boundingBox())!;
      await page.touchscreen.tap(c.x + c.width / 2, c.y + c.height - 40);
      await expect(page.locator('.txt textarea')).toBeFocused();
      await softKeys(page, keys);
      await expect.poll(async () => (await box(page.locator('.txt textarea')))[1], `${width}: текст`).toBeLessThanOrEqual(height - keys - 20);
    } finally {
      await context.close();
    }
  }
});

test('фото листа превращается в ровную страницу', async ({ page }) => {
  await page.goto('/app.html#/t/scan');
  const photo = Buffer.from(await page.evaluate(async () => ((await import('/tests/e2e/harness.ts' as string)) as typeof import('./harness')).deskPhoto()), 'base64');
  await give(page, () => page.getByRole('button', { name: 'Выбрать фото' }).click(), { name: 'Фото договора.jpg', mimeType: 'image/jpeg', buffer: photo });
  await expect(page.getByRole('slider', { name: 'Левый верхний угол' })).toBeVisible(within(10));
  await page.getByRole('button', { name: 'Собрать PDF' }).click();
  await expect(page.locator('.results h2')).toBeVisible(within(20));
  await page.getByRole('button', { name: 'На стол' }).click();
  const sizes = await page.evaluate(async () => {
    const h = (await import('/tests/e2e/harness.ts' as string)) as typeof import('./harness');
    return h.deskSizes((await h.desk()).useDesk.getState().files.at(-1)!.name);
  });
  expect(sizes).toHaveLength(1);
  expect(sizes[0].width / sizes[0].height).toBeCloseTo(210 / 297, 1);
});

test('файлы, брошенные мышью, ложатся на стол, а задания видны в списке', async ({ page }) => {
  await page.goto('/app.html');
  await page.waitForSelector('main');
  const heic = readFileSync('tests/fixtures/photo.heic').toString('base64');
  await page.evaluate((b) => {
    const box = new DataTransfer();
    box.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], 'IMG_0412.HEIC'));
    box.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><circle cx="50" cy="50" r="40" fill="#2b3fa8"/></svg>'], 'Знак.svg', { type: 'image/svg+xml' }));
    const at = document.querySelector('main')!;
    for (const type of ['dragenter', 'dragover', 'drop']) at.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: box }));
  }, heic);
  await expect(page.locator('.fsheet')).toHaveCount(2);
  await page.evaluate(() => { location.hash = '#/t/images-to-pdf'; });
  await page.locator('.btn.main').last().click();
  await expect(page.locator('.results')).toContainText('2 страницы', within(20));
  await page.getByRole('button', { name: 'Задания' }).click();
  await expect(page.locator('.jobs, .jobs-list').first()).toContainText('Картинки в PDF');
});
