import { expect, test, type Page } from '@playwright/test';

/** Камера ненастоящая: картинку для неё рисует сам Chrome. В Firefox и Safari такой нет, поэтому у всех проверок метка @chrome. */
test.use({
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream=device-count=2'] },
  permissions: ['camera'], locale: 'ru-RU', viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true,
});

test('камера снимает лист, а кнопки над ней стоят в одном ряду справа', { tag: '@chrome' }, async ({ page }) => {
  await page.goto('/app.html#/t/scan');
  await page.getByRole('button', { name: 'Включить камеру' }).click();
  await page.waitForFunction(() => !!document.querySelector('video')?.videoWidth);
  const bar = page.locator('.bench-bar');
  /** Высота, на которой стоит кнопка, и сколько от неё до правого края строки */
  const place = () => bar.evaluate((x) => {
    const right = x.getBoundingClientRect().right;
    return [...x.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.top), Math.round(right - r.right)]; });
  });
  await expect(page.getByRole('button', { name: 'Другая камера' })).toBeVisible();
  const [other, done] = await place();
  expect(done).toEqual([other[0], 0]);

  await page.getByRole('button', { name: 'Снять', exact: true }).click();
  await expect(bar).toContainText('Снято: 1');
  // Другая камера включается не сразу. Нажатие в эту долю секунды не пропадает.
  await page.getByRole('button', { name: 'Другая камера' }).click();
  await page.getByRole('button', { name: 'Снять', exact: true }).click();
  await expect(bar).toContainText('Снято: 2');
  await page.getByRole('button', { name: 'Готово' }).click();
  await expect(page.locator('.shot')).toHaveCount(2);
  await expect(bar).toContainText('2 листа');
  await page.getByRole('checkbox', { name: 'Распознать текст' }).uncheck();
  await page.getByRole('button', { name: 'Собрать PDF' }).click();
  await expect(page.locator('.results')).toContainText('2 страницы');
});

/** Камера, которая снимает сейчас */
const current = (page: Page) => page.evaluate(() => (document.querySelector('video')?.srcObject as MediaStream | null)?.getVideoTracks()[0].getSettings().deviceId ?? '');

test('«Другая камера» с первого раза включает другую, даже если нынешняя стоит в списке второй', { tag: '@chrome' }, async ({ page }) => {
  // Так на iPhone: в списке первая передняя камера, а снимает задняя
  await page.addInitScript(() => {
    const all = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
    navigator.mediaDevices.enumerateDevices = async () => {
      const now = (document.querySelector('video')?.srcObject as MediaStream | null)?.getVideoTracks()[0].getSettings().deviceId;
      return (await all()).sort((a, b) => +(a.deviceId === now) - +(b.deviceId === now));
    };
  });
  await page.goto('/app.html#/t/scan');
  await page.getByRole('button', { name: 'Включить камеру' }).click();
  await expect.poll(() => current(page)).not.toBe('');
  const first = await current(page);
  await page.getByRole('button', { name: 'Другая камера' }).click();
  await expect.poll(async () => ['', first].includes(await current(page))).toBe(false);
});

test('одна камера занята: об этом сказано, а другая после этого работает', { tag: '@chrome' }, async ({ page }) => {
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    // По номеру просят вторую камеру, её и заняла другая программа
    let asked = 0;
    navigator.mediaDevices.getUserMedia = (c) => (++asked === 2 ? Promise.reject(new DOMException('Could not start video source', 'NotReadableError')) : real(c));
  });
  await page.goto('/app.html#/t/scan');
  await page.getByRole('button', { name: 'Включить камеру' }).click();
  await page.getByRole('button', { name: 'Другая камера' }).click();
  await expect(page.locator('.cam .note')).toContainText('Камера');
  await expect(page.getByRole('button', { name: 'Снять', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Другая камера' }).click();
  await expect(page.locator('.cam .note')).toHaveCount(0);
  await page.getByRole('button', { name: 'Снять', exact: true }).click();
  await expect(page.locator('.bench-bar')).toContainText('Снято: 1');
});

test('пока другая камера включается, снимать нечего: прежняя картинка не попадёт в снимок', { tag: '@chrome' }, async ({ page }) => {
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let asked = 0;
    // Вторая камера занята, а третий раз камера включается долго
    navigator.mediaDevices.getUserMedia = async (c) => {
      asked++;
      if (asked === 2) throw new DOMException('Could not start video source', 'NotReadableError');
      if (asked === 3) await new Promise((ok) => setTimeout(ok, 2500));
      return real(c);
    };
  });
  await page.goto('/app.html#/t/scan');
  await page.getByRole('button', { name: 'Включить камеру' }).click();
  const shutter = page.getByRole('button', { name: 'Снять', exact: true });
  await expect(shutter).toBeEnabled();
  await page.getByRole('button', { name: 'Другая камера' }).click();
  await expect(page.locator('.cam .note')).toBeVisible();
  await page.getByRole('button', { name: 'Другая камера' }).click();
  await expect(shutter).toBeVisible();
  // Полторы секунды кнопка не оживает: новой картинки ещё нет
  const early = await shutter.evaluate(async (b: HTMLButtonElement) => {
    for (const end = performance.now() + 1500; performance.now() < end; await new Promise((ok) => setTimeout(ok, 20))) if (!b.disabled) return true;
    return false;
  });
  expect(early).toBe(false);
  await shutter.click();
  await expect(page.locator('.bench-bar')).toContainText('Снято: 1');
});
