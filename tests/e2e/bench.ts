import { readFileSync } from 'node:fs';
import { test, type Page } from '@playwright/test';

type Harness = typeof import('./harness');
type Editor = Awaited<ReturnType<Harness['editor']>>;
declare global {
  interface Window { H: Harness; E: Editor; ids: string[] }
}

/** Серверам GitHub нужно втрое больше времени, чем обычному компьютеру */
const slower = process.env.CI ? 3 : 1;
/** Сколько секунд дать всей проверке */
export const allow = (seconds: number) => test.setTimeout(seconds * 1000 * slower);
/** Сколько секунд ждать одного ответа: expect(…).toBeVisible(within(30)) */
export const within = (seconds: number) => ({ timeout: seconds * 1000 * slower });

/** Дождаться, пока страница перерисует себя: после новой ширины строки подстраиваются со следующего кадра. Движок Safari на сервере без экрана рисует кадры редко, поэтому считаем их, а не время */
export const repaint = (page: Page) => page.evaluate(async () => { for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); });

/** Выбирать файлы по-старому, как в Firefox и Safari: новым окном выбора проверка управлять не умеет */
export const plainPicker = (page: Page) => page.addInitScript(() => { delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker; });

/** Экранной клавиатуры у проверки нет. Страница узнаёт о ней только от visualViewport, его и подменяем: клавиатура закрыла столько точек снизу */
export const softKeys = (page: Page, height: number) => page.evaluate((h) => {
  Object.defineProperty(visualViewport!, 'height', { configurable: true, get: () => innerHeight - h });
  visualViewport!.dispatchEvent(new Event('resize'));
}, height);

/** Нажать и забрать то, что программа отдала как скачанный файл */
export async function taken(page: Page, press: () => Promise<unknown>) {
  const [d] = await Promise.all([page.waitForEvent('download'), press()]);
  const name = d.suggestedFilename();
  // Проверочная сборка Safari для Ubuntu 26.04 меняет пробелы на подчёркивания. Настоящий Safari имён не трогает
  return { name: process.env.BROWSER === 'webkit' ? name.replaceAll('_', ' ') : name, bytes: readFileSync(await d.path()) };
}

/** Запомнить, что программа кладёт в буфер обмена. Сам буфер Firefox и Safari проверке не показывают. */
export async function copied(page: Page): Promise<() => Promise<string>> {
  await page.evaluate(() => {
    const keep = (text: string) => { (window as { copied?: string }).copied = text; };
    addEventListener('copy', (e) => keep((e as ClipboardEvent).clipboardData!.getData('text/plain')));
    navigator.clipboard.writeText = async (text) => keep(text);
  });
  return () => page.evaluate(() => (window as { copied?: string }).copied ?? '');
}

/** Открыть редактор с образцами и получить руки, которые работают в координатах страницы */
export const start = (page: Page, ...files: string[]) => sit(page, 'openEditor', files);
/** То же самое в просмотре */
export const read = (page: Page, ...files: string[]) => sit(page, 'openViewer', files);

async function sit(page: Page, open: 'openEditor' | 'openViewer', files: string[]) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app.html');
  const ids = await page.evaluate(async ([open, files]) => {
    window.H = (await import('/tests/e2e/harness.ts' as string)) as Harness;
    window.E = await window.H.editor();
    return (window.ids = await window.H[open](...files));
  }, [open, files] as const);
  await page.waitForSelector('.page canvas[data-ready]');
  const spot = async (n: number, x: number, y: number, pane = 0): Promise<[number, number]> => {
    const canvas = page.locator('.canvas').nth(pane);
    await canvas.evaluate((c, [n, y]) => {
      const s = c.querySelector(`.page-slot[data-page="${n}"]`)!.getBoundingClientRect();
      const b = c.getBoundingClientRect();
      const top = s.top + y * Number((c as HTMLElement).dataset.z);
      if (top < b.top + 60 || top > b.bottom - 60) c.scrollTop += top - b.top - b.height / 2;
    }, [n, y]);
    await page.waitForTimeout(80);
    const box = (await canvas.locator(`.page-slot[data-page="${n}"]`).boundingBox())!;
    const z = Number(await canvas.getAttribute('data-z'));
    return [box.x + x * z, box.y + y * z];
  };
  const drag = async (from: [number, number], to: [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
    await page.mouse.move(...to, { steps: 4 });
    await page.mouse.up();
  };
  return {
    ids, errors, spot, drag,
    tool: (name: string) => page.locator('.ed-tools').getByRole('button', { name, exact: true }).click(),
    click: async (n: number, x: number, y: number, pane = 0) => page.mouse.click(...(await spot(n, x, y, pane))),
    pull: async (n: number, a: [number, number], b: [number, number], pane = 0) => {
      // Конец тоже должен быть на экране: за краем окна Firefox мышь не ведёт
      await spot(n, ...b, pane);
      const from = await spot(n, ...a, pane);
      const z = Number(await page.locator('.canvas').nth(pane).getAttribute('data-z'));
      await drag(from, [from[0] + (b[0] - a[0]) * z, from[1] + (b[1] - a[1]) * z]);
    },
    objects: (id = ids[0]) => page.evaluate((id) => window.E.docOf(id)?.objects ?? [], id),
    saved: (id = ids[0]) => page.evaluate((id) => window.H.saved(id), id),
  };
}
