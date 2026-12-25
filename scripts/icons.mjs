// Иконки из public/favicon.svg: node scripts/icons.mjs
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const svg = readFileSync('public/favicon.svg', 'utf8');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();

/** Рисунок нужного размера: PNG и пиксели. full — фон до самых углов: телефон скруглит его сам */
const draw = (size, full = false) => page.evaluate(async ({ svg, size }) => {
  const img = new Image();
  // Растр сразу в нужном размере, без размытого уменьшения
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('<svg ', `<svg width="${size}" height="${size}" `));
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, size, size);
  return { png: c.toDataURL('image/png').split(',')[1], rgba: [...g.getImageData(0, 0, size, size).data] };
}, { svg: full ? svg.replace(/ rx="[\d.]+"/, '') : svg, size });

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
await browser.close();
