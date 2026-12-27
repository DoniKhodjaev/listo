// Собрать ролики: npm run film [pc,phone,story,story-phone] [ru,en]. Сначала программу снимает по кадрам takes.mjs
// Сцены остаются в media/tmp: после правки одной хватит --part 45-57, остальные возьмутся готовыми
// Обложки, записи для Instagram и значок: node scripts/film/make.mjs stills [ru,en] [--only 03-mark,cover-pc]
// Посмотреть кадры, не собирая: node scripts/film/make.mjs pc ru --look 0.5,4.2,9 (или --look 24 — столько кадров поровну)
import { chromium } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const FPS = 60;
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? null : args.splice(i, 2)[1]; };
const [look, port, part, samples, only] = [flag('look'), flag('port') ?? 5196, flag('part'), flag('samples'), flag('only')?.split(',')];
const [films, langs] = [(args[0] ?? 'story,story-phone,pc,phone,stills').split(','), (args[1] ?? 'ru,en').split(',')];
const OUT = path.resolve('media');
const TMP = path.join(OUT, 'tmp');
const COLOR = 'colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv';

const server = await createServer({ cacheDir: 'node_modules/.vite-film', server: { port: +port, strictPort: false, hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const site = server.resolvedUrls.local[0];
const open = async (name, lang) => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--force-color-profile=srgb', '--hide-scrollbars'] });
  const page = await browser.newPage({ viewport: name.endsWith('phone') ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 } });
  page.on('pageerror', (e) => console.log('Ошибка на странице:', e.message));
  page.setDefaultTimeout(300_000);
  await page.goto(`${site}scripts/film/film.html?film=${name}&lang=${lang}&samples=${samples ?? (name === 'stills' ? 160 : 80)}`);
  await page.waitForSelector('html[data-ready]', { state: 'attached' });
  const cdp = await page.context().newCDPSession(page);
  return {
    page, long: await page.evaluate(() => window.film?.long),
    async frame(t, format = 'png') {
      await page.evaluate((x) => seek(x), t);
      return Buffer.from((await cdp.send('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality: 94 } : {}), optimizeForSpeed: true })).data, 'base64');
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
  for (const { name, size: [width, height] } of all) {
    const cover = name.startsWith('cover-');
    if (only && !only.includes(name)) continue;
    await f.page.setViewportSize({ width, height });
    await f.page.evaluate((x) => show(x), name);
    const file = cover ? path.join(OUT, `listo-${name.slice(6)}-${lang}.jpg`) : path.join(name === 'avatar' ? path.dirname(posts) : posts, `${name}.jpg`);
    await f.page.screenshot({ path: file, type: 'jpeg', quality: 94 });
    console.log(path.relative(process.cwd(), file));
  }
  await f.close();
}

async function film(name, lang) {
  const id = `listo-${name}-${lang}`;
  const began = Date.now();
  const box = path.join(TMP, id);
  if (look) {
    const f = await open(name, lang);
    const times = look.includes(',') || look.includes('.') ? look.split(',').map(Number) : Array.from({ length: +look }, (_, k) => ((k + 0.5) * f.long) / +look);
    mkdirSync(box, { recursive: true });
    for (const [k, t] of times.entries()) writeFileSync(path.join(box, `${String(k).padStart(3, '0')}.jpg`), await f.frame(t, 'jpeg'));
    await f.close();
    return console.log(`${id}: ${times.length} кадров в ${box}`);
  }
  mkdirSync(box, { recursive: true });
  const first = await open(name, lang);
  // Каждая сцена ложится в свой файл. Рисуют несколько окон сразу: кто закончил, берёт следующую
  const cuts = [...new Set((await first.page.evaluate(() => window.film.cuts)).map((t) => Math.round(t * FPS)))].sort((a, b) => a - b);
  const [a, b] = part ? part.split('-').map((t) => t * FPS) : [0, Infinity];
  const pieces = cuts.map((from, k) => ({ from, to: cuts[k + 1] ?? Math.round(first.long * FPS), file: path.join(box, `${String(k).padStart(2, '0')}.mp4`) }));
  const queue = pieces.filter((p) => (p.from < b && p.to > a) || !existsSync(p.file)).sort((p, q) => q.to - q.from - (p.to - p.from));
  const crew = Math.min(queue.length, name.startsWith('story') ? 3 : Math.max(2, Math.min(6, Math.floor(os.cpus().length / 2))));
  const done = path.join(OUT, `${id}.mp4`);
  const cover = await first.page.evaluate(() => window.film.cover);
  if (cover) writeFileSync(done.replace('.mp4', '.jpg'), await first.frame(cover, 'jpeg'));
  let wav;
  await Promise.all(Array.from({ length: Math.max(1, crew) }, async (_, k) => {
    const f = k ? await open(name, lang) : first;
    if (!k) wav = Buffer.from(await f.page.evaluate(() => sound()), 'base64');
    for (let p; (p = queue.shift());) {
      const raw = `${p.file}.part`;
      const enc = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png', '-r', String(FPS), '-i', '-',
        '-vf', `scale=out_color_matrix=bt709:out_range=tv:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p,setparams=${COLOR}`,
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-profile:v', 'high', '-level', '4.2', '-refs', '4', '-bf', '3', '-g', '120', '-flags', '+cgop', '-maxrate', '40M', '-bufsize', '50M', '-f', 'mp4', raw], { stdio: ['pipe', 'inherit', 'inherit'] });
      const end = new Promise((ok, no) => enc.on('close', (c) => (c ? no(new Error(`ffmpeg: ${c}`)) : ok())));
      for (let n = p.from; n < p.to; n++) if (!enc.stdin.write(await f.frame(n / FPS))) await new Promise((ok) => enc.stdin.once('drain', ok));
      enc.stdin.end();
      await end;
      // Недорисованный файл не должен сойти за готовый
      renameSync(raw, p.file);
      console.log(`${id}: ${p.from / FPS}–${p.to / FPS} с, прошло ${Math.round((Date.now() - began) / 1000)} с`);
    }
    await f.close();
  }));
  const list = path.join(box, 'list.txt');
  writeFileSync(list, pieces.map((p) => `file '${p.file.replaceAll('\\', '/')}'`).join('\n'));
  const track = path.join(box, 'sound.wav');
  writeFileSync(track, wav);
  // Громкость одинаковая у всех роликов, а самые громкие удары не хрипят
  const loud = Number(spawnSync('ffmpeg', ['-hide_banner', '-i', track, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/I:\s+(-[\d.]+) LUFS(?![\s\S]*I:\s+-)/)[1]);
  ff(['-f', 'concat', '-safe', '0', '-i', list, '-i', track, '-c:v', 'copy',
    '-af', `volume=${(-14.5 - loud).toFixed(2)}dB,alimiter=limit=0.84:attack=2:release=60:level=false`, '-ar', '48000', '-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart', done]);
  console.log(`${path.relative(process.cwd(), done)}: ${Math.round((Date.now() - began) / 1000)} с`);
}

try {
  for (const name of films) for (const lang of langs) await (name === 'stills' ? stills(lang) : film(name, lang));
} finally {
  await server.close();
}
