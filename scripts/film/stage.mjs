// Площадка для съёмки: настоящий Listo в Chrome, где время идёт по кадрам, а не по часам.
// Каждый кадр ролика — отдельный снимок окна, поэтому движение ровное, как бы долго кадр ни рисовался.
import { chromium } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

export const FPS = 60;
const ARGS = ['--force-color-profile=srgb', '--hide-scrollbars'];
const LOCALE = { en: 'en-US', ru: 'ru-RU' };
export const ease = {
  /** Рука ведёт мышь: разгоняется и плавно останавливается */
  hand: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  even: (t) => t,
  out: (t) => 1 - (1 - t) ** 3,
};

/** Анимации страницы стоят, пока их не подвинут на кадр. Возвращает, сколько ещё движется. */
const tick = (ms) => {
  const seen = (window.stepped ??= new WeakSet());
  let live = 0;
  for (const a of document.getAnimations()) {
    if (a.timeline !== document.timeline || !a.effect) continue;
    const end = a.effect.getComputedTiming().endTime;
    if (!seen.has(a)) { seen.add(a); a.pause(); a.currentTime = 0; }
    a.currentTime = Math.min(Number(a.currentTime) + ms, end === Infinity ? Number(a.currentTime) + ms : end);
    if (Number(a.currentTime) >= end) a.finish();
    else live++;
  }
  return live;
};

export async function openStage({ port = 5198 } = {}) {
  const server = await createServer({ cacheDir: 'node_modules/.vite-film', server: { port, strictPort: false, hmr: false, watch: null }, logLevel: 'error' });
  await server.listen();
  const site = server.resolvedUrls.local[0];
  const browser = await chromium.launch({ channel: 'chrome', args: ARGS });
  // Первый заход собирает зависимости и перезагружает страницу: пусть это случится до съёмки
  const page = await browser.newPage();
  for (let calm = 0; calm < 2;) {
    await page.goto(`${site}app.html`);
    calm = await page.evaluate(async () => { await import('/scripts/film/scenes.ts'); await new Promise((r) => setTimeout(r, 1500)); return true; }).then(() => calm + 1, () => 0);
  }
  await page.close();
  const more = [];
  return {
    site,
    async app({ size = [1280, 800], scale = 2.5, theme = 'light', lang = 'ru', phone = false } = {}) {
      const own = await chromium.launch({ channel: 'chrome', args: ARGS });
      more.push(own);
      const context = await own.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: scale, colorScheme: theme, isMobile: phone, hasTouch: phone, locale: LOCALE[lang] });
      const page = await context.newPage();
      page.setDefaultTimeout(60_000);
      // Таймеры программы тоже пойдут по кадрам: до съёмки часы обычные, Take их останавливает
      await page.clock.install();
      page.on('pageerror', (e) => console.log('Ошибка на странице:', e.message));
      await page.goto(`${site}app.html`);
      await page.evaluate(async () => { window.S = await import('/scripts/film/scenes.ts'); await document.fonts.ready; });
      await page.addStyleTag({ content: '.tip, .toasts { display: none !important; }' });
      return page;
    },
    async close() { await Promise.all([browser, ...more].map((b) => b.close())); await server.close(); },
  };
}

/** Одна сцена: кадры, путь указателя и отметки, к которым ролик привязывает камеру и звук */
export class Take {
  static async start(page, dir, at, { finger = false } = {}) {
    const take = new Take(page, dir);
    take.cdp = await page.context().newCDPSession(page);
    take.scale = await page.evaluate(() => devicePixelRatio);
    take.finger = finger;
    if (at) { take.at = at; if (!finger) await page.mouse.move(...at); }
    // Останавливаем часы чуть впереди: на занятом компьютере «сейчас» успевает стать прошлым
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 2000));
    for (let k = 0; k < 30; k++) await take.step();
    return take;
  }
  constructor(page, dir) {
    this.page = page;
    this.ms = 0;
    this.dir = path.resolve(dir);
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(this.dir, { recursive: true });
    this.at = [640, 400];
    this.held = false;
    this.frames = [];
    this.marks = {};
    this.shots = 0;
  }
  mark(name) { this.marks[name] = this.frames.length; }
  /** Время программы идёт вперёд на один кадр: таймеры, потом анимации */
  async step() {
    this.ms += 1000 / FPS;
    const whole = Math.floor(this.ms);
    this.ms -= whole;
    await this.page.clock.runFor(whole);
    return this.page.evaluate(tick, 1000 / FPS);
  }
  /** Дождаться, пока программа дорисует, не снимая это: в ролике ждать нечего */
  async settle(check, arg) { for (let k = 0; k < 300 && !(await this.page.evaluate(check, arg)); k++) await this.step(); }
  async look(scale, quality) {
    const { width, height } = this.page.viewportSize();
    return (await this.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality, optimizeForSpeed: true, clip: { x: 0, y: 0, width, height, scale } })).data;
  }
  async frame() {
    await this.step();
    // Мелкий снимок делается быстро: если он тот же, что и прошлый, крупный не нужен
    const small = await this.look(1, 80);
    if (small !== this.last) {
      writeFileSync(path.join(this.dir, `${String(this.shots).padStart(4, '0')}.jpg`), Buffer.from(await this.look(this.scale, 93), 'base64'));
      this.shots++;
      this.last = small;
    }
    this.frames.push([this.shots - 1, Math.round(this.at[0] * 10) / 10, Math.round(this.at[1] * 10) / 10, this.held ? 1 : 0]);
  }
  async hold(seconds) { for (let k = 0; k < Math.round(seconds * FPS); k++) await this.frame(); }
  /** Мышь на компьютере, палец на телефоне. Второй палец нужен, чтобы приблизить лист */
  async hand(what, second) {
    if (!this.finger) return what === 'move' ? this.page.mouse.move(...this.at) : this.page.mouse[what]();
    if (what === 'move' && !this.held) return;
    const points = [this.at, ...(second ? [second] : [])].map(([x, y], id) => ({ x, y, id, radiusX: 9, radiusY: 9, force: 0.6 }));
    await this.cdp.send('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[what], touchPoints: what === 'up' ? [] : points });
  }
  async move(x, y, seconds, curve = ease.hand, bend = 0) {
    const [x0, y0] = this.at;
    const n = Math.max(1, Math.round(seconds * FPS));
    for (let k = 1; k <= n; k++) {
      const t = curve(k / n);
      // Рука не ходит по линейке: путь слегка выгнут
      const off = Math.sin(Math.PI * t) * bend;
      const [dx, dy] = [x - x0, y - y0];
      const len = Math.hypot(dx, dy) || 1;
      this.at = [x0 + dx * t - (dy / len) * off, y0 + dy * t + (dx / len) * off];
      await this.hand('move');
      await this.frame();
    }
  }
  async down() { this.held = true; await this.hand('down'); await this.frame(); }
  async up() { await this.hand('up'); this.held = false; await this.frame(); }
  async click(seconds = 0.07) { await this.down(); await this.hold(seconds); await this.up(); }
  async type(text, perSecond = 16) {
    let k = 0;
    for (const c of text) {
      await this.page.keyboard.type(c);
      // Пальцы бьют неровно, но всегда одинаково от съёмки к съёмке
      const gap = Math.round((FPS / perSecond) * (0.75 + 0.5 * Math.abs(Math.sin(++k * 12.9898))));
      for (let n = 0; n < gap; n++) await this.frame();
    }
  }
  /** Прокрутка: сколько точек за сколько секунд. Крутим сам блок, а не колесо: у колеса своё время */
  async scroll(selector, dy, seconds, curve = ease.hand) {
    const from = await this.page.evaluate((q) => document.querySelector(q).scrollTop, selector);
    const n = Math.round(seconds * FPS);
    for (let k = 1; k <= n; k++) {
      await this.page.evaluate(([q, y]) => { document.querySelector(q).scrollTop = y; }, [selector, from + dy * curve(k / n)]);
      await this.frame();
    }
  }
  save(extra = {}) {
    const { width, height } = this.page.viewportSize();
    writeFileSync(path.join(this.dir, 'take.json'), JSON.stringify({ size: [width, height], frames: this.frames, marks: this.marks, ...extra }));
    console.log(`${path.relative(process.cwd(), this.dir)}: ${this.frames.length} кадров, снимков ${this.shots}`);
  }
}
