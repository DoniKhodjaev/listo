// Что происходит в кадре. Каждая сцена играется настоящей мышью в настоящей программе.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ease, openStage, Take } from './stage.mjs';

const ready = (page, n = 1) => page.waitForFunction((k) => document.querySelectorAll('.page canvas[data-ready]').length >= k, n);
const press = async (take, name, seconds, bend = 14, within = '') => {
  const [x, y] = await take.page.evaluate(([a, b]) => S.button(a, b), [name, within]);
  await take.move(x, y, seconds, ease.hand, bend);
  await take.hold(0.08);
  await take.click();
};
/** Провести по словам: по каждой строке рука идёт, как при чтении */
const sweep = async (take, rows, perSecond = 420) => {
  const [first] = rows;
  await take.move(first.x + 1, first.y + first.h * 0.55, 0.55, ease.hand, 18);
  await take.hold(0.08);
  await take.down();
  for (const [k, r] of rows.entries()) {
    if (k) await take.move(r.x + 2, r.y + r.h * 0.55, 0.22, ease.hand);
    await take.move(r.x + r.w - 1, r.y + r.h * 0.6, Math.max(0.35, r.w / perSecond), ease.hand, 2);
  }
  await take.hold(0.1);
  await take.up();
};

const middle = (r, fx = 0.5, fy = 0.5) => [r.x + r.w * fx, r.y + r.h * fy];
const at = (page, selector, n = 0) => page.evaluate(([a, b]) => S.rect(a, b), [selector, n]);

export const TAKES = {
  /** Просмотр: маркер, второй цвет, заметка */
  async marker(stage, lang, dir) {
    const page = await stage.app({ lang });
    const id = await page.evaluate(() => S.reader());
    await ready(page);
    const { reading, second: heading } = await page.evaluate(() => S.words());
    await page.evaluate(([a, b]) => S.scrollTo(a, b, 72), [id, heading]);
    await page.waitForTimeout(700);
    const [one, two] = Object.keys(reading.marks);
    const rows = (text) => page.evaluate(([a, b]) => S.onScreen(a, b), [id, text]).then((r) => r.rows);
    const take = await Take.start(page, dir, [690, 560]);
    await take.hold(0.3);
    await press(take, 'Маркер', 0.6);
    take.mark('tool');
    await take.hold(0.12);
    await sweep(take, await rows(one));
    take.mark('first');
    await take.hold(0.15);
    await take.move(...middle(await at(page, '.palette .swatch', 3)), 0.5, ease.hand, 16);
    await take.hold(0.06);
    await take.click();
    take.mark('pink');
    await sweep(take, await rows(two));
    take.mark('second');
    await take.hold(0.2);
    await take.click();
    await take.hold(0.35);
    take.mark('card');
    await take.move(...middle(await at(page, '.nc textarea'), 0.3), 0.4, ease.hand, 8);
    await take.click();
    await take.hold(0.1);
    await take.type(reading.talk[0], 26);
    take.mark('typed');
    await take.hold(1);
    take.save();
    await page.context().close();
  },

  /** Подпись ложится на строку, печать на «М.П.» */
  async sign(stage, lang, dir) {
    const page = await stage.app({ lang });
    const id = await page.evaluate(() => S.editor(1));
    await ready(page);
    await page.waitForTimeout(700);
    const { seal, names } = await page.evaluate(() => S.words());
    const line = (await page.evaluate(([a, b]) => S.onScreen(a, `/ ${b}`), [id, names[0]])).rows[0];
    const place = (await page.evaluate(([a, b]) => S.onScreen(a, b), [id, seal])).rows[0];
    const take = await Take.start(page, dir, [560, 620]);
    await take.hold(0.25);
    await press(take, 'Подпись', 0.6, 20, '.ed-tools');
    take.mark('tool');
    await take.hold(0.3);
    await take.move(...middle(await at(page, '.assets .asset', 0)), 0.7, ease.hand, 26);
    await take.hold(0.08);
    await take.click();
    take.mark('picked');
    await take.move(line.x - 52, line.y - 12, 0.95, ease.hand, 30);
    await take.hold(0.12);
    await take.click();
    take.mark('signed');
    await take.hold(0.35);
    await press(take, 'Печать', 0.75, 24, '.ed-tools');
    await take.hold(0.25);
    await take.move(...middle(await at(page, '.assets .asset', 0)), 0.65, ease.hand, 26);
    await take.hold(0.08);
    await take.click();
    take.mark('stamp');
    await take.move(place.x + 112, place.y + 14, 0.95, ease.hand, 30);
    await take.hold(0.14);
    await take.click();
    take.mark('stamped');
    await take.hold(0.3);
    await take.move(place.x + 420, place.y + 130, 0.7, ease.hand, 20);
    await take.click();
    await take.hold(0.9);
    take.save();
    await page.context().close();
  },

  /** Слово внутри PDF переписывается */
  async edit(stage, lang, dir) {
    const page = await stage.app({ lang });
    const id = await page.evaluate(() => S.editor(0));
    await ready(page);
    const { second: heading } = await page.evaluate(() => S.words());
    await page.evaluate(([a, b]) => S.scrollTo(a, b, 60), [id, heading]);
    await page.waitForTimeout(700);
    const [from, to] = lang === 'ru' ? ['десяти', 'пяти'] : ['ten', 'five'];
    const word = (await page.evaluate(([a, b]) => S.onScreen(a, b), [id, from])).rows[0];
    const take = await Take.start(page, dir, [620, 640]);
    await take.hold(0.25);
    await press(take, 'Править', 0.6, 20, '.ed-tools');
    take.mark('tool');
    await take.hold(0.25);
    await take.move(...middle(word), 0.7, ease.hand, 20);
    await take.hold(0.1);
    await take.click();
    await take.hold(0.35);
    take.mark('open');
    await page.mouse.dblclick(...middle(word));
    await take.hold(0.35);
    const space = await page.evaluate(() => { const a = document.activeElement; return a.value !== undefined && a.value.slice(a.selectionStart, a.selectionEnd).endsWith(' '); });
    await take.type(to + (space ? ' ' : ''), 9);
    take.mark('typed');
    await take.hold(0.35);
    await take.move(word.x + 60, word.y + 250, 0.6, ease.hand, 16);
    await take.click();
    await take.hold(1);
    take.save();
    await page.context().close();
  },

  /** Листы разных документов: один переезжает к другому, потом всё складывается вместе */
  async pages(stage, lang, dir) {
    const page = await stage.app({ lang });
    await page.evaluate(() => S.everything());
    await page.evaluate(() => { location.hash = '/pages'; });
    await page.waitForFunction(() => document.querySelectorAll('canvas[data-ready]').length >= 8);
    await page.waitForTimeout(700);
    const take = await Take.start(page, dir, [560, 700]);
    await take.hold(0.25);
    await take.move(...middle(await at(page, '.stackrow:nth-of-type(2) .leaf .sheet, .stackrow ~ .stackrow .leaf .sheet', 0), 0.55, 0.4), 0.6, ease.hand, 16);
    await take.hold(0.08);
    await take.down();
    const [a, b] = [await at(page, '.stackrow .leaf .sheet', 0), await at(page, '.stackrow .leaf .sheet', 1)];
    await take.move((a.x + a.w + b.x) / 2 + 6, a.y + a.h * 0.55, 0.95, ease.hand, 26);
    await take.hold(0.2);
    await take.up();
    take.mark('dropped');
    await take.hold(0.5);
    await press(take, 'Сложить в один', 0.85, 30);
    await take.settle(() => { const all = [...document.querySelectorAll('.leaf canvas')]; return all.length >= 9 && all.every((c) => c.dataset.ready !== undefined); });
    take.mark('merged');
    await take.hold(1.4);
    take.save();
    await page.context().close();
  },

  /** Все инструменты: прокрутка от первого до последнего */
  async tools(stage, lang, dir) {
    const page = await stage.app({ lang });
    // Стол пуст: тогда доступны все инструменты и ни один не бледнеет
    await page.waitForTimeout(900);
    // Рука лежит на полях: иначе строки мигают под ней при прокрутке
    const take = await Take.start(page, dir, [1262, 470]);
    await take.hold(0.6);
    const far = await page.evaluate(() => document.body.scrollHeight - document.body.clientHeight);
    take.mark('go');
    await take.scroll('body', far, 3.2);
    take.mark('end');
    await take.hold(0.8);
    take.save({ far });
    await page.context().close();
  },

  /** Тёмная тема: три скана худеют */
  async compress(stage, lang, dir) {
    const page = await stage.app({ lang, theme: 'dark' });
    await page.evaluate(() => S.scans());
    await page.evaluate(() => { location.hash = '/t/compress'; });
    await page.waitForTimeout(1800);
    const take = await Take.start(page, dir, [700, 560]);
    await take.hold(0.3);
    await take.move(...middle(await at(page, '.btn.main', (await page.locator('.btn.main').count()) - 1)), 0.7, ease.hand, 22);
    await take.hold(0.1);
    await take.click();
    take.mark('run');
    // Пока миниатюры рисуются, съёмка стоит: на занятом компьютере они появляются позже
    await take.settle(() => document.querySelector('.results h2') && !document.querySelector('.results .spin'));
    await page.waitForTimeout(500);
    take.mark('done');
    await take.hold(1.6);
    take.save();
    await page.context().close();
  },

  /** То же сжатие, но у окна отнята сеть: программа о ней и не вспоминает */
  async offline(stage, lang, dir) {
    const page = await stage.app({ lang, theme: 'dark' });
    await page.evaluate(() => S.scans());
    const go = async () => { await page.evaluate(() => { location.hash = '/t/compress'; }); await page.waitForTimeout(1500); };
    const run = async () => middle(await at(page, '.btn.main', (await page.locator('.btn.main').count()) - 1));
    // Программа на компьютере лежит целиком, а здесь её части приезжают по мере надобности: один прогон, и все на месте
    await go();
    await page.mouse.click(...(await run()));
    await page.waitForFunction(() => document.querySelector('.results h2') && !document.querySelector('.results .spin'));
    await page.mouse.click(...(await page.evaluate(() => S.button('Изменить настройки'))));
    await page.waitForFunction(() => !document.querySelector('.results h2'));
    await page.waitForTimeout(600);
    await page.context().setOffline(true);
    if (await page.evaluate(() => fetch(location.href).then(() => true, () => false))) throw new Error('Сеть не отключилась');
    const take = await Take.start(page, dir, [700, 560]);
    await take.hold(0.2);
    await take.move(...(await run()), 0.6, ease.hand, 22);
    await take.hold(0.08);
    await take.click();
    take.mark('run');
    await take.settle(() => document.querySelector('.results h2') && !document.querySelector('.results .spin'));
    await page.waitForTimeout(500);
    take.mark('done');
    await take.hold(1.4);
    take.save({ online: await page.evaluate(() => navigator.onLine) });
    await page.context().close();
  },

  /** Картинки для ролика: скан, то, что Listo из него прочитал, и печать */
  async art(stage, lang, dir) {
    const page = await stage.app({ lang });
    const raw = await page.evaluate(() => S.rawScan(3.4));
    const { webp, ...rest } = await page.evaluate(() => S.recognized(3.4));
    const seal = await page.evaluate(() => S.sealPicture());
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/raw.webp`, Buffer.from(raw, 'base64'));
    writeFileSync(`${dir}/clean.webp`, Buffer.from(webp, 'base64'));
    writeFileSync(`${dir}/seal.png`, Buffer.from(seal, 'base64'));
    writeFileSync(`${dir}/words.json`, JSON.stringify(rest));
    console.log(`${dir}: слов ${rest.words.length}`);
    await page.context().close();
  },

  /** Реквизит длинного ролика */
  async paper(stage, lang, dir) {
    const page = await stage.app({ lang });
    const { page: deed, photo, leaves, ...rest } = await page.evaluate(() => S.paper());
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/page.png`, Buffer.from(deed, 'base64'));
    writeFileSync(`${dir}/photo.jpg`, Buffer.from(photo, 'base64'));
    writeFileSync(`${dir}/leaves.webp`, Buffer.from(leaves, 'base64'));
    writeFileSync(`${dir}/words.json`, JSON.stringify(rest));
    console.log(`${dir}: слов ${rest.words.length}`);
    await page.context().close();
  },

  /** Английский договор на разных языках: словари программа скачивает сама, как у любого человека */
  async tongues(stage, lang, dir) {
    mkdirSync(dir, { recursive: true });
    const page = await stage.app({ lang });
    for (const to of (process.env.TO ?? 'es,fr,de,it,pl,uk,tr,pt').split(',')) {
      if (existsSync(`${dir}/${to}.png`)) continue;
      for (let tries = 3; ; ) {
        try {
          writeFileSync(`${dir}/${to}.png`, Buffer.from(await page.evaluate((x) => S.tongue(x), to), 'base64'));
          break;
        } catch (e) {
          // Большой словарь на занятом канале может не дойти с первого раза
          if (!--tries) throw e;
        }
      }
      console.log(`${dir}/${to}.png`);
    }
    await page.context().close();
  },

  /** Договор длинного ролика на другом языке. Словари лежат в node_modules, из сети ничего не скачивается */
  async tongue(stage, lang, dir) {
    const page = await stage.app({ lang });
    await page.route('https://cdn.jsdelivr.net/npm/@langle/**', (route) => {
      const [, name, file] = /@langle\/(mt-[a-z]+-[a-z]+)@[\d.]+\/(.+)$/.exec(route.request().url());
      return route.fulfill({ body: readFileSync(`node_modules/@langle/${name}/${file}`), headers: { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' } });
    });
    const png = await page.evaluate(() => S.tongue());
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/page.png`, Buffer.from(png, 'base64'));
    console.log(`${dir}: готово`);
    await page.context().close();
  },

  /* ---------- Телефон ---------- */

  /** Двумя пальцами ближе, потом маркером по строке */
  async 'phone-read'(stage, lang, dir) {
    const page = await stage.app({ lang, ...PHONE });
    const id = await page.evaluate(() => S.reader());
    await ready(page);
    await page.waitForTimeout(700);
    const { reading } = await page.evaluate(() => S.words());
    const [one] = Object.keys(reading.marks);
    const rows = () => page.evaluate(([a, b]) => S.onScreen(a, b), [id, one]).then((r) => r.rows);
    const take = await Take.start(page, dir, [200, 640], { finger: true });
    await take.hold(0.35);
    const [r] = await rows();
    // Щипок вокруг нужной строки: она остаётся под пальцами
    const [cx, cy] = [r.x + r.w / 2, r.y + 4];
    const [near, far, times] = [52, 52 * 1.9, 50];
    // Пальцы заодно сдвигают строку на середину экрана
    const spread = (t) => {
      const [x, y, k] = [cx + (195 - cx) * t, cy + (330 - cy) * t, near + (far - near) * t];
      return [[x - k * 0.72, y + k * 0.7], [x + k * 0.72, y - k * 0.7]];
    };
    take.at = spread(0)[0];
    take.held = true;
    await take.hand('down', spread(0)[1]);
    for (let k = 0; k <= times; k++) {
      const [a, b] = spread(ease.hand(k / times));
      take.at = a;
      await take.hand('move', b);
      take.second = b;
      await take.frame();
    }
    take.second = null;
    await take.up();
    take.mark('near');
    await take.settle(() => new Promise((ok) => ok([...document.querySelectorAll('.page canvas')].every((c) => c.dataset.ready !== undefined))));
    await take.hold(0.3);
    await press(take, 'Маркер', 0.55, 10);
    take.mark('tool');
    await take.hold(0.2);
    await sweep(take, await rows(), 330);
    take.mark('marked');
    await take.hold(1);
    take.save();
    await page.context().close();
  },

  /** Подпись пальцем: окно, росчерк, место на листе. Следом печать */
  async 'phone-sign'(stage, lang, dir) {
    const page = await stage.app({ lang, ...PHONE });
    const id = await page.evaluate(() => S.phoneEditor());
    await ready(page);
    await page.waitForTimeout(900);
    const { seal, names, strokes } = await page.evaluate(() => S.words());
    const line = (await page.evaluate(([a, b]) => S.onScreen(a, `/ ${b}`), [id, names[0]])).rows[0];
    const take = await Take.start(page, dir, [300, 600], { finger: true });
    await take.hold(0.3);
    await press(take, 'Подпись', 0.5, 10, '.ed-tools');
    take.mark('tool');
    await take.hold(0.35);
    await press(take, 'Создать подпись', 0.45, 10);
    await take.hold(0.45);
    take.mark('pad');
    const pad = await at(page, '.pad svg');
    // Росчерк вписан в поле и стоит на строке
    const all = strokes.flat();
    const [left, right, top, bottom] = [0, 0, 1, 1].map((c, i) => Math[i % 2 ? 'max' : 'min'](...all.map((p) => p[c])));
    const k = Math.min((pad.w * 0.72) / (right - left), (pad.h * 0.72) / (bottom - top));
    const [ox, oy] = [pad.x + (pad.w - (right - left) * k) / 2 - left * k, pad.y + pad.h * 0.86 - bottom * k];
    for (const s of strokes) {
      await take.move(ox + s[0][0] * k, oy + s[0][1] * k, 0.22, ease.hand);
      await take.down();
      for (const [n, [x, y]] of s.entries()) {
        take.at = [ox + x * k, oy + y * k];
        await take.hand('move');
        // Живая рука пишет быстро: снимаем каждую вторую точку
        if (n % 2 || n === s.length - 1) await take.frame();
      }
      await take.up();
    }
    take.mark('drawn');
    await take.hold(0.3);
    await press(take, 'Сохранить подпись', 0.5, 12);
    await take.settle(() => !document.querySelector('dialog[open]'));
    take.mark('saved');
    await take.hold(0.35);
    await take.move(line.x - 26, line.y - 6, 0.55, ease.hand, 12);
    await take.click();
    take.mark('signed');
    await take.hold(0.5);
    await press(take, 'Печать', 0.6, 14, '.ed-tools');
    await take.hold(0.35);
    await take.move(...middle(await at(page, '.assets .asset', 0)), 0.45, ease.hand, 12);
    await take.click();
    take.mark('stamp');
    await take.hold(0.35);
    const place = (await page.evaluate(([a, b]) => S.onScreen(a, b), [id, seal])).rows[0];
    await take.move(place.x + 46, place.y + 4, 0.55, ease.hand, 12);
    await take.click();
    take.mark('stamped');
    await take.hold(0.45);
    // Коснуться пустого места: рамка уходит, остаётся подписанный лист
    await take.move(place.x + 250, place.y - 92, 0.5, ease.hand, 12);
    await take.click();
    await take.hold(0.9);
    take.save();
    await page.context().close();
  },
};

const PHONE = { phone: true, size: [390, 780], scale: 3 };

const [what, langs] = [process.argv[2]?.split(',') ?? Object.keys(TAKES), (process.argv[3] ?? 'ru,en').split(',')];
const stage = await openStage({ port: +(process.env.PORT ?? 5198) });
try {
  const jobs = what.flatMap((name) => langs.map((lang) => () => TAKES[name](stage, lang, `media/takes/${name}-${lang}`).catch((e) => { console.log(`${name}-${lang}:`, e.message.slice(0, 400)); process.exitCode = 1; })));
  // Четыре сцены сразу: каждая в своём браузере, чтобы не ждать друг друга
  await Promise.all(Array.from({ length: 4 }, async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await job(); }));
} finally {
  await stage.close();
}
