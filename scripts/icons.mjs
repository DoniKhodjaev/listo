// Иконки из public/favicon.svg: node scripts/icons.mjs
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const svg = readFileSync('public/favicon.svg', 'utf8');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();

/** Рисунок нужного размера: PNG и пиксели. full — фон до самых углов: телефон скруглит его сам */
const draw = (size, full = false, from = svg) => page.evaluate(async ({ svg, size }) => {
  const img = new Image();
  // Растр сразу в нужном размере, без размытого уменьшения
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('<svg ', `<svg width="${size}" height="${size}" `));
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, size, size);
  return { png: c.toDataURL('image/png').split(',')[1], rgba: [...g.getImageData(0, 0, size, size).data] };
}, { svg: full ? from.replace(/ rx="[\d.]+"/, '') : from, size });

const save = (file, bytes) => { writeFileSync(file, bytes); console.log(file, `${Math.round(bytes.length / 1024)} КБ`); };
save('public/icon-192.png', Buffer.from((await draw(192)).png, 'base64'));
save('public/icon-512.png', Buffer.from((await draw(512)).png, 'base64'));
// Телефон обрезает иконку кругом или скруглением. Буква занимает две трети стороны и в круг помещается
save('public/icon-maskable.png', Buffer.from((await draw(512, true)).png, 'base64'));
save('public/apple-touch-icon.png', Buffer.from((await draw(180, true)).png, 'base64'));

/** Кадр ICO без сжатия: его понимают и Проводник, и установщик */
function frame(size, rgba) {
  const maskRow = Math.ceil(size / 32) * 4;
  const b = Buffer.alloc(40 + size * size * 4 + maskRow * size);
  b.writeUInt32LE(40, 0);
  b.writeInt32LE(size, 4);
  b.writeInt32LE(size * 2, 8);
  b.writeUInt16LE(1, 12);
  b.writeUInt16LE(32, 14);
  b.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const from = ((size - 1 - y) * size + x) * 4;
    const to = 40 + (y * size + x) * 4;
    b[to] = rgba[from + 2]; b[to + 1] = rgba[from + 1]; b[to + 2] = rgba[from]; b[to + 3] = rgba[from + 3];
    if (!rgba[from + 3]) b[40 + size * size * 4 + y * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return b;
}
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const frames = [];
for (const s of sizes) {
  const d = await draw(s);
  frames.push(s === 256 ? Buffer.from(d.png, 'base64') : frame(s, d.rgba));
}
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let at = head.length;
sizes.forEach((s, i) => {
  const o = 6 + 16 * i;
  head[o] = head[o + 1] = s % 256;
  head.writeUInt16LE(1, o + 4);
  head.writeUInt16LE(32, o + 6);
  head.writeUInt32LE(frames[i].length, o + 8);
  head.writeUInt32LE(at, o + 12);
  at += frames[i].length;
});
mkdirSync('desktop', { recursive: true });
save('desktop/icon.ico', Buffer.concat([head, ...frames]));

/* Linux берёт значок готовым для каждого размера */
mkdirSync('desktop/icons', { recursive: true });
for (const s of [16, 24, 32, 48, 64, 128, 256, 512]) save(`desktop/icons/${s}x${s}.png`, Buffer.from((await draw(s)).png, 'base64'));

/* Microsoft Store: плитки меню «Пуск» и значки для панели задач. Последнее число: какую часть высоты занимает рисунок.
   Две последние формы нужны, чтобы Windows не подкладывала под значок свою плашку */
mkdirSync('desktop/store/assets', { recursive: true });
const inner = svg.trim().replace(/^<svg[^>]*>|<\/svg>$/g, '');
const tile = async (name, w, h, part) => {
  const d = await page.evaluate(async ({ inner, w, h, part }) => {
    const side = Math.round(h * part);
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${side}" height="${side}">${inner}</svg>`);
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    c.getContext('2d').drawImage(img, Math.round((w - side) / 2), Math.round((h - side) / 2), side, side);
    return c.toDataURL('image/png').split(',')[1];
  }, { inner, w, h, part });
  save(`desktop/store/assets/${name}.png`, Buffer.from(d, 'base64'));
};
for (const [name, w, h, part] of [['StoreLogo', 50, 50, 1], ['Square44x44Logo', 44, 44, 0.86], ['SmallTile', 71, 71, 0.62], ['Square150x150Logo', 150, 150, 0.46], ['Wide310x150Logo', 310, 150, 0.46], ['LargeTile', 310, 310, 0.34]])
  for (const scale of [1, 2, 4]) await tile(`${name}.scale-${scale * 100}`, w * scale, h * scale, part);
for (const s of [16, 24, 32, 48, 256]) for (const form of ['', '_altform-unplated', '_altform-lightunplated']) await tile(`Square44x44Logo.targetsize-${s}${form}`, s, s, 1);

/* В macOS у значков общая сетка: квадрат 824 точки посреди поля в 1024, со своим скруглением и мягкой тенью */
const shape = svg.trim().replace(/^<svg[^>]*>|<\/svg>$/g, '').replace(/ rx="[\d.]+"/, ' rx="7.2"');
const apple = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><g style="filter: drop-shadow(0 10px 10px rgb(0 0 0 / 0.3))"><g transform="translate(100 100) scale(25.75)">${shape}</g></g></svg>`;
const parts = [];
for (const [type, size] of [['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]]) {
  const png = Buffer.from((await draw(size, false, apple)).png, 'base64');
  const top = Buffer.alloc(8, type, 'latin1');
  top.writeUInt32BE(png.length + 8, 4);
  parts.push(top, png);
}
const icns = Buffer.concat([Buffer.alloc(8, 'icns', 'latin1'), ...parts]);
icns.writeUInt32BE(icns.length, 4);
save('desktop/icon.icns', icns);

/* Окно образа для macOS: слева программа, справа папка «Программы», между ними стрелка. Подписи под значками ставит Finder.
   Окно получается высотой с картинку, но часть высоты забирает заголовок: поэтому снизу запас в 28 точек. */
const font = readFileSync('public/fonts/ui/inter-latin.woff2').toString('base64');
const cyr = readFileSync('public/fonts/ui/inter-cyrillic.woff2').toString('base64');
const dmg = `<!doctype html><style>
  @font-face { font-family: Inter; font-weight: 100 900; src: url(data:font/woff2;base64,${font}); }
  @font-face { font-family: InterRu; font-weight: 100 900; src: url(data:font/woff2;base64,${cyr}); unicode-range: U+0400-04FF, U+2116; }
  * { margin: 0; box-sizing: border-box; }
  body { width: 640px; height: 448px; padding: 34px 44px 58px; display: grid; grid-template-rows: auto 1fr auto; background: #f5f5f7; color: #1d1d1f; font: 12px/1.45 InterRu, Inter; letter-spacing: -0.005em; }
  h1 { font-size: 19px; font-weight: 640; text-align: center; letter-spacing: -0.02em; line-height: 1.35; }
  h1 span { display: block; color: #6e6e73; }
  svg { position: absolute; left: 284px; top: 176px; }
  footer { display: grid; grid-template-columns: 292px 1fr; gap: 28px; color: #515154; }
</style><h1>Перетащите Listo в «Программы»<span>Drag Listo to Applications</span></h1><i></i>
<svg width="72" height="40" viewBox="0 0 72 40" fill="none" stroke="#0071e3" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h62M52 6l14 14-14 14"/></svg>
<footer>
  <p>В первый раз macOS не даст открыть Listo. Нажмите «Готово», зайдите в «Системные настройки», раздел «Конфиденциальность и безопасность», и нажмите «Все равно открыть».</p>
  <p>The first time, macOS won’t let you open Listo. Click Done, go to System Settings, Privacy & Security, and click Open&nbsp;Anyway.</p>
</footer>`;
for (const scale of [1, 2]) {
  const p = await browser.newPage({ viewport: { width: 640, height: 448 }, deviceScaleFactor: scale });
  await p.setContent(dmg);
  await p.evaluate(() => document.fonts.ready);
  save(`desktop/dmg${scale === 2 ? '@2x' : ''}.png`, await p.screenshot());
  await p.close();
}
await browser.close();
