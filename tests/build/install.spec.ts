import { chromium, expect, test } from '@playwright/test';
import { LANGS } from '../../src/i18n/list';
import { host } from './static';

type Manifest = { icons: { src: string; sizes: string }[]; screenshots: { src: string; sizes: string }[]; shortcuts: { url: string }[] };

test('Chrome считает сайт программой: описание без ошибок, картинки на месте и нужного размера', { tag: '@chrome' }, async () => {
  const site = await host();
  // В гостевом окне Chrome ничего не ставит, поэтому открываем обычный профиль. Пустой путь — временная папка
  const context = await chromium.launchPersistentContext('', { channel: 'chrome' });
  const page = context.pages()[0]!;
  for (const [lang] of LANGS) {
    await page.goto(site.url);
    await page.evaluate((lang) => localStorage.setItem('listo.settings', JSON.stringify({ lang })), lang);
    await page.goto(`${site.url}app.html`);
    // Первый раз страница перезагружает себя, чтобы LibreOffice получил общую память. Спрашивать о ней раньше рано
    await expect.poll(() => page.evaluate(() => crossOriginIsolated).catch(() => false), { timeout: 15_000 }).toBe(true);
    const cdp = await context.newCDPSession(page);
    const { url, errors } = await cdp.send('Page.getAppManifest');
    expect(url).toContain(lang === 'en' ? '/manifest.webmanifest' : `/manifest.${lang}.webmanifest`);
    expect(errors).toEqual([]);
    expect(await cdp.send('Page.getInstallabilityErrors')).toEqual({ installabilityErrors: [] });
    const wrong = await page.evaluate(async (url) => {
      const m = await (await fetch(url)).json() as Manifest;
      const bad: string[] = [];
      for (const { src, sizes } of [...m.icons, ...m.screenshots]) {
        const img = new Image();
        img.src = new URL(src, url).href;
        await img.decode().catch(() => bad.push(`${src}: нет`));
        if (sizes !== 'any' && `${img.naturalWidth}x${img.naturalHeight}` !== sizes) bad.push(`${src}: ${img.naturalWidth}x${img.naturalHeight}, а сказано ${sizes}`);
      }
      return bad;
    }, url);
    expect(wrong).toEqual([]);
  }
  await context.close();
  await site.stop();
});
