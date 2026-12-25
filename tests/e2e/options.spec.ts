import { expect, test } from '@playwright/test';
import type { Verdict } from './audit';
import { allow } from './bench';
import { packs } from './packs';

/**
 * У каждого инструмента включаем каждую настройку в каждом положении и сравниваем файлы.
 * Если результат не изменился, настройка нарисована, но ничего не делает.
 */
const SLOW = ['ocr', 'translate', 'office-to-pdf', 'to-pdf', 'compress', 'scan-effect', 'to-images', 'deskew', 'rasterize', 'colors'];
const PARTS = 4;

/** Здесь одинаковый результат правильный */
const SAME = new Map([
  ['nup.orientation=portrait', 'книжные страницы и так ложатся на книжный лист'],
  ['images-to-pdf.orientation=landscape', 'картинка альбомная, «Сама» выбирает то же'],
  ['remove-blank.sensitivity=6', 'пустые листы образца чистые'],
  ['remove-duplicates.tolerance=2', 'одинаковые страницы образца совпадают точно'],
  ['image-compress.format=jpeg', 'снимок и так JPG'],
  ['image-watermark.blend=screen', 'белый знак осветляет одинаково и обычным наложением, и экраном'],
]);

async function check(page: import('@playwright/test').Page, ids: string[], only?: string[]) {
  for (const id of ids) {
    const r = await page.evaluate(async ([x, y]) => (await import('/tests/e2e/audit.ts' as string)).auditTool(x, y), [id, only] as const);
    console.log(`${id}: проверено ${r.tried} за ${r.ms} мс`);
    const bad = (r.bad as Verdict[]).filter((v) => !(v.what === 'same' && SAME.has(`${v.tool}.${v.field}=${v.value}`)));
    expect.soft(bad.map((v) => `${v.field}=${v.value} ${v.what} ${v.text ?? ''}`), id).toEqual([]);
  }
}

for (let part = 0; part < PARTS; part++) {
  test(`настройки, часть ${part + 1} из ${PARTS}`, async ({ page }) => {
    allow(70);
    await page.goto('/app.html');
    const ids = await page.evaluate(async () => (await import('/tests/e2e/harness.ts' as string)).toolIds as string[]);
    await check(page, ids.filter((id) => !SLOW.includes(id)).filter((_, i) => i % PARTS === part));
  });
}

for (const ids of [['compress', 'deskew'], ['scan-effect', 'to-images'], ['colors', 'rasterize', 'to-pdf', 'office-to-pdf']]) {
  test(`настройки: ${ids.join(', ')}`, async ({ page }) => {
    allow(90);
    await page.goto('/app.html');
    await check(page, ids);
  });
}

for (const only of [['output'], ['turn', 'deskew', 'clean'], ['force', 'dpi']]) {
  test(`настройки распознавания: ${only.join(', ')}`, async ({ page }) => {
    allow(90);
    await page.goto('/app.html');
    await check(page, ['ocr'], only);
  });
}

test('настройки перевода', async ({ page }) => {
  allow(90);
  await packs(page);
  await page.goto('/app.html');
  await check(page, ['translate'], ['output', 'scans']);
});
