// Собрать ролики: npm run film [pc,phone] [ru,en]. Сначала программу снимает по кадрам takes.mjs
// Обложки, записи для Instagram и значок: node scripts/film/make.mjs stills [ru,en] [--only one,sign]
// Посмотреть кадры, не собирая: node scripts/film/make.mjs pc ru --look 0.5,4.2,9 (или --look 24 — столько кадров поровну)
import { chromium } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const FPS = 60;
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? null : args.splice(i, 2)[1]; };
const [look, port, part, only] = [flag('look'), flag('port') ?? 5196, flag('part'), flag('only')?.split(',')];
const [films, langs] = [(args[0] ?? 'pc,phone,stills').split(','), (args[1] ?? 'ru,en').split(',')];
const OUT = path.resolve('media');
const TMP = path.join(OUT, 'tmp');

const server = await createServer({ cacheDir: 'node_modules/.vite-film', server: { port: +port, strictPort: false, hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const site = server.resolvedUrls.local[0];
const open = async (name, lang) => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--force-color-profile=srgb', '--hide-scrollbars'] });
  const page = await browser.newPage({ viewport: name === 'phone' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 } });
  page.on('pageerror', (e) => console.log('Ошибка на странице:', e.message));
  page.setDefaultTimeout(90_000);
  await page.goto(`${site}scripts/film/film.html?film=${name}&lang=${lang}`);
  await page.waitForSelector('html[data-ready]', { state: 'attached' });
  const cdp = await page.context().newCDPSession(page);
  return {
    page, long: await page.evaluate(() => window.film?.long),
    async frame(t, format = 'png') {
      await page.evaluate((x) => seek(x), t);
      return Buffer.from((await cdp.send('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality: 90 } : {}), optimizeForSpeed: true })).data, 'base64');
    },
    close: () => browser.close(),
  };
};
const ff = (list, input) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...list], { input, stdio: ['pipe', 'inherit', 'inherit'] }); if (r.status) throw new Error(`ffmpeg: ${r.status}`); };

/** Картинки: обложки рядом с роликами, остальное в папке для Instagram */
async function stills(lang) {
  const f = await open('stills', lang);
  const all = await f.page.evaluate(() => stills);
  const posts = path.join(OUT, 'instagram', lang);
  mkdirSync(posts, { recursive: true });
  let n = 0;
  for (const { name, size: [width, height] } of all) {
    const cover = name.startsWith('cover-');
    const number = cover || name === 'avatar' ? '' : `${++n}-`;
    if (only && !only.includes(name)) continue;
    await f.page.setViewportSize({ width, height });
    await f.page.evaluate((x) => show(x), name);
    const file = cover ? path.join(OUT, `listo-${name.slice(6)}-${lang}.jpg`) : path.join(name === 'avatar' ? path.dirname(posts) : posts, `${number}${name}.jpg`);
    await f.page.screenshot({ path: file, type: 'jpeg', quality: 94 });
    console.log(path.relative(process.cwd(), file));
  }
  await f.close();
}

async function film(name, lang) {
  const id = `listo-${name}-${lang}`;
  const began = Date.now();
  if (look) {
    const f = await open(name, lang);
    const times = look.includes(',') || look.includes('.') ? look.split(',').map(Number) : Array.from({ length: +look }, (_, k) => ((k + 0.5) * f.long) / +look);
    mkdirSync(path.join(TMP, id), { recursive: true });
    for (const [k, t] of times.entries()) writeFileSync(path.join(TMP, id, `${String(k).padStart(3, '0')}.jpg`), await f.frame(t, 'jpeg'));
    await f.close();
    return console.log(`${id}: ${times.length} кадров в ${path.join(TMP, id)}`);
  }
  mkdirSync(TMP, { recursive: true });
  // Ролик рисуют несколько окон сразу, каждое свой кусок
  const crew = Math.max(2, Math.min(6, Math.floor(os.cpus().length / 2)));
  const [a, b] = part ? part.split('-').map(Number) : [0, 0];
  const pieces = await Promise.all(Array.from({ length: crew }, async (_, k) => {
    const f = await open(name, lang);
    const [first, last] = [Math.round(a * FPS), Math.round((b || f.long) * FPS)];
    const [from, to] = [k, k + 1].map((n) => first + Math.round(((last - first) * n) / crew));
    const file = path.join(TMP, `${id}-${k}.mkv`);
    const enc = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png', '-r', String(FPS), '-i', '-', '-c:v', 'libx264rgb', '-qp', '0', '-preset', 'ultrafast', file], { stdio: ['pipe', 'inherit', 'inherit'] });
    const end = new Promise((ok, no) => enc.on('close', (c) => (c ? no(new Error(`ffmpeg: ${c}`)) : ok())));
    for (let n = from; n < to; n++) if (!enc.stdin.write(await f.frame(n / FPS))) await new Promise((ok) => enc.stdin.once('drain', ok));
    enc.stdin.end();
    await end;
    const wav = k ? null : Buffer.from(await f.page.evaluate(() => sound()), 'base64');
    await f.close();
    return { file, wav };
  }));
  const list = path.join(TMP, `${id}.txt`);
  writeFileSync(list, pieces.map((p) => `file '${p.file.replaceAll('\\', '/')}'`).join('\n'));
  const wav = path.join(TMP, `${id}.wav`);
  writeFileSync(wav, pieces[0].wav);
  const done = path.join(OUT, `${id}.mp4`);
  // Громкость одинаковая у всех роликов, а самые громкие удары не хрипят
  const loud = Number(spawnSync('ffmpeg', ['-hide_banner', '-i', wav, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/I:\s+(-[\d.]+) LUFS(?![\s\S]*I:\s+-)/)[1]);
  const color = 'colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv';
  ff(['-f', 'concat', '-safe', '0', '-i', list, ...(part ? ['-ss', String(a)] : []), '-i', wav,
    '-vf', `scale=out_color_matrix=bt709:out_range=tv:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p,setparams=${color}`,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-profile:v', 'high', '-level', '4.2', '-refs', '4', '-bf', '3', '-g', '120', '-maxrate', '40M', '-bufsize', '50M',
    '-af', `volume=${(-14.5 - loud).toFixed(2)}dB,alimiter=limit=0.84:attack=2:release=60:level=false`, '-ar', '48000', '-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart', done]);
  for (const p of pieces) rmSync(p.file);
  console.log(`${path.relative(process.cwd(), done)}: ${Math.round((Date.now() - began) / 1000)} с`);
}

try {
  for (const name of films) for (const lang of langs) await (name === 'stills' ? stills(lang) : film(name, lang));
} finally {
  await server.close();
}
