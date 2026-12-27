import { expect, test, type Page } from '@playwright/test';
import { allow, read, start } from './bench';

/**
 * Если настроек больше, чем помещается по высоте, панель прокручивается.
 * Сами строки при этом не должны сжиматься и налезать друг на друга.
 */
const LOW = { width: 1366, height: 650 };
const PHONE = { width: 390, height: 844 };
/** Самые длинные слова у немецкого. Остальные языки проверяет LOCALES=es-ES,fr-FR,pt-BR */
const LOCALES = process.env.LOCALES?.split(',') ?? ['ru-RU', 'en-US', 'de-DE'];
/** Строки кнопок подстраиваются под слова, поэтому их смотрим на всех языках */
const ALL = process.env.LOCALES?.split(',') ?? ['ru-RU', 'en-US', 'de-DE', 'es-ES', 'fr-FR', 'pt-BR'];

/** Строки панелей и окон, из которых содержимое вылезло наружу */
const squashed = (page: Page) => page.evaluate(() => {
  const inFlow = (e: Element) => !['absolute', 'fixed'].includes(getComputedStyle(e).position);
  const out: string[] = [];
  for (const el of document.querySelectorAll('.bench-fields *, .insp *, .modal-body *')) {
    const box = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    if (!box.height || s.display === 'inline' || s.overflowY !== 'visible' || !inFlow(el) || el.closest('svg')) continue;
    // У свёрнутого раздела содержимое есть, но его не видно
    const kids = [...el.children].filter((c) => inFlow(c) && c.checkVisibility()).map((c) => c.getBoundingClientRect()).filter((r) => r.height);
    const over = Math.max(0, ...kids.flatMap((r) => [r.bottom - box.bottom, box.top - r.top]));
    if (over > 1.5) out.push(`${el.className || el.tagName} «${el.textContent!.trim().slice(0, 40)}» на ${Math.round(over)}`);
  }
  return out;
});

/** Что вылезло за край своей панели вбок */
const beyond = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.tool-head > *, .bench-fields *, .bench-do *')].filter((x) => {
  const [r, own] = [x, x.closest('.tool-head, .bench-fields, .bench-do')!].map((e) => e.getBoundingClientRect());
  return r.width && x.checkVisibility() && !x.closest('svg') && (r.right > own.right + 1 || r.left < own.left - 1);
}).map((x) => `${x.className || x.tagName} «${x.textContent!.trim().slice(0, 40)}»`));

for (const locale of LOCALES) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 820, height: 1180 } });
    test('на планшете настройки стоят рядом с образцом, а на узком телефоне под ним, и ничего не вылезает за край', async ({ page }) => {
      allow(60);
      await page.goto('/app.html');
      await page.evaluate(async (h) => (await import(h)).deskSamples('pdf', 'form'), '/tests/e2e/harness.ts');
      const ids: string[] = await page.evaluate(async () => (await import('/src/tools/registry.ts' as string)).TOOLS.filter((x: { screen?: string }) => !x.screen).map((x: { id: string }) => x.id));
      expect(ids.length).toBeGreaterThan(75);
      for (const [width, height, side] of [[820, 1180, true], [320, 640, false]] as const) {
        await page.setViewportSize({ width, height });
        for (const id of ids) {
          await page.evaluate((h) => { location.hash = h; }, `#/t/${id}`);
          await page.waitForTimeout(50);
          expect.soft(await beyond(page), `${id}, ${width}`).toEqual([]);
          const [mat, head] = await Promise.all(['.bench-mat', '.tool-head'].map((s) => page.locator(s).evaluate((x) => { const r = x.getBoundingClientRect(); return [r.right, r.left, r.top].map(Math.round); })));
          expect.soft(head[1] >= mat[0] && head[2] < 100, `${id}, ${width}: рядом`).toBe(side);
        }
      }
    });
  });
}

for (const locale of LOCALES) {
  test.describe(locale, () => {
    test.use({ locale, viewport: LOW });
    test('в невысоком окне настройки инструментов не налезают друг на друга', async ({ page }) => {
      allow(40);
      await page.goto('/app.html#/sample');
      await expect(page.locator('.fsheet')).toHaveCount(1);
      const ids: string[] = await page.evaluate(async () => (await import('/src/tools/registry.ts' as string)).TOOLS.map((t: { id: string }) => t.id));
      expect(ids.length).toBeGreaterThan(90);
      for (const id of ids) {
        await page.evaluate((h) => { location.hash = h; }, `#/t/${id}`);
        await page.waitForTimeout(90);
        expect.soft(await squashed(page), id).toEqual([]);
      }
    });
  });
}

test('в низком окне файлы инструмента видны целиком, а меню не закрывает середину маленького листа', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 480 });
  await page.goto('/app.html');
  await page.evaluate(async (h) => (await import(h)).deskSamples('pdf', 'form'), '/tests/e2e/harness.ts');
  await page.goto('/app.html#/t/compress');
  const strip = page.locator('.sheets.strip');
  await expect(strip.locator('.fsheet.active')).toHaveCount(1);
  await expect(page.locator('.pv')).toBeVisible();
  expect(await strip.evaluate((x) => x.scrollHeight - x.clientHeight)).toBeLessThanOrEqual(0);
  const under = await strip.locator('.fsheet.active .fsheet-hit').evaluate((x) => { const r = x.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)!.closest('button')!.className; });
  expect(under).toBe('fsheet-hit');
});

for (const locale of ALL) {
  test.describe(locale, () => {
    test.use({ locale });
    test('ни на какой ширине одна кнопка не остаётся на строке без соседей', async ({ page }) => {
      allow(40);
      await page.goto('/app.html');
      await page.evaluate(async (h) => (await import(h)).deskSamples('pdf', 'form', 'book'), '/tests/e2e/harness.ts');
      /** Ряды кнопок сверху вниз: сколько кнопок в каждом. 305 остаётся от 320, когда место занимает полоса прокрутки, а страниц ещё уже не бывает. */
      const rows = (bar: string) => page.locator(bar).evaluate((x) => {
        if (document.body.clientWidth < 305) return [];
        const mid = [...x.querySelectorAll('button')].filter((b) => b.checkVisibility()).map((b) => { const r = b.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); });
        const out: { y: number; n: number }[] = [];
        for (const y of mid) { const row = out.find((r) => Math.abs(r.y - y) < 8); if (row) row.n++; else out.push({ y, n: 1 }); }
        return out.map((r) => r.n);
      });
      const sweep = async (what: string, bar: string, from: number) => {
        for (const width of [305, 320, 340, 360, 390, 430, 480, 500, 560, 600, 640, 667, 700, 768, 800, 844, 900, 932, 980, 1024, 1100, 1180, 1280, 1366].filter((w) => w >= from)) {
          await page.setViewportSize({ width, height: 800 });
          await page.waitForTimeout(40);
          // Строка меняет раскладку в следующем кадре, а Safari на занятом компьютере может с ним задержаться
          await expect.soft.poll(() => rows(bar), `${what}, ${width}`).not.toContain(1);
        }
      };
      await sweep('стол', '.desk .bench-bar', 305);
      await page.evaluate(() => { location.hash = '#/t/compress'; });
      await sweep('инструмент', '.bench-mat > .bench-bar', 305);
      await page.evaluate(() => { location.hash = '#/'; });
      await page.locator('.desk .fsheet-hit').first().click();
      // «Снять выбор» стоит рядом с заголовком, поэтому считаем только остальные
      await page.locator('.unpick').evaluate((x) => { x.style.visibility = 'hidden'; x.setAttribute('hidden', ''); });
      await page.evaluate(() => { location.hash = '#/pages'; });
      await expect(page.locator('.leaf canvas[data-ready]').first()).toBeVisible();
      await sweep('страницы', '.board-bar', 305);
      await page.locator('.leaf-hit').first().click();
      await page.locator('.float-bar').getByRole('button', { name: /Повернуть вправо|Rotate right|Nach rechts drehen|Girar a la derecha|Pivoter à droite|Girar para a direita/ }).click();
      await page.keyboard.press('Escape');
      await expect(page.locator('.last-two button')).toHaveCount(2);
      await sweep('страницы после правки', '.board-bar', 360);
    });
  });
}

test('в невысоком окне и на телефоне не налезают друг на друга настройки редактора', async ({ page }) => {
  allow(60);
  const e = await start(page, 'pdf');
  await page.evaluate(() => window.H.stampAsset());
  const look = async (what: string) => {
    for (const size of [LOW, PHONE]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(120);
      expect.soft(await squashed(page), `${what}, ${size.width}×${size.height}`).toEqual([]);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const tools = page.locator('.ed-tools button');
  for (let i = 0; i < (await tools.count()); i++) {
    const name = (await tools.nth(i).getAttribute('aria-label')) ?? (await tools.nth(i).innerText());
    if (!(await tools.nth(i).isEnabled())) continue;
    await tools.nth(i).click();
    await look(name);
  }
  await e.tool('Печать');
  await page.locator('.insp .asset').click();
  await e.click(0, 356.5, 616.5);
  await expect(page.locator('.blends button')).toHaveCount(16);
  await look('выбранная печать');
});

test('окна прокручиваются, а страницы в просмотре результата не сплющиваются', async ({ page }) => {
  await page.setViewportSize(LOW);
  await page.goto('/app.html#/library');
  for (const name of ['Создать подпись', 'Создать печать']) {
    await page.getByRole('button', { name }).first().click();
    await expect(page.locator('.modal-body')).toBeVisible();
    for (const size of [LOW, PHONE, { width: 740, height: 360 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(120);
      // Safari, меняя размер окна, на долю секунды оставляет между строками лишний промежуток и сам его убирает
      await expect.soft.poll(() => squashed(page), `${name}, ${size.width}×${size.height}`).toEqual([]);
    }
    await page.setViewportSize(LOW);
    await page.keyboard.press('Escape');
  }
  await page.goto('/app.html#/sample');
  await expect(page.locator('.fsheet')).toHaveCount(1);
  await page.goto('/app.html#/t/rotate');
  await page.locator('.bench-do .btn').click();
  await page.locator('.results .fsheet-hit').first().click();
  await expect(page.locator('.view-pages .sheet')).toHaveCount(2);
  const off = await page.locator('.view-pages .sheet').evaluateAll((all) => all.map((s) => {
    const [w, h] = getComputedStyle(s).aspectRatio.split('/').map(Number);
    return Math.abs((s as HTMLElement).offsetWidth / (s as HTMLElement).offsetHeight - w / h);
  }));
  expect(Math.max(...off)).toBeLessThan(0.02);
});

/* ---------- Рамка окна ---------- */

test('пустые экраны занимают всё окно, и приглашение везде стоит на одной высоте', async ({ page }) => {
  for (const size of [{ width: 1920, height: 1040 }, LOW, PHONE]) {
    await page.setViewportSize(size);
    const middles: number[] = [];
    // На телефоне у инструмента под приглашением лежат настройки, сравнивать его не с чем
    for (const place of size === PHONE ? ['view', 'editor', 'pages'] : ['view', 'editor', 'pages', 't/compress']) {
      await page.goto(`/app.html#/${place}`);
      await expect(page.locator('main .invite')).toBeVisible();
      const r = await page.evaluate(() => {
        const [mat, invite, top] = ['main .mat', 'main .invite', '.top'].map((s) => document.querySelector(s)!.getBoundingClientRect());
        const dock = parseFloat(getComputedStyle(document.querySelector('.shell')!).paddingBottom);
        return { above: mat.top - top.bottom, left: mat.left, below: innerHeight - dock - mat.bottom, round: getComputedStyle(document.querySelector('main .mat')!).borderRadius, middle: invite.top + invite.height / 2 };
      });
      expect.soft({ ...r, middle: 0 }, `${place}, ${size.width}×${size.height}`).toEqual({ above: 0, left: 0, below: 0, round: '0px', middle: 0 });
      middles.push(r.middle);
    }
    expect(Math.max(...middles) - Math.min(...middles), `${size.width}×${size.height}: ${middles}`).toBeLessThan(3);
  }
});

for (const locale of ALL) {
  test(`пункты меню в шапке не налезают на кнопки, ${locale}`, async ({ browser }) => {
    const page = await browser.newPage({ locale, viewport: { width: 1400, height: 700 } });
    await page.goto('/app.html#/settings');
    await page.locator('.top-side').waitFor();
    for (const own of [0, 138]) {
      // В программе справа ещё кнопки окна: места в шапке меньше, чем в окне браузера той же ширины
      if (own) await page.addStyleTag({ content: `.top { padding-right: ${own + 12}px !important; }` });
      for (let width = 360; width <= 1400; width += 20) {
        await page.setViewportSize({ width, height: 700 });
        const gaps = await page.evaluate(async () => {
          // Строка подстраивается под новую ширину со следующего кадра
          for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
          const of = (s: string) => [...document.querySelectorAll(s)].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
          const below = getComputedStyle(document.querySelector('.nav')!).position === 'fixed';
          const row = [...of('.logo'), ...(below ? [] : of('.nav a')), ...of('.top-side > *')];
          const inRow = (list: DOMRect[]) => Math.min(...list.slice(1).map((r, i) => r.left - list[i].right));
          return { row: inRow(row), nav: inRow(of('.nav a')), end: innerWidth - row.at(-1)!.right };
        });
        // Доли пикселя браузеры округляют по-своему
        expect.soft(Math.min(gaps.row, gaps.nav), `${width}, кнопки окна ${own}`).toBeGreaterThan(-0.1);
        expect.soft(gaps.end, `${width}, кнопки окна ${own}`).toBeGreaterThan(own - 0.1);
      }
    }
    await page.close();
  });
}

for (const locale of ALL) {
  test.describe(locale, () => {
    test.use({ locale });
    test('кнопки просмотра помещаются в окно любой ширины', async ({ page }) => {
      allow(40);
      await read(page, 'book');
      const lost = () => page.evaluate(() => [...document.querySelectorAll('.ed-tabs button, .rd-tools button, .rd-tools input')].filter((b) => {
        const r = b.getBoundingClientRect();
        // Кнопку видно, если до её середины можно дотянуться
        return r.width && b.checkVisibility({ visibilityProperty: true }) && !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }).map((b) => b.getAttribute('aria-label') ?? b.textContent));
      for (const width of [1440, 1200, 1040, 960, 901, 899, 768, 600, 560, 430, 390, 360]) {
        await page.setViewportSize({ width, height: 760 });
        await page.waitForTimeout(60);
        // В узком окне панель страниц прячется сама, но не в тот же миг
        await expect.poll(lost, { message: `${width}`, timeout: 3000 }).toEqual([]);
      }
    });
    test('на телефоне в редакторе две строки: инструменты и всё остальное', async ({ page }) => {
      await start(page, 'pdf');
      for (const width of [900, 760, 639, 560, 480, 430, 412, 390, 375, 360, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await page.waitForTimeout(60);
        // Раскладка меняется в следующем кадре, и на занятом компьютере Safari приходит к ней не сразу
        const rows = () => page.evaluate(() => new Set([...document.querySelectorAll('.ed-tools > *')].map((x) => x.getBoundingClientRect()).filter((r) => r.width).map((r) => Math.round((r.top + r.height / 2) / 8))).size);
        await expect.soft.poll(rows, `${width}`).toBe(2);
        expect.soft(await page.evaluate(() => document.querySelector('.ed-tools')!.scrollWidth - innerWidth), `${width}`).toBeLessThanOrEqual(0);
      }
    });
  });
}

test('шапка закрывает полосу прокрутки до самого края окна', { tag: '@chrome' }, async ({ playwright, baseURL }) => {
  // В проверках Chrome обычно прячет полосы прокрутки, а здесь дело именно в них
  const own = await playwright.chromium.launch({ channel: 'chrome', ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    for (const colorScheme of ['dark', 'light'] as const) {
      const page = await own.newPage({ baseURL, viewport: { width: 1400, height: 700 }, colorScheme });
      await page.goto('/app.html');
      await expect(page.locator('.home')).toBeVisible();
      expect(await page.locator('main').evaluate((m) => innerWidth - m.getBoundingClientRect().width), 'полоса прокрутки').toBeGreaterThan(5);
      expect(await page.locator('.top').evaluate((x) => x.getBoundingClientRect().right)).toBe(1400);
      await page.mouse.move(700, 500);
      await page.mouse.wheel(0, 900);
      await expect.poll(() => page.locator('.home').evaluate((x) => x.getBoundingClientRect().top)).toBeLessThan(-400);
      // Над значками шапки, у самого края: там сходятся страница, полоса прокрутки и стекло
      const png = (await page.screenshot({ clip: { x: 1350, y: 2, width: 50, height: 5 } })).toString('base64');
      const spread = await page.evaluate(async (b64) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!;
        c.drawImage(bmp, 0, 0);
        const d = c.getImageData(0, 0, bmp.width, bmp.height).data;
        const of = (k: number) => d.filter((_, i) => i % 4 === k);
        return [0, 1, 2].map((k) => Math.max(...of(k)) - Math.min(...of(k)));
      }, png);
      expect(Math.max(...spread), `${colorScheme}: ${spread}`).toBeLessThanOrEqual(2);
      await page.close();
    }
  } finally {
    await own.close();
  }
});

test('стекло шапки есть на рабочих экранах всегда, а там, где читают, появляется при прокрутке', async ({ page }) => {
  await page.setViewportSize(LOW);
  const glass = () => page.evaluate(() => +getComputedStyle(document.querySelector('.top')!, '::before').opacity);
  for (const place of ['view', 'editor', 'pages', 't/compress']) {
    await page.goto(`/app.html#/${place}`);
    await page.locator('main .mat').first().waitFor();
    expect.soft(await glass(), place).toBe(1);
  }
  for (const place of ['', 'scenarios', 'library', 'settings']) {
    await page.goto(`/app.html#/${place}`);
    await page.locator('main h1').waitFor();
    expect.soft(await glass(), place).toBe(0);
  }
  await page.goto('/app.html');
  await page.locator('.home').waitFor();
  await page.mouse.move(600, 400);
  await page.mouse.wheel(0, 400);
  await expect.poll(glass).toBe(1);
});

test('страницу листают клавишами, а новый экран открывается сверху', async ({ page }) => {
  await page.setViewportSize(LOW);
  const top = () => page.locator('.top').evaluate((x) => Math.round(document.querySelector('main')!.getBoundingClientRect().top - x.getBoundingClientRect().bottom));
  await page.goto('/app.html');
  await page.locator('.home').waitFor();
  // На занятой машине первое нажатие может прийти раньше, чем странице станет куда листать
  await expect(async () => {
    await page.keyboard.press('End');
    await expect.poll(top, { timeout: 2000 }).toBeLessThan(-400);
  }).toPass();
  await page.keyboard.press('Home');
  await expect.poll(top).toBe(0);
  await page.keyboard.press('PageDown');
  await expect.poll(top).toBeLessThan(-300);
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Настройки');
  await expect.poll(top).toBe(0);
  // Нажатая кнопка исчезла вместе с экраном: клавиши всё равно должны слушаться
  await page.goBack();
  await page.locator('.home').waitFor();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('Space');
  await expect.poll(top).toBeLessThan(-300);
});

test.describe('на телефоне', () => {
  // Firefox притворяться телефоном не умеет, но узкое окно с касаниями открывает
  test.use({ viewport: PHONE, isMobile: ({ browserName }, use) => use(browserName !== 'firefox'), hasTouch: true });
  test('страницу прокручивает само окно: только так браузер прячет адресную строку', async ({ page }) => {
    await page.goto('/app.html');
    await page.locator('.home').waitFor();
    // Пока страница не дорисована до конца, прокручивать её некуда
    await expect.poll(() => page.evaluate(() => { scrollTo(0, 600); return Math.round(scrollY); })).toBe(600);
    await page.getByRole('link', { name: 'Библиотека' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Библиотека');
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  });
});
