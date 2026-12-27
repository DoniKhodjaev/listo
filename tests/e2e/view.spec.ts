import { expect, test, type Page } from '@playwright/test';
import { allow, copied, read, within } from './bench';

const at = (page: Page, id: string) => page.evaluate((id) => window.E.useEditor.getState().at[id] ?? 0, id);
/** Строка листа: рамка и слова */
const line = (page: Page, id: string, n: number, i: number) => page.evaluate(async ([id, n, i]) => {
  const l = (await window.E.viewNow(window.E.docOf(id)!.source)!.lines(n)).at(i)!;
  return { x: l.x, y: l.y, w: l.w, h: l.h, mid: l.y + l.h / 2, text: l.words.map((w) => w.text).join(' '), words: l.words.map((w) => ({ text: w.text, x: w.x, w: w.w })) };
}, [id, n, i] as const);
const notes = (page: Page, id: string) => page.evaluate((id) => window.H.savedNotes(id), id);
const dirty = (page: Page, id: string) => page.evaluate((id) => window.E.isEdited(window.E.docOf(id)!), id);

test('текст выделяется с листа на лист, копируется и остаётся выделенным маркером', async ({ page }) => {
  const e = await read(page, 'book');
  const words = await copied(page);
  const [a, b] = [await line(page, e.ids[0], 0, -2), await line(page, e.ids[0], 1, 1)];
  const from = await e.spot(0, a.x + 1, a.mid);
  // Второй лист может стоять ниже края окна: выделение само прокручивает документ
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(from[0] + 60, from[1] + 30, { steps: 3 });
  const to = await e.spot(1, b.words[1].x + b.words[1].w - 0.5, b.mid);
  await page.mouse.move(...to, { steps: 3 });
  await page.mouse.up();
  await expect(page.locator('.pick-bar')).toBeVisible();
  await page.keyboard.press('Control+c');
  const text = await words();
  expect(text.startsWith(a.text)).toBe(true);
  expect(text.trimEnd().endsWith(b.words.slice(0, 2).map((w) => w.text).join(' '))).toBe(true);
  await page.locator('.pick-bar .swatch').nth(1).click();
  await expect(page.locator('.pick-bar')).toHaveCount(0);
  expect((await e.objects()).map((o) => [o.kind, o.page])).toEqual([['mark', 0], ['mark', 1]]);
  const list = await notes(page, e.ids[0]);
  expect(list.filter((n) => n.kind === 'highlight').map((n) => n.page)).toEqual([0, 1, 1]);
  expect(e.errors).toEqual([]);
});

test('маркером ведут по строке, двойной щелчок выделяет слово, пометку красят и убирают', async ({ page }) => {
  const e = await read(page, 'book');
  const [id] = e.ids;
  const l = await line(page, id, 0, 3);
  await page.keyboard.press('h');
  await page.locator('.palette').getByRole('radio').nth(2).click();
  await e.pull(0, [l.x + 1, l.mid], [l.x + l.w - 1, l.mid + 1]);
  let [m] = await e.objects();
  expect(m).toMatchObject({ kind: 'mark', style: 'highlight', page: 0 });
  expect(m.w).toBeCloseTo(l.w, 0);
  const other = await line(page, id, 0, 6);
  const word = other.words[2];
  await page.mouse.dblclick(...(await e.spot(0, word.x + word.w / 2, other.mid)));
  await expect.poll(async () => (await e.objects()).length).toBe(2);
  expect((await e.objects())[1].w).toBeCloseTo(word.w, 0);
  // Щелчок по готовой пометке открывает карточку
  await page.keyboard.press('Escape');
  await e.click(0, l.x + 30, l.mid);
  await expect(page.locator('.nc b')).toHaveText('Маркер');
  await page.locator('.nc').getByRole('radio').first().click();
  [m] = await e.objects();
  expect(m).toMatchObject({ color: '#ffe066' });
  await page.locator('.nc textarea').fill('Важно');
  expect((await notes(page, id)).find((n) => n.page === 0 && n.text === 'Важно')).toMatchObject({ kind: 'highlight', color: '#ffe066' });
  await page.locator('.nc').getByRole('button', { name: 'Удалить пометку' }).click();
  expect(await e.objects()).toHaveLength(1);
  await page.keyboard.press('Control+z');
  expect(await e.objects()).toHaveLength(2);
  expect(e.errors).toEqual([]);
});

/** Лист уже на экране, а до его текста очередь ещё не дошла: так бывает на слабом компьютере и с плотным чертежом. Текст придёт после arrive */
const unread = (page: Page, id: string, n: number, i: number) => page.evaluate(async ([id, n, i]) => {
  type Asking = { key: string; ask(fn: string, ...rest: unknown[]): Promise<unknown> };
  const view = window.E.viewNow(window.E.docOf(id)!.source)! as unknown as Asking;
  const ask = view.ask.bind(view);
  const l = ((await ask('viewText', [view.key, n], 2)) as { x: number; y: number; w: number; h: number; words: { text: string; x: number; w: number }[] }[])[i];
  const gate = new Promise<void>((ok) => { (window as unknown as { arrive(): void }).arrive = ok; });
  view.ask = async (fn, ...rest) => { if (fn === 'viewText') await gate; return ask(fn, ...rest); };
  return { ...l, mid: l.y + l.h / 2 };
}, [id, n, i] as const);
const arrive = (page: Page) => page.evaluate(() => (window as unknown as { arrive(): void }).arrive());

test('текст листа ещё читается, а маркером уже провели: пометка ляжет по строке', async ({ page }) => {
  const e = await read(page, 'book');
  const l = await unread(page, e.ids[0], 3, 3);
  await page.keyboard.press('h');
  await e.pull(3, [l.x + 1, l.mid], [l.x + l.w - 1, l.mid + 1]);
  const word = l.words[2];
  await page.mouse.dblclick(...(await e.spot(3, word.x + word.w / 2, l.mid)));
  expect(await e.objects()).toEqual([]);
  await arrive(page);
  await expect.poll(async () => (await e.objects()).map((o) => [o.kind, Math.round(o.w)])).toEqual([['mark', Math.round(l.w)], ['mark', Math.round(word.w)]]);
  expect(e.errors).toEqual([]);
});

test('двойной щелчок выделит слово, даже если текст листа ещё читается', async ({ page }) => {
  const e = await read(page, 'book');
  const l = await unread(page, e.ids[0], 3, 3);
  const word = l.words[2];
  await page.mouse.dblclick(...(await e.spot(3, word.x + word.w / 2, l.mid)));
  await arrive(page);
  await expect(page.locator('.pick-bar')).toBeVisible();
  const words = await copied(page);
  await page.keyboard.press('Control+c');
  expect(await words()).toBe(word.text);
  expect(e.errors).toEqual([]);
});

test('чужую пометку видно с перепиской, на неё отвечают, и в файле она остаётся одна', async ({ page }) => {
  const e = await read(page, 'book');
  const [id] = e.ids;
  await page.evaluate(async () => (await import('/src/app/settings.ts' as string)).setSettings({ author: 'Дониёр' }));
  const l = await line(page, id, 1, 3);
  await e.click(1, l.x + 40, l.mid);
  const card = page.locator('.nc');
  await expect(card).toContainText('Анна Петрова');
  await expect(card.locator('textarea')).toHaveValue('Это стоит вынести в начало');
  await expect(card).toContainText('Согласен');
  expect(await dirty(page, id)).toBe(false);
  await card.getByLabel('Ответить', { exact: true }).fill('Уже вынес');
  await page.keyboard.press('Enter');
  await expect(card).toContainText('Уже вынес');
  const list = await notes(page, id);
  expect(list.filter((n) => n.page === 1)).toMatchObject([{ kind: 'highlight', author: 'Анна Петрова', text: 'Это стоит вынести в начало', replies: ['Согласен', 'Уже вынес'] }]);
  expect(list).toHaveLength(2);
  // Вся правка — один шаг отмены
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  expect(await dirty(page, id)).toBe(false);
  expect(e.errors).toEqual([]);
});

test('заметка ставится щелчком, пустая исчезает без следа', async ({ page }) => {
  const e = await read(page, 'book');
  const [id] = e.ids;
  await e.tool('Заметка');
  await e.click(0, 520, 300);
  await expect(page.locator('.nc textarea')).toBeFocused();
  await page.keyboard.press('Escape');
  expect(await e.objects()).toEqual([]);
  expect(await page.evaluate((id) => window.E.docOf(id)!.past.length, id)).toBe(0);
  await page.keyboard.press('n');
  await e.click(0, 520, 300);
  await page.keyboard.insertText('Проверить дату');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.nc')).toHaveCount(0);
  expect((await notes(page, id)).find((n) => n.page === 0)).toMatchObject({ kind: 'note', text: 'Проверить дату' });
  expect(e.errors).toEqual([]);
});

test('пером рисуют, ластик стирает и своё, и чужое, отмена возвращает всё сразу', async ({ page }) => {
  const e = await read(page, 'book');
  const [id] = e.ids;
  await e.tool('Перо');
  await e.pull(1, [60, 60], [300, 60]);
  const [ink] = await e.objects();
  expect(ink).toMatchObject({ kind: 'ink', note: true, page: 1 });
  const l = await line(page, id, 1, 3);
  await e.tool('Ластик');
  await e.pull(1, [200, 50], [200, l.mid + 2]);
  expect(await e.objects()).toEqual([]);
  expect((await notes(page, id)).map((n) => n.page)).toEqual([2]);
  await page.keyboard.press('Control+z');
  expect(await e.objects()).toHaveLength(1);
  expect((await notes(page, id)).map((n) => [n.page, n.kind])).toEqual([[1, 'ink'], [1, 'highlight'], [2, 'note']]);
  expect(e.errors).toEqual([]);
});

test('убранная чужая пометка не возвращается, когда листы переставили', async ({ page }) => {
  const e = await read(page, 'book');
  const [id] = e.ids;
  const l = await line(page, id, 1, 3);
  await e.tool('Ластик');
  await e.click(1, l.x + 40, l.mid);
  expect((await notes(page, id)).map((n) => n.page)).toEqual([2]);
  await page.evaluate(async (id) => {
    const { replan } = await import('/src/editor/actions.ts' as string);
    await replan(id, [{ from: 2, turn: 0 }, { from: 1, turn: 90 }, { from: 0, turn: 0 }]);
  }, id);
  expect((await notes(page, id)).map((n) => [n.page, n.kind])).toEqual([[0, 'note']]);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await notes(page, id)).map((n) => n.page)).toEqual([2]);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await notes(page, id)).map((n) => n.page)).toEqual([1, 2]);
  expect(e.errors).toEqual([]);
});

test('ссылка ведёт на главу, кнопка возвращает туда, где читали', async ({ page }) => {
  const e = await read(page, 'book');
  const [id] = e.ids;
  const canvas = page.locator('.canvas');
  await canvas.evaluate((c) => { c.scrollTop = 37; });
  await expect(page.locator('.lk')).toHaveCount(2);
  await expect(page.locator('.lk').nth(1)).toHaveAttribute('href', 'https://example.com/books');
  await page.locator('.lk').first().click();
  await expect.poll(() => at(page, id)).toBeGreaterThan(3);
  await page.getByRole('button', { name: 'Вернуться на лист 1' }).click();
  await expect.poll(() => canvas.evaluate((c) => Math.round(c.scrollTop))).toBe(37);
  // Рукой лист тянут, а не жмут на ссылку под ней
  await page.keyboard.press('g');
  const box = (await page.locator('.lk').first().boundingBox())!;
  await e.drag([box.x + 10, box.y + 5], [box.x + 10, box.y - 90]);
  expect(await at(page, id)).toBe(0);
  expect(await canvas.evaluate((c) => c.scrollTop)).toBeGreaterThan(100);
  await page.locator('.lk').first().click();
  await expect.poll(() => at(page, id)).toBeGreaterThan(3);
  expect(e.errors).toEqual([]);
});

test('в панели слева листы, оглавление и пометки', async ({ page }) => {
  const e = await read(page, 'book');
  const [id] = e.ids;
  const side = page.locator('.side');
  await expect(side.locator('.th')).toHaveCount(8);
  await side.locator('.th').nth(5).click();
  await expect.poll(() => at(page, id)).toBe(5);
  await side.getByRole('radio', { name: 'Оглавление' }).click();
  await expect(side.getByRole('treeitem')).toHaveCount(6);
  await side.getByRole('button', { name: /Печать и бумага/ }).click();
  await expect.poll(() => at(page, id)).toBe(1);
  await expect(side.locator('[aria-current]')).toContainText('Печать и бумага');
  await side.getByRole('radio', { name: 'Пометки' }).click();
  await expect(side.locator('.nt')).toHaveCount(2);
  await expect(side.locator('.nt').first()).toContainText('Хорошая страница');
  await side.locator('.nt').nth(1).click();
  await expect.poll(() => at(page, id)).toBe(2);
  await expect(page.locator('.nc textarea')).toHaveValue('Проверить цифры');
  expect(e.errors).toEqual([]);
});

test('кнопка возврата видна и на весь экран, а на телефоне её надпись стоит в одну строку', async ({ page }) => {
  const e = await read(page, 'book');
  const [id] = e.ids;
  const back = page.getByRole('button', { name: 'Вернуться на лист 1' });
  const jump = async () => { await page.locator('.lk').first().click(); await expect.poll(() => at(page, id)).toBeGreaterThan(3); };
  await page.locator('.canvas').press('f');
  await expect(page.locator('.rd.full')).toBeVisible();
  await jump();
  const [a, b] = [(await back.boundingBox())!, (await page.locator('.full-bar').boundingBox())!];
  expect(a.y + a.height).toBeLessThan(b.y);
  await back.click();
  await expect.poll(() => at(page, id)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.rd.full')).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 740 });
  await jump();
  const line = (await back.boundingBox())!;
  expect(line.height).toBeLessThan(40);
  expect(line.x).toBeGreaterThan(8);
  expect(line.x + line.width).toBeLessThan(352);
  expect(e.errors).toEqual([]);
});

test('развороты, поворот и весь экран меняют показ, а не файл', async ({ page }) => {
  const e = await read(page, 'book');
  const [id] = e.ids;
  const look = async (name: string) => {
    await page.getByRole('button', { name: 'Вид', exact: true }).click();
    await page.getByRole('menuitemradio', { name, exact: true }).or(page.getByRole('menuitemcheckbox', { name, exact: true })).or(page.getByRole('menuitem', { name, exact: true })).click();
  };
  await look('Разворотами с обложкой');
  await expect.poll(() => page.locator('.spread').nth(1).locator('.page-slot').count()).toBe(2);
  await page.locator('.canvas').press('ArrowRight');
  await expect.poll(() => at(page, id)).toBe(1);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => at(page, id)).toBe(3);
  await look('По одному листу');
  await look('Повернуть показ вправо');
  const slot = (await page.locator('.page-slot[data-page="3"]').boundingBox())!;
  expect(slot.width).toBeGreaterThan(slot.height);
  await look('Вернуть как было');
  await page.locator('.canvas').press('f');
  await expect(page.locator('.rd.full')).toBeVisible();
  const was = await at(page, id);
  await page.keyboard.press('Space');
  await expect.poll(() => at(page, id)).toBe(was + 1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.rd.full')).toHaveCount(0);
  expect(await dirty(page, id)).toBe(false);
  expect(e.errors).toEqual([]);
});

test('форму заполняют прямо в просмотре, а «Редактировать» открывает тот же лист с пометками', async ({ page }) => {
  const e = await read(page, 'form');
  const [id] = e.ids;
  const name = page.locator('.page-slot[data-page="0"] input.ff').first();
  await name.fill('Мария Котова');
  await page.keyboard.press('Tab');
  await expect.poll(() => dirty(page, id)).toBe(true);
  expect((await e.saved()).fields.map((f) => f.value)).toContain('Мария Котова');
  await e.tool('Заметка');
  await e.click(1, 300, 300);
  await page.keyboard.insertText('Вот здесь');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Редактировать' }).click();
  await expect(page).toHaveURL(/#\/editor\//);
  await page.waitForSelector('.ed:not(.rd) .page canvas[data-ready]');
  expect(await at(page, id)).toBe(1);
  expect(await e.objects()).toMatchObject([{ kind: 'note', page: 1, text: 'Вот здесь' }]);
  expect(e.errors).toEqual([]);
});

test('на телефоне «Редактировать» на виду, а «На весь экран» лежит в меню «Вид»', async ({ page }) => {
  const e = await read(page, 'pdf');
  await page.setViewportSize({ width: 360, height: 740 });
  const edit = page.getByRole('button', { name: 'Редактировать' });
  await expect(edit).toBeVisible();
  const row = await page.locator('.rd-tools > :visible, .rd > .ed-tabs > :visible').evaluateAll((all) => all.filter((x) => !x.closest('.rd-kit') && !x.matches('.rd-kit, .grow')).map((x) => x.getBoundingClientRect()).map((r) => [Math.round(r.left), Math.round(r.right)]).sort((a, b) => a[0] - b[0]));
  // Кнопки стоят в одну строку, не налезают друг на друга и не выходят за край
  expect(row.at(-1)![1]).toBeLessThanOrEqual(360);
  for (let i = 1; i < row.length; i++) expect(row[i][0]).toBeGreaterThanOrEqual(row[i - 1][1] - 1);
  await page.getByRole('button', { name: 'Вид', exact: true }).click();
  await page.getByRole('menuitem', { name: 'На весь экран' }).click();
  await expect(page.locator('.rd.full')).toBeVisible();
  await page.getByRole('button', { name: 'Выйти из полного экрана' }).click();
  await expect(page.locator('.rd.full')).toHaveCount(0);
  await edit.click();
  await expect(page).toHaveURL(/#\/editor\//);
  await page.waitForSelector('.ed:not(.rd) .page canvas[data-ready]');
  expect(e.errors).toEqual([]);
});

test('на скане нечего выделять: маркер ложится прямоугольником, а про распознавание подскажут', async ({ page }) => {
  const e = await read(page, 'scan');
  await e.pull(0, [100, 200], [400, 260]);
  await expect(page.locator('.toasts')).toContainText('похоже, это скан');
  await e.tool('Маркер');
  await e.pull(0, [100, 200], [400, 260]);
  const [m] = await e.objects();
  expect(m).toMatchObject({ kind: 'mark', style: 'highlight' });
  expect([m.x, m.y, m.w, m.h].map(Math.round)).toEqual([100, 200, 300, 60]);
  expect(e.errors).toEqual([]);
});

for (const place of ['view', 'editor']) test(`документ ещё читается, а слово для поиска уже набирают: ${place}`, async ({ page }) => {
  allow(45);
  await page.goto('/app.html');
  const [id] = await page.evaluate(async () => (await import('/tests/e2e/harness.ts' as string)).deskSamples('pdf') as Promise<string[]>);
  await expect(page.locator('.fsheet img')).toBeVisible();
  await page.goto(`/app.html#/${place}/${id}`);
  await expect(page.locator('.page').first()).toBeVisible();
  // После перезагрузки движок PDF приходит позже клавиш
  let give = () => {};
  const engine = new Promise<void>((ok) => { give = ok; });
  await page.route('**/pdfium.wasm*', async (r) => { await engine; await r.continue(); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.pane-pick .spin')).toBeVisible();
  await page.evaluate(() => addEventListener('keydown', (e) => { (window as { mine?: boolean }).mine = e.defaultPrevented; }));
  const mine = () => page.evaluate(() => (window as { mine?: boolean }).mine);
  // Сохранять и печатать пока нечего, но и окна браузера «Сохранить страницу» тут быть не должно
  await page.keyboard.press('Control+s');
  expect(await mine()).toBe(true);
  await page.keyboard.press('Control+f');
  expect(await mine()).toBe(true);
  const field = page.getByRole('search').getByRole('textbox');
  await expect(field).toBeFocused();
  await page.keyboard.type('Поставщик');
  await expect(page.locator('.page')).toHaveCount(0);
  give();
  await expect(page.locator('.findbar .num')).toContainText('1 из');
  await expect(field).toHaveValue('Поставщик');
  await expect(field).toBeFocused();
  // Из документа то же нажатие возвращает к слову, и его сразу можно набрать заново
  await page.locator('.canvas').focus();
  await expect(field).not.toBeFocused();
  await page.keyboard.press('Control+f');
  await expect(field).toBeFocused();
  await page.keyboard.type('Покупатель');
  await expect(field).toHaveValue('Покупатель');
});

test('документ открывается двойным щелчком и там, где остановились', async ({ page }) => {
  const e = await read(page, 'book');
  const [id] = e.ids;
  await page.locator('.canvas').press('End');
  await expect.poll(() => at(page, id)).toBe(7);
  await page.getByRole('textbox', { name: 'Номер листа' }).fill('5');
  await page.keyboard.press('Enter');
  await expect.poll(() => at(page, id)).toBe(4);
  // Место записывается, когда человек остановился
  await expect.poll(() => page.evaluate(async () => Object.keys((await (await import('/src/app/db.ts' as string)).quietly((d: { get(s: string, k: string): Promise<object> }) => d.get('kv', 'places'))) ?? {}).length), within(5)).toBe(1);
  await page.goto('/app.html#/');
  await page.reload();
  await page.locator('.fsheet-hit').first().dblclick();
  await expect(page).toHaveURL(/#\/view\//);
  await page.waitForSelector('.page canvas[data-ready]');
  await expect(page.getByRole('textbox', { name: 'Номер листа' })).toHaveValue('5');
  expect(e.errors).toEqual([]);
});

for (const place of ['view', 'editor']) test(`адрес /${place} показывает тот документ, который просили, а не прежний`, async ({ page }) => {
  const e = await read(page, 'book', 'pdf', 'form');
  const go = (to: string) => page.evaluate((to) => { location.hash = to; }, to);
  for (const [n, id] of e.ids.entries()) {
    await go(`/${place}/${id}`);
    await expect(page.getByRole('tab')).toHaveCount(n + 1);
  }
  const names = await page.getByRole('tab').allTextContents();
  // Все три уже открыты во вкладках, а смотрели последним каждый раз другой
  for (const n of [1, 0, 2, 0]) {
    await go('/');
    await expect(page.getByRole('tab')).toHaveCount(0);
    await go(`/${place}/${e.ids[n]}`);
    await expect(page.getByRole('tab', { selected: true })).toHaveText(names[n]);
    await page.waitForTimeout(300);
    await expect(page.getByRole('tab', { selected: true })).toHaveText(names[n]);
    expect(new URL(page.url()).hash).toBe(`#/${place}/${e.ids[n]}`);
  }
  // Тот же адрес внутри открытого просмотра
  await go(`/${place}/${e.ids[1]}`);
  await expect(page.getByRole('tab', { selected: true })).toHaveText(names[1]);
  // Документа на столе уже нет: показываем прежний, и адрес об этом говорит
  await go(`/${place}/нет`);
  await expect.poll(() => new URL(page.url()).hash).toBe(`#/${place}/${e.ids[1]}`);
  await expect(page.getByRole('tab', { selected: true })).toHaveText(names[1]);
  expect(e.errors).toEqual([]);
});

test('на телефоне слово выделяют удержанием, границу тянут за ручку', { tag: '@chrome' }, async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/app.html');
  const [id] = await page.evaluate(async () => {
    window.H = (await import('/tests/e2e/harness.ts' as string)) as typeof window.H;
    window.E = await window.H.editor();
    return window.H.openViewer('book');
  });
  await page.waitForSelector('.page canvas[data-ready]');
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  const l = await line(page, id, 0, 5);
  const spot = async (x: number, y: number): Promise<[number, number]> => {
    const box = (await page.locator('.page-slot[data-page="0"]').boundingBox())!;
    const z = Number(await page.locator('.canvas').getAttribute('data-z'));
    return [box.x + x * z, box.y + y * z];
  };
  const word = l.words[1];
  const p = await spot(word.x + word.w / 2, l.mid);
  // Коротким касанием ничего не выделяют
  await page.touchscreen.tap(...p);
  await expect(page.locator('.picked')).toHaveCount(0);
  await touch('touchStart', ...p);
  await expect(page.locator('.knob')).toHaveCount(2);
  await touch('touchEnd');
  const picked = () => page.evaluate(async () => (await import('/src/viewer/pick.ts' as string)).pickedText() as string);
  expect(await picked()).toBe(word.text);
  const knob = (await page.locator('.knob.end').boundingBox())!;
  const to = await spot(l.x + l.w - 1, l.mid);
  const [x, y] = [knob.x + knob.width / 2, knob.y + knob.height + 8];
  await touch('touchStart', x, y);
  await touch('touchMove', (x + to[0]) / 2, y);
  await touch('touchMove', to[0], y);
  await touch('touchEnd');
  expect(await picked()).toBe(l.words.slice(1).map((w) => w.text).join(' '));
  // Сразу после такого ведения Chrome ещё треть секунды не делает из касания щелчок, на пустой странице тоже. Человек быстрее палец не переставит.
  await page.waitForTimeout(600);
  await page.locator('.pick-bar .swatch').first().tap();
  const list = await notes(page, id);
  expect(list.filter((n) => n.page === 0)).toMatchObject([{ kind: 'highlight' }]);
  expect(errors).toEqual([]);
  await context.close();
});
