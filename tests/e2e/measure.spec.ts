import { expect, test, type Page } from '@playwright/test';
import { copied, read, start } from './bench';

/** Метр на чертеже 1:100 в пунктах листа. Комнаты начинаются в точке 100, 300. */
const M = 10 * (72 / 25.4);
const spot = (x: number, y: number): [number, number] => [100 + x * M, 300 + y * M];
const palette = (page: Page) => page.locator('.palette');
const labels = (page: Page) => page.locator('.page > .o .measure text');

test('длину меряют одним движением: концы прилипают к углам, масштаб взят с листа', async ({ page }) => {
  const e = await read(page, 'plan');
  await page.keyboard.press('m');
  await expect(palette(page).locator('.scale-btn')).toHaveText('1:100, м');
  // Рука промахивается мимо угла на два пункта, а размер выходит точным
  const [a, b] = [spot(0, 0), spot(8.4, 0)];
  await e.pull(0, [a[0] + 2, a[1] - 1.5], [b[0] - 1.5, b[1] + 2]);
  await expect(labels(page)).toHaveText('8,40 м');
  const [o] = await e.objects();
  expect(o).toMatchObject({ kind: 'shape', shape: 'line', measure: { what: 'length', by: 100, unit: 'm' } });
  expect(o.x).toBeCloseTo(a[0], 1);
  expect(o.w).toBeCloseTo(8.4 * M, 1);
  expect(o.h).toBeCloseTo(0, 1);
  // Два щелчка дают то же самое, и до второго линия идёт за рукой
  await e.click(0, ...spot(5, 0));
  await page.mouse.move(...(await e.spot(0, ...spot(5, 3))));
  // Вдоль стены прилипать не к чему, а координаты мыши в Firefox и Safari целые: до ровных трёх метров не хватает доли пикселя
  await expect(page.locator('.laying text')).toHaveText(/^(2,9|3,0)\d м$/);
  await e.click(0, ...spot(5, 5.6));
  await expect(labels(page)).toHaveText(['8,40 м', '5,60 м']);
  await expect(page.locator('.laying')).toHaveCount(0);
  // Подпись открывает карточку: там размер, масштаб и слова
  await page.keyboard.press('Escape');
  await e.click(0, spot(4.2, 0)[0], spot(4.2, 0)[1] - 9);
  const card = page.locator('.nc');
  await expect(card.locator('output')).toHaveText('8,40 м');
  await card.locator('textarea').fill('Фасад');
  await page.keyboard.press('Escape');
  const notes = await page.evaluate((id) => window.H.savedNotes(id), e.ids[0]);
  expect(notes.map((n) => [n.kind, n.text])).toEqual([['length', 'Фасад'], ['length', '']]);
  expect(e.errors).toEqual([]);
});

test('площадь обходят по углам: последний угол можно убрать, первый замыкает контур', async ({ page }) => {
  const e = await read(page, 'plan');
  const words = await copied(page);
  await e.tool('Измерить');
  await palette(page).getByRole('radio', { name: 'Площадь' }).check({ force: true });
  for (const [x, y] of [[0, 0], [5, 0], [8.4, 5.6]]) await e.click(0, ...spot(x, y));
  await page.keyboard.press('Backspace');
  for (const [x, y] of [[5, 5.6], [0, 5.6]]) await e.click(0, ...spot(x, y));
  await e.click(0, ...spot(0, 0));
  await expect(labels(page)).toHaveText('28,00 м²');
  // Вторую комнату закрываем двойным щелчком
  for (const [x, y] of [[5, 0], [8.4, 0], [8.4, 5.6]]) await e.click(0, ...spot(x, y));
  await page.mouse.dblclick(...(await e.spot(0, ...spot(5, 5.6))));
  await expect(labels(page)).toHaveText(['28,00 м²', '19,04 м²']);
  // Начатое измерение убирает Esc, а инструмент остаётся в руке
  await e.click(0, ...spot(0, 0));
  await e.click(0, ...spot(5, 0));
  await page.keyboard.press('Escape');
  await expect(page.locator('.laying')).toHaveCount(0);
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await e.click(0, ...spot(1, 1));
  await expect(page.locator('.nc .facts')).toContainText('Периметр 21,20 м');
  await page.locator('.side').getByRole('radio', { name: 'Пометки' }).click();
  await expect(page.locator('.sums')).toHaveText('Общая площадь 47,04 м²');
  await page.getByRole('button', { name: 'Скопировать пометки' }).click();
  await expect.poll(words).toContain('Площадь 28,00 м²');
  expect(await words()).toContain('Общая площадь 47,04 м²');
  expect(e.errors).toEqual([]);
});

test('масштаб меняют для листа и для одного измерения, а незнакомый узнают по известному размеру', async ({ page }) => {
  const e = await read(page, 'book');
  // Дюйм на экране должен занять целое число точек: доли пикселя Firefox и Safari у мыши отбрасывают
  await page.evaluate(() => window.E.setZoom(0, 2));
  await expect(page.locator('.canvas')).toHaveAttribute('data-z', '2');
  await page.keyboard.press('m');
  await expect(palette(page).locator('.scale-btn')).toHaveText('1:1, мм');
  await e.pull(0, [100, 400], [100 + 72, 400]);
  await expect(labels(page)).toHaveText('25,4 мм');
  await expect(page.getByText('Это размер на бумаге')).toBeVisible();
  // Известный размер: отрезок в дюйм — это на самом деле 5 метров
  await palette(page).locator('.scale-btn').click();
  await page.getByRole('menuitem', { name: 'По известному размеру…' }).click();
  await e.pull(0, [100, 500], [100 + 72, 500]);
  const box = page.getByRole('dialog');
  await box.getByRole('textbox', { name: 'Настоящая длина' }).fill('5,08');
  await expect(box.locator('.hint')).toHaveText('Масштаб получится 1:200');
  await box.getByRole('button', { name: 'Применить' }).click();
  // Измерение, сделанное наугад, пересчиталось, линия для масштаба на листе не осталась
  await expect(labels(page)).toHaveText('5,08 м');
  await expect(palette(page).locator('.scale-btn')).toHaveText('1:200, м');
  // Другой масштаб прежние измерения не трогает, пока не попросят
  await palette(page).locator('.scale-btn').click();
  await page.getByRole('menuitemradio', { name: '1:50', exact: true }).click();
  await e.pull(0, [100, 450], [100 + 72, 450]);
  await expect(labels(page)).toHaveText(['5,08 м', '1,27 м']);
  await page.getByRole('button', { name: 'Пересчитать и прежние' }).click();
  await expect(labels(page)).toHaveText(['1,27 м', '1,27 м']);
  // Один узел на листе бывает крупнее
  await page.keyboard.press('Escape');
  await e.click(0, 136, 391);
  await page.locator('.nc .facts button').click();
  await page.getByRole('menuitemradio', { name: '1:10', exact: true }).click();
  await expect(labels(page)).toHaveText(['254 мм', '1,27 м']);
  await page.keyboard.press('Control+z');
  await expect(labels(page)).toHaveText(['1,27 м', '1,27 м']);
  expect(e.errors).toEqual([]);
});

test('концы измерения двигают ручками, и чужое измерение из файла тоже', async ({ page }) => {
  const e = await read(page, 'plan');
  await page.keyboard.press('m');
  await e.pull(0, spot(0, 0), spot(5, 0));
  await page.keyboard.press('Escape');
  // Сохраняем и открываем заново: измерение теперь записано в файле
  const id = await page.evaluate(async (id) => {
    const [{ settle }, desk] = await Promise.all([window.H.editor(), window.H.desk()]);
    await settle([id]);
    const f = desk.toPdfFile(desk.fileById(id)!);
    const [copy] = desk.addBytes([{ name: 'Сохранённый.pdf', bytes: f.bytes }]);
    location.hash = `/view/${copy.id}`;
    return copy.id;
  }, e.ids[0]);
  await expect(page.locator('.tb-name, .ed-tabs')).toContainText('Сохранённый');
  await page.waitForSelector('.page canvas[data-ready]');
  await e.click(0, spot(2.5, 0)[0], spot(2.5, 0)[1] - 9);
  await expect(page.locator('.nc output')).toHaveText('5,00 м');
  const grip = page.locator('.grip.free');
  await expect(grip).toHaveCount(2);
  const from = await grip.nth(1).boundingBox();
  const to = await e.spot(0, ...spot(8.4, 0));
  await e.drag([from!.x + from!.width / 2, from!.y + from!.height / 2], [to[0] - 2, to[1] + 2]);
  await expect(page.locator('.nc output')).toHaveText('8,40 м');
  const notes = await page.evaluate((id) => window.H.savedNotes(id), id);
  expect(notes.map((n) => n.kind)).toEqual(['length']);
  expect(e.errors).toEqual([]);
});

test('в редакторе измерение остаётся измерением: точки двигают, а наклонить или залить его нечем', async ({ page }) => {
  const e = await start(page, 'plan');
  await page.evaluate(([id, pts]) => {
    const [x, y] = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))];
    const [w, h] = [Math.max(...pts.map((p) => p[0])) - x, Math.max(...pts.map((p) => p[1])) - y];
    window.E.add(id, [{ id: 'room', page: 0, kind: 'shape', shape: 'poly', stroke: '#1a6e47', width: 1.2, size: 10, measure: { what: 'area', by: 100, unit: 'm' }, x, y, w, h, points: pts.map(([a, b]) => [(a - x) / w, (b - y) / h]) }]);
  }, [e.ids[0], [spot(0, 0), spot(5, 0), spot(5, 5.6), spot(0, 5.6)]] as const);
  const panel = page.locator('.insp');
  await expect(panel.locator('h2')).toHaveText('Площадь');
  await expect(panel.locator('output')).toHaveText('28,00 м²');
  await expect(panel.getByText('Прозрачность')).toHaveCount(0);
  await panel.getByText('Место и размер').click();
  await expect(panel.getByText('Наклон')).toHaveCount(0);
  await expect(page.locator('.grip.free')).toHaveCount(4);
  const grip = (await page.locator('.grip.free').nth(1).boundingBox())!;
  const other = (await page.locator('.grip.free').nth(2).boundingBox())!;
  const mid = (b: { x: number; y: number; width: number; height: number }): [number, number] => [b.x + b.width / 2, b.y + b.height / 2];
  // Правый верхний угол уводим в середину правой стены: остаётся трапеция в три четверти комнаты
  await e.drag(mid(grip), [mid(grip)[0], (mid(grip)[1] + mid(other)[1]) / 2]);
  await expect(panel.locator('output')).toHaveText(/^2[01],\d\d м²$/);
  // Лист повернули: подпись по-прежнему стоит прямо, а площадь та же
  const said = await panel.locator('output').textContent();
  await page.evaluate(async (id) => (await import('/src/editor/actions.ts' as string)).pageOp(id, 'right', 0), e.ids[0]);
  await expect(page.locator('.canvas .o-shape .measure text')).toHaveText(said!);
  expect(await page.locator('.canvas .o-shape .measure g').getAttribute('transform')).toMatch(/rotate\(0\)$/);
  expect(e.errors).toEqual([]);
});

test('на телефоне точку ставят под лупой, а все инструменты на виду', { tag: '@chrome' }, async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 720 }, locale: 'ru-RU' });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/app.html');
  await page.evaluate(async () => {
    window.H = (await import('/tests/e2e/harness.ts' as string)) as typeof window.H;
    window.E = await window.H.editor();
    return window.H.openViewer('plan');
  });
  await page.waitForSelector('.page canvas[data-ready]');
  // Ни один инструмент не спрятан за краем полосы
  const kit = (await page.locator('.rd-kit').boundingBox())!;
  const tools = await page.locator('.rd-kit button:visible').evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return [r.left, r.right, r.width]; }));
  expect(tools).toHaveLength(10);
  for (const [left, right, width] of tools) {
    expect(left).toBeGreaterThanOrEqual(kit.x);
    expect(right).toBeLessThanOrEqual(kit.x + kit.width);
    expect(width).toBeGreaterThanOrEqual(30);
  }
  await page.locator('.rd-kit').getByRole('button', { name: 'Измерить' }).tap();
  await expect(palette(page).getByText('Проведите линию от точки к точке')).toBeVisible();
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', [x, y]: number[] = []) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  const on = async (x: number, y: number) => {
    const box = (await page.locator('.page-slot[data-page="0"]').boundingBox())!;
    const z = Number(await page.locator('.canvas').getAttribute('data-z'));
    return [box.x + spot(x, y)[0] * z, box.y + spot(x, y)[1] * z];
  };
  const [a, b] = [await on(0.15, 0.2), await on(4.8, 0.2)];
  await touch('touchStart', a);
  for (const k of [0.3, 0.7, 1]) await touch('touchMove', [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
  const loupe = page.locator('.loupe.caught');
  await expect(loupe).toBeVisible();
  // Лупа не под пальцем
  expect((await loupe.boundingBox())!.y + 100).toBeLessThan(b[1] - 20);
  await touch('touchEnd');
  await expect(loupe).toHaveCount(0);
  await expect(labels(page)).toHaveText('5,00 м');
  expect(errors).toEqual([]);
  await context.close();
});
