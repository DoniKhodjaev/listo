import { expect, test, type Page } from '@playwright/test';
import { allow, copied, start, within } from './bench';

test('печать ложится на текст с наложением, и это попадает в файл', async ({ page }) => {
  const e = await start(page, 'pdf');
  await page.evaluate(() => window.H.stampAsset());
  const at = { x: 300, y: 560, w: 113, h: 113 };
  const clean = await page.evaluate(([id, r]) => window.H.tone(id as string, 0, r as never), [e.ids[0], at]);
  await e.tool('Печать');
  await page.locator('.insp .asset').click();
  await e.click(0, 356.5, 616.5);
  const [o] = await e.objects();
  expect(o).toMatchObject({ kind: 'pdf', blend: 'multiply', page: 0 });
  expect(o.x).toBeCloseTo(300, 0);
  // Все виды наложения видны сразу, выбираем другой
  await expect(page.locator('.blends button')).toHaveCount(16);
  await page.getByRole('radio', { name: 'Затемнение', exact: true }).click();
  expect((await e.objects())[0].blend).toBe('darken');
  const file = await e.saved();
  expect(file.ok, file.log).toBe(true);
  const inked = await page.evaluate(([id, r]) => window.H.tone(id as string, 0, r as never), [e.ids[0], at]);
  // Синие чернила: красного и зелёного стало меньше, чем синего
  expect(inked[0]).toBeLessThan(clean[0] - 15);
  expect(inked[2] - inked[0]).toBeGreaterThan(15);
  // Текст под печатью на месте
  expect(file.text).toContain('Стороны освобождаются');
  expect(e.errors).toEqual([]);
});

test('фон у образцов наложения меняется без пустых мест, пока растёт надпись', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Текст');
  await e.click(0, 90, 700);
  await page.waitForSelector('.txt textarea');
  await page.keyboard.insertText('Согласовано');
  const back = () => page.locator('.blends span').first().evaluate((x) => (x as HTMLElement).style.backgroundImage);
  await expect.poll(back).toContain('blob:');
  // Адрес картинки отзывают, только когда на экране уже другая
  await page.evaluate(() => {
    const drop = URL.revokeObjectURL;
    Object.assign(window, { bare: 0 });
    URL.revokeObjectURL = (u) => { if (document.querySelector(`.blends [style*="${u}"]`)) (window as unknown as { bare: number }).bare++; drop(u); };
  });
  const first = await back();
  await page.keyboard.insertText(' с отделом снабжения');
  await expect.poll(back).not.toBe(first);
  expect(await page.evaluate(() => (window as unknown as { bare: number }).bare)).toBe(0);
  expect(e.errors).toEqual([]);
});

test('надпись на странице переписывается, отмена возвращает как было', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Править');
  await page.waitForSelector('[data-page="0"] .item');
  await e.click(0, 300, 71); // заголовок договора
  await page.waitForSelector('.txt textarea');
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('Договор аренды № 25');
  await page.keyboard.press('Escape');
  const [t] = await e.objects();
  expect(t).toMatchObject({ kind: 'text', text: 'Договор аренды № 25', bold: true, font: 'times' });
  let file = await e.saved();
  expect(file.text).toContain('Договор аренды № 25');
  expect(file.text).not.toContain('Договор поставки № 18');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect(await e.objects()).toEqual([]);
  file = await e.saved();
  expect(file.text).toContain('Договор поставки № 18');
  expect(e.errors).toEqual([]);
});

test('слово длиннее прежнего остаётся в своей строке', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Править');
  await page.getByRole('radio', { name: 'Слово', exact: true }).click();
  const [word, next] = await page.evaluate(() => window.H.words(window.ids[0], 0, ['Поставщик', 'обязуется']));
  await e.click(0, word.x + word.w / 2, word.by - 4);
  await page.waitForSelector('.txt textarea');
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('Поставщик-производитель');
  await page.keyboard.press('Escape');
  const [o] = await e.objects();
  expect(o).toMatchObject({ kind: 'text', text: 'Поставщик-производитель' });
  expect((o as { lines?: string[] }).lines).toHaveLength(1);
  expect(o.x + o.w).toBeGreaterThan(next.x);
  expect((await e.saved()).text).toContain('Поставщик-производитель');
  expect(e.errors).toEqual([]);
});

/** Взять слово распознанного скана и набрать вместо него другое. Без нового текста слово остаётся как было. */
async function retype(page: Page, e: Awaited<ReturnType<typeof start>>, was: { x: number; w: number; by: number }, now?: string) {
  await e.tool('Править');
  await page.getByRole('radio', { name: 'Слово', exact: true }).click();
  await e.click(0, was.x + was.w / 2, was.by - 4);
  await page.waitForSelector('.txt textarea');
  if (now) {
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText(now);
  }
  await page.keyboard.press('Escape');
}

test('слово на скане переписывается на самом снимке, шрифтом скана, и соседи встают к нему', async ({ page }) => {
  const e = await start(page, 'read-scan');
  const [was, near] = await page.evaluate(() => window.H.words(window.ids[0], 0, ['Поставщик', 'обязуется']));
  await retype(page, e, was, 'Он');
  const [o] = (await e.objects()) as { font: string; size: number; color: string; lines: string[] }[];
  expect(o).toMatchObject({ kind: 'text', text: 'Он', font: 'times' });
  expect(o.lines).toHaveLength(1);
  // У слоя распознавания размер на восьмую часть больше настоящего
  expect(Math.abs(o.size - was.size / 1.12)).toBeLessThan(0.3);
  // Новое слово теперь на снимке, и поверх него буквы не рисуются второй раз
  await expect(page.locator('.o-text.drawn')).toHaveCount(1, within(20));
  const file = await e.saved();
  expect(file.ok, file.log).toBe(true);
  expect(file.text).toMatch(/Он\s+обязуется/);
  const [now, next] = await page.evaluate(() => window.H.words(window.ids[0], 0, ['Он', 'обязуется']));
  // Строка выровнена по ширине, поэтому вместе со словом чуть меняются просветы
  expect(Math.abs(now.x - was.x)).toBeLessThan(5);
  expect(Math.abs(next.x - now.x - now.w - (near.x - was.x - was.w))).toBeLessThan(4);
  const tone = (x: number, w: number) => page.evaluate(([id, r]) => window.H.tone(id as string, 0, r as never), [e.ids[0], { x, y: was.by - 8, w, h: 10 }] as const);
  const [margin, one, other] = [await tone(was.x - 20, 16), await tone(now.x, now.w), await tone(next.x, next.w)];
  expect(margin[0]).toBeGreaterThan(225);
  expect(one[0]).toBeLessThan(margin[0] - 25);
  expect(other[0]).toBeLessThan(margin[0] - 25);
  // Отмена возвращает и вид страницы, и невидимое слово
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect(await e.objects()).toEqual([]);
  expect((await e.saved()).text).toMatch(/Поставщик\s+обязуется/);
  expect(e.errors).toEqual([]);
});

test('подчёркнутая надпись скана берётся вместе с чертой, а под новыми словами черта их длины', async ({ page }) => {
  const e = await start(page, 'lined-scan');
  const was = await page.evaluate(() => window.H.words(window.ids[0], 0, ['Договор', 'поставки', '№', '18']));
  const [first, last] = [was[0], was[3]];
  /** Насколько темно там, где идёт черта: от одного слова до другого и правее */
  const line = (x: number, w: number) => page.evaluate(([id, r]) => window.H.tone(id as string, 0, r as never), [e.ids[0], { x, y: last.by + 2.1, w, h: 1 }] as const).then(([v]) => v);
  expect(await line(first.x + 2, last.x + last.w - first.x - 4)).toBeLessThan(140);
  await e.tool('Править');
  await page.getByRole('radio', { name: 'Строку', exact: true }).click();
  await e.click(0, was[1].x + was[1].w / 2, was[1].by - 4);
  await page.waitForSelector('.txt textarea');
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('Договор аренды');
  await page.keyboard.press('Escape');
  expect(await e.objects()).toMatchObject([{ kind: 'text', text: 'Договор аренды', bold: true, underline: true }]);
  await expect(page.locator('.o-text.drawn')).toHaveCount(1, within(20));
  let file = await e.saved();
  expect(file.ok, file.log).toBe(true);
  const [one, two] = await page.evaluate(() => window.H.words(window.ids[0], 0, ['Договор', 'аренды']));
  expect(await line(one.x + 2, two.x + two.w - one.x - 4)).toBeLessThan(140);
  // Заголовок стоит посередине, поэтому с обеих сторон черта стала короче
  expect(one.x - first.x).toBeGreaterThan(8);
  expect(await line(first.x, one.x - first.x - 2)).toBeGreaterThan(215);
  expect(await line(two.x + two.w + 2, last.x + last.w - two.x - two.w - 2)).toBeGreaterThan(215);
  // Надпись сдвинули: теперь это обычный подчёркнутый текст поверх листа, а на прежнем месте нет ни букв, ни черты
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowUp');
  await expect(page.locator('.o-text.drawn')).toHaveCount(0);
  file = await e.saved();
  expect(file.ok, file.log).toBe(true);
  expect(await line(first.x, last.x + last.w - first.x)).toBeGreaterThan(215);
  const [up] = await page.evaluate(() => window.H.words(window.ids[0], 0, ['Договор', 'аренды']));
  expect(up.by).toBeLessThan(one.by - 25);
  expect(e.errors).toEqual([]);
});

test('слово скана взяли и ничего не поменяли: файл остаётся прежним до последнего байта', async ({ page }) => {
  const e = await start(page, 'read-scan');
  const [was] = await page.evaluate(() => window.H.words(window.ids[0], 0, ['Поставщик']));
  const file = () => page.evaluate(async (id) => {
    const { fileById } = await window.H.desk();
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', fileById(id)!.bytes as BufferSource))].join(' ');
  }, e.ids[0]);
  const before = await file();
  await retype(page, e, was);
  expect(await e.objects()).toHaveLength(1);
  expect((await e.saved()).text).toMatch(/Поставщик\s+обязуется/);
  expect(await file()).toBe(before);
  expect(e.errors).toEqual([]);
});

test('правка на скане поворачивается вместе с листом', async ({ page }) => {
  const e = await start(page, 'read-scan');
  const [was] = await page.evaluate(() => window.H.words(window.ids[0], 0, ['Поставщик']));
  await retype(page, e, was, 'Он');
  await page.locator('.th').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Повернуть вправо' }).click();
  // Правка теперь часть снимка и лежит на боку вместе с ним
  await expect.poll(async () => (await e.objects()).length, within(20)).toBe(0);
  const file = await e.saved();
  expect(file.ok, file.log).toBe(true);
  expect(file.pages[0]).toEqual({ width: 842, height: 595 });
  const [word] = await page.evaluate(() => window.H.words(window.ids[0], 0, ['Он']));
  expect(Math.abs(word.y - was.x)).toBeLessThan(5);
  // Лист A4 лёг на бок: то, что стояло на высоте y, теперь на таком же расстоянии от правого края
  expect(Math.abs(word.x + word.w / 2 - (841.9 - was.by + word.w / 3))).toBeLessThan(3);
  const tone = (x: number) => page.evaluate(([id, r]) => window.H.tone(id as string, 0, r as never), [e.ids[0], { x, y: word.y, w: word.w * 0.6, h: word.h }] as const);
  expect((await tone(word.x + word.w * 0.2))[0], 'буквы нового слова').toBeLessThan(215);
  expect(e.errors).toEqual([]);
});

test('второе нажатие подряд открывает надпись, выделяет слово и строку, заканчивает ломаную', async ({ page }) => {
  const e = await start(page, 'pdf');
  const press = async (x: number, y: number, clickCount: number) => page.mouse.click(...(await e.spot(0, x, y)), { clickCount });
  const picked = () => page.evaluate(() => window.E.useEditor.getState().picked?.text.trim());
  await press(300, 71, 2);
  expect(await picked()).toMatch(/^(Договор|поставки|№|18)$/);
  await press(300, 71, 3);
  expect(await picked()).toBe('Договор поставки № 18');

  await e.tool('Текст');
  await e.click(0, 330, 780);
  const field = page.locator('.txt textarea');
  await expect(field).toBeFocused();
  await page.keyboard.type('Раз');
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await e.tool('Выбрать');
  const [o] = await e.objects();
  await press(o.x + o.w / 2, o.y + o.h / 2, 1);
  await expect(field).toHaveCount(0);
  await page.waitForTimeout(500);
  await press(o.x + o.w / 2, o.y + o.h / 2, 2);
  await expect(field).toBeFocused();
  await page.keyboard.type(' два');
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  // То же самое с панели: на маленькую надпись дважды не попасть
  await page.locator('.insp').getByRole('button', { name: 'Изменить текст' }).click();
  await expect(field).toBeFocused();
  await expect(page.locator('.insp').getByRole('button', { name: 'Изменить текст' })).toHaveCount(0);
  await page.keyboard.type(' три');
  await page.keyboard.press('Escape');
  expect((await e.objects()).map((x) => (x as { text?: string }).text)).toEqual(['Раз два три']);
  // «Править» открывает и свою надпись с одного нажатия
  await e.tool('Править');
  await e.click(0, o.x + o.w / 2, o.y + o.h / 2);
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');

  await e.tool('Фигуры');
  await page.locator('.insp').getByRole('radio', { name: 'Ломаная по точкам' }).click();
  await e.click(0, 100, 640);
  await e.click(0, 200, 600);
  await press(300, 660, 2);
  await expect.poll(async () => (await e.objects()).length).toBe(2);
  const line = (await e.objects())[1];
  expect(line).toMatchObject({ kind: 'shape', shape: 'poly' });
  // Safari округляет место нажатия до целой точки экрана
  for (const [is, must] of [[line.x, 100], [line.y, 600], [line.w, 200], [line.h, 60]]) expect(Math.abs(is - must)).toBeLessThan(2);
  expect(e.errors).toEqual([]);
});

test('под мышью кнопка подсвечивается и называет себя и свою клавишу', async ({ page }) => {
  await start(page, 'pdf');
  const button = page.locator('.ed-tools').getByRole('button', { name: 'Текст', exact: true });
  const back = () => button.evaluate((x) => getComputedStyle(x).backgroundColor);
  const was = await back();
  await button.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Текст (T)');
  expect(await back()).not.toBe(was);
  await button.click();
  await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('второе нажатие на картинку открывает обрезку', async ({ page }) => {
  const e = await start(page, 'scan');
  await e.tool('Править');
  await page.waitForSelector('[data-page="0"] .item.img');
  await e.click(0, 300, 400);
  await expect.poll(async () => (await e.objects()).length).toBe(1);
  await page.waitForTimeout(500);
  await expect(page.getByRole('heading', { name: 'Обрезать картинку' })).toHaveCount(0);
  await page.mouse.click(...(await e.spot(0, 300, 400)), { clickCount: 2 });
  await expect(page.getByRole('heading', { name: 'Обрезать картинку' })).toBeVisible();
  expect(e.errors).toEqual([]);
});

test('на нераспознанном скане «Править» сразу говорит, что его надо распознать', async ({ page }) => {
  const e = await start(page, 'scan');
  await e.tool('Править');
  await expect(page.locator('.toasts')).toContainText('похоже, это скан');
  await page.locator('.toasts').getByRole('button', { name: 'Распознать' }).click();
  await expect(page).toHaveURL(/#\/t\/ocr$/);
  await expect(page.getByRole('main')).toContainText(await page.evaluate(async (id) => (await window.H.desk()).fileById(id)!.name, e.ids[0]));
  expect(e.errors).toEqual([]);
});

test('на листе с текстом «Править» о сканах молчит', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Править');
  await page.waitForSelector('[data-page="0"] .item');
  await page.waitForTimeout(400);
  await expect(page.locator('.toasts')).not.toContainText('скан');
  expect(e.errors).toEqual([]);
});

test('если букв нет в шрифте, редактор говорит об этом сразу, как закончили набирать', async ({ page }) => {
  const e = await start(page, 'pdf');
  const toasts = page.locator('.toasts');
  for (const [y, text] of [[700, 'Согласовано'], [740, 'Год 二〇五']] as const) {
    await e.tool('Текст');
    await e.click(0, 90, y);
    await page.waitForSelector('.txt textarea');
    await page.keyboard.insertText(text);
    await expect(toasts).not.toContainText('букв');
    await page.keyboard.press('Escape');
    if (text === 'Согласовано') await page.waitForTimeout(400);
  }
  await expect(toasts).toContainText('в шрифте их нет: 二〇五');
  await toasts.getByRole('button', { name: 'Добавить шрифт' }).click();
  await expect(page).toHaveURL(/#\/library$/);
  expect(e.errors).toEqual([]);
});

test('Ctrl+S посреди набора сохраняет файл вместе с набранным', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Текст');
  await e.click(0, 90, 700);
  await page.waitForSelector('.txt textarea');
  await page.keyboard.insertText('Согласовано');
  const file = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  expect((await file).suggestedFilename()).toBe('Договор.pdf');
  expect((await e.saved()).text).toContain('Согласовано');
  expect(e.errors).toEqual([]);
});

test('вырезка из одного документа ставится в другой и остаётся текстом', async ({ page }) => {
  const e = await start(page, 'pdf', 'form');
  await page.getByRole('button', { name: 'Два документа рядом' }).click();
  await page.locator('.pane-pick .fsheet-hit').click();
  await expect(page.locator('.canvas')).toHaveCount(2);
  await page.waitForSelector('.pane:nth-child(3) .page canvas[data-ready]');
  await e.tool('Вырезать');
  await e.pull(0, [50, 325], [545, 470]); // таблица из первого документа
  await page.waitForSelector('.ed-tool[aria-label="Вырезать"][aria-pressed="true"]');
  await expect.poll(() => page.evaluate(() => !!window.E.useEditor.getState().placing)).toBe(true);
  await e.click(1, 300, 600, 1);
  await expect.poll(async () => (await e.objects(e.ids[1])).length).toBe(1);
  expect(await e.objects(e.ids[0])).toEqual([]);
  expect((await e.objects(e.ids[1]))[0]).toMatchObject({ kind: 'pdf', page: 1 });
  const file = await e.saved(e.ids[1]);
  expect(file.ok, file.log).toBe(true);
  expect(file.text.match(/Краска штемпельная синяя/g)).toHaveLength(2);
  expect(e.errors).toEqual([]);
});

test('ножницы читают текст со снимка, даже одно слово', async ({ page }) => {
  allow(60);
  const e = await start(page, 'scan');
  await e.tool('Вырезать');
  await page.getByRole('radio', { name: 'Текст' }).check({ force: true });
  const text = page.getByRole('dialog', { name: 'Текст из выделенного' });
  await e.pull(0, [50, 325], [545, 470]);
  await expect(text).toContainText('Краска штемпельная синяя', within(30));
  await page.keyboard.press('Escape');
  await expect(text).toBeHidden();
  await e.pull(0, [64, 438], [130, 464]);
  await expect(text).toContainText('Итого', within(30));
  expect(e.errors).toEqual([]);
});

test('кнопку отпустили за окном: фигура остаётся там, где её вели, и больше за мышью не тянется', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Фигуры');
  const [x, y] = await e.spot(0, 100, 600);
  await page.mouse.move(x, y);
  // У мыши в каждом браузере свой номер. Слушать начинаем заранее: нажатие может обогнать просьбу его подождать
  await page.evaluate(() => document.addEventListener('pointerdown', (d) => { (window as { mouse?: number }).mouse = d.pointerId; }, { once: true, capture: true }));
  await page.mouse.down();
  await page.mouse.move(x + 120, y + 60, { steps: 4 });
  // Мышь вернулась в окно уже без нажатой кнопки, а об отпускании браузер промолчал
  await page.evaluate(([clientX, clientY]) => { document.body.dispatchEvent(new PointerEvent('pointermove', { pointerId: (window as { mouse?: number }).mouse, buttons: 0, clientX, clientY, bubbles: true })); }, [x + 300, y + 90]);
  const drawn = await e.objects(e.ids[0]);
  expect(drawn).toHaveLength(1);
  await page.mouse.move(x + 320, y + 30, { steps: 3 });
  await page.mouse.up();
  expect(await e.objects(e.ids[0])).toEqual(drawn);
  const z = Number(await page.locator('.canvas').getAttribute('data-z'));
  expect(drawn[0].w).toBeCloseTo(120 / z, 0);
  expect(e.errors).toEqual([]);
});

test('объект перетаскивается мышью в соседний документ', async ({ page }) => {
  const e = await start(page, 'pdf', 'form');
  await page.getByRole('button', { name: 'Два документа рядом' }).click();
  await page.locator('.pane-pick .fsheet-hit').click();
  await page.waitForSelector('.pane:nth-child(3) .page canvas[data-ready]');
  await e.tool('Фигуры');
  await e.pull(0, [100, 600], [220, 660]);
  const from = await e.spot(0, 130, 600); // верхняя сторона, между ручками
  const to = await e.spot(0, 300, 640, 1);
  await e.drag(from, to);
  expect(await e.objects(e.ids[0])).toHaveLength(1);
  expect(await e.objects(e.ids[1])).toHaveLength(1);
  expect(e.errors).toEqual([]);
});

test('закрашенное удаляется из файла', async ({ page }) => {
  const e = await start(page, 'pdf');
  expect((await e.saved()).text).toContain('sklad@example.com');
  await e.tool('Закрасить');
  const box = await page.evaluate(async (id) => {
    const v = window.E.viewNow(window.E.docOf(id)!.source)!;
    return (await v.find('sklad@example.com'))[0];
  }, e.ids[0]);
  const b = box.boxes[0];
  await e.pull(box.page, [b.x - 4, b.y - 3], [b.x + b.w + 4, b.y + b.h + 3]);
  const file = await e.saved();
  expect(file.text).not.toContain('sklad@example.com');
  expect(file.text).toContain('Контактный телефон');
  expect(e.errors).toEqual([]);
});

test('ссылка встаёт на строку одним нажатием на любом листе, даже если он ещё читается', async ({ page }) => {
  const e = await start(page, 'long');
  const links = async () => (await e.objects()).map((o) => o.kind === 'link' && { page: o.page, wide: o.w > 300, low: o.h < 25 });
  // Пятый лист был далеко, когда взяли инструмент
  await e.tool('Ссылка');
  await e.click(4, 300, 150);
  await expect(page.getByLabel('Адрес ссылки')).toBeFocused();
  expect(await links()).toEqual([{ page: 4, wide: true, low: true }]);
  // Медленный телефон отдаёт текст листа не сразу, а нажали уже сейчас
  await page.evaluate(async () => {
    const { View } = (await import('/src/worker/views.ts' as string)) as typeof import('../../src/worker/views');
    const real = View.prototype.lines;
    View.prototype.lines = async function (n) { await new Promise((ok) => setTimeout(ok, 700)); return real.call(this, n); };
  });
  await page.keyboard.press('Escape');
  await e.tool('Ссылка');
  await e.click(0, 300, 150);
  await expect(page.getByLabel('Адрес ссылки')).toBeFocused();
  expect(await links()).toEqual([{ page: 4, wide: true, low: true }, { page: 0, wide: true, low: true }]);
  // Мимо строк нажатие ничего не ставит
  await page.keyboard.press('Escape');
  await e.tool('Ссылка');
  await e.click(0, 300, 800);
  await page.waitForTimeout(1000);
  expect(await links()).toHaveLength(2);
  expect(e.errors).toEqual([]);
});

test('поля формы заполняются на странице и создаются новые', async ({ page }) => {
  const e = await start(page, 'form');
  await page.waitForSelector('.ff');
  await page.getByLabel('Фамилия').fill('Соколова');
  await page.getByLabel('Согласен').click();
  await page.getByLabel('Город').selectOption('Казань');
  await e.tool('Поле');
  await e.click(1, 100, 600);
  await page.locator('.insp').getByLabel('Имя поля').fill('Телефон');
  const file = await e.saved();
  expect(file.ok, file.log).toBe(true);
  const value = (n: string) => file.fields.find((f) => f.name === n)?.value;
  expect(value('Фамилия')).toBe('Соколова');
  expect(value('Согласен')).toBeTruthy();
  expect(String(value('Город'))).toContain('Казань');
  expect(file.fields.map((f) => f.name)).toContain('Телефон');
  expect(e.errors).toEqual([]);
});

test('правки переживают перезагрузку страницы', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Текст');
  await e.click(0, 100, 40);
  await page.waitForSelector('.txt textarea');
  await page.keyboard.insertText('Черновик');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1300);
  await page.reload();
  await page.waitForSelector('.page canvas[data-ready]');
  await expect(page.locator('.page .o-text')).toHaveText('Черновик');
  await page.locator('.page .o-text').click();
  await expect(page.locator('.insp h2')).toHaveText('Текст');
  expect(e.errors).toEqual([]);
});

test('листы поворачиваются и переставляются вместе с тем, что на них лежит', async ({ page }) => {
  const e = await start(page, 'pdf');
  await e.tool('Фигуры');
  await e.pull(0, [100, 100], [200, 150]);
  await page.locator('.th').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Повернуть вправо' }).click();
  await expect.poll(async () => (await e.objects())[0]?.angle).toBe(90);
  const [o] = await e.objects();
  // Прямоугольник лёг на бок: середина была в точке 150 × 125 листа высотой 842
  for (const [is, must] of [[o.x + o.w / 2, 717], [o.y + o.h / 2, 150]]) expect(Math.abs(is - must)).toBeLessThan(2);
  let file = await e.saved();
  expect(file.pages[0]).toEqual({ width: 842, height: 595 });
  await page.locator('.th').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Опустить' }).click();
  await expect.poll(async () => (await e.objects())[0]?.page).toBe(1);
  file = await e.saved();
  expect(file.pages.map((p) => p.width)).toEqual([595, 842]);
  await page.keyboard.press('Control+z');
  expect((await e.objects())[0].page).toBe(0);
  expect(e.errors).toEqual([]);
});

test('поиск, выделение и копирование текста страницы', async ({ page }) => {
  const e = await start(page, 'pdf');
  const words = await copied(page);
  await page.keyboard.press('Control+f');
  await page.getByLabel('Найти в документе').last().fill('Поставщик');
  await expect(page.locator('.findbar .num')).toContainText('1 из');
  await page.keyboard.press('Enter');
  await expect(page.locator('.findbar .num')).toContainText('2 из');
  await page.keyboard.press('Escape');
  await expect(page.locator('.findbar')).toHaveCount(0);
  await page.locator('.canvas').click({ position: { x: 8, y: 300 } });
  await page.keyboard.press('Control+a');
  await expect(page.locator('.page i.picked').first()).toBeVisible();
  await page.keyboard.press('Control+c');
  expect(await words()).toContain('Договор поставки № 18');
  expect(e.errors).toEqual([]);
});
