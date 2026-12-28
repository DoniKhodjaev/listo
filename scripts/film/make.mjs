// Собрать ролики: npm run film [pc,phone,story,story-phone] [ru,en]. Сначала программу снимает по кадрам takes.mjs
// Ролик с голосом есть только на английском: npm run film promo,promo-phone en. Он выходит дважды, с голосом и с одной музыкой
// Потом npm run film site кладёт его на сайт: лёгкие копии и субтитры в public/film, обложки к картинкам страницы
// Сцены остаются в media/tmp: после правки хватит --part 45-57 или --part 34-35,60-61, остальные возьмутся готовыми.
// Долгий ролик можно рисовать по частям: каких-то сцен ещё нет — ролик соберётся с последней частью
// Обложки, записи для Instagram и значок: node scripts/film/make.mjs stills [ru,en] [--only 03-mark,cover-pc]
// Посмотреть кадры, не собирая: node scripts/film/make.mjs pc ru --look 0.5,4.2,9 (или --look 24 — столько кадров поровну)
import { chromium } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const FPS = 60;
// Быстрые места снимаются с открытым затвором: кадр складывается из восьми мгновений, и движение смазывается, как у камеры
const SHUTTER = 8;
const OPEN = 0.75;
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
    if (name.startsWith('film-') || (only && !only.includes(name))) continue;
    await f.page.setViewportSize({ width, height });
    await f.page.evaluate((x) => show(x), name);
    const file = cover ? path.join(OUT, `listo-${name.slice(6)}-${lang}.jpg`) : path.join(name === 'avatar' ? path.dirname(posts) : posts, `${name}.jpg`);
    await f.page.screenshot({ path: file, type: 'jpeg', quality: 94 });
    console.log(path.relative(process.cwd(), file));
  }
  await f.close();
}

/** Что нужно главной странице от ролика с голосом. Сам ролик к этому времени уже собран */
async function forSite() {
  const folder = path.resolve('public/film');
  mkdirSync(folder, { recursive: true });
  const { files } = await server.ssrLoadModule('/scripts/film/promo/subtitles.ts');
  for (const [name, text] of files()) writeFileSync(path.join(folder, name), text);
  const f = await open('stills', 'en');
  for (const { name, size: [width, height] } of await f.page.evaluate(() => stills)) {
    if (!name.startsWith('film-')) continue;
    await f.page.setViewportSize({ width, height });
    await f.page.evaluate((x) => show(x), name);
    ff(['-f', 'image2pipe', '-c:v', 'png', '-i', '-', '-c:v', 'libwebp', '-quality', '82', '-compression_level', '6', path.resolve('src/landing/img', `${name}.webp`)], await f.page.screenshot());
  }
  await f.close();
  // Небо в ролике почти ровное, и при обычном сжатии на нём видны квадраты: aq отдаёт ему больше байтов, чем буквам
  const light = (from, to, crf) => new Promise((ok, no) => spawn('ffmpeg', ['-v', 'error', '-y', '-i', path.join(OUT, `listo-${from}-voice-en.mp4`),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', crf, '-aq-mode', '1', '-aq-strength', '1.5', '-psy-rd', '0.6:0', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.2', '-refs', '4', '-g', '240',
    '-c:a', 'aac', '-b:a', '128k', '-map_metadata', '-1', '-movflags', '+faststart', path.join(folder, `${to}.mp4`)], { stdio: 'inherit' })
    .on('close', (c) => (c ? no(new Error(`ffmpeg: ${c}`)) : ok(console.log(`${to}.mp4: ${(statSync(path.join(folder, `${to}.mp4`)).size / 2 ** 20).toFixed(1)} МБ`)))));
  await Promise.all([light('promo', 'listo', '30'), light('promo-phone', 'listo-phone', '31')]);
}

async function film(name, lang) {
  const id = `listo-${name}-${lang}`;
  const began = Date.now();
  const box = path.join(TMP, id);
  if (look) {
    const f = await open(name, lang);
    const times = look.includes(',') || look.includes('.') ? look.split(',').map(Number) : Array.from({ length: +look }, (_, k) => ((k + 0.5) * f.long) / +look);
    mkdirSync(box, { recursive: true });
    // Имя кадра — его время в сотых долях секунды: можно снимать с нескольких сторон сразу
    for (const t of times) writeFileSync(path.join(box, `${String(Math.round(t * 100)).padStart(5, '0')}.jpg`), await f.frame(t, 'jpeg'));
    await f.close();
    return console.log(`${id}: ${times.length} кадров в ${box}`);
  }
  mkdirSync(box, { recursive: true });
  const first = await open(name, lang);
  // Каждая сцена ложится в свой файл. Рисуют несколько окон сразу: кто закончил, берёт следующую
  const cuts = [...new Set((await first.page.evaluate(() => window.film.cuts)).map((t) => Math.round(t * FPS)))].sort((a, b) => a - b);
  const spans = part ? part.split(',').map((x) => x.split('-').map((t) => t * FPS)) : [[0, Infinity]];
  const swift = await first.page.evaluate(() => window.film.swift);
  const pieces = cuts.map((from, k) => ({ from, to: cuts[k + 1] ?? Math.round(first.long * FPS), file: path.join(box, `${String(k).padStart(2, '0')}.mp4`) }));
  const queue = pieces.filter((p) => spans.some(([a, b]) => p.from < b && p.to > a)).sort((p, q) => q.to - q.from - (p.to - p.from));
  const crew = Math.min(queue.length, name.startsWith('story') ? 3 : Math.max(2, Math.min(6, Math.floor(os.cpus().length / 2))));
  const done = path.join(OUT, `${id}.mp4`);
  // С голосом и без него картинка одна, поэтому рисуется она один раз
  const versions = [[false, done], ...((await first.page.evaluate(() => window.film.voiced)) ? [[true, path.join(OUT, `listo-${name}-voice-${lang}.mp4`)]] : [])];
  const cover = await first.page.evaluate(() => window.film.cover);
  if (cover) writeFileSync(done.replace('.mp4', '.jpg'), await first.frame(cover, 'jpeg'));
  const lines = await first.page.evaluate(() => window.film.lines);
  const clock = (t) => new Date(Math.round(t * 1000)).toISOString().slice(11, 23).replace('.', ',');
  if (lines.length) writeFileSync(path.join(OUT, `listo-${name}-voice-${lang}.srt`), lines.map(([from, to, text], k) => `${k + 1}\n${clock(from)} --> ${clock(to)}\n${text}\n`).join('\n'));
  const wavs = [];
  await Promise.all(Array.from({ length: Math.max(1, crew) }, async (_, k) => {
    const f = k ? await open(name, lang) : first;
    if (!k) for (const [spoken] of versions) wavs.push(Buffer.from(await f.page.evaluate((x) => sound(x), spoken), 'base64'));
    for (let p; (p = queue.shift());) {
      const raw = `${p.file}.part`;
      const enc = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png', '-r', String(swift.length ? FPS * SHUTTER : FPS), '-i', '-',
        '-vf', `${swift.length ? `format=gbrp,tmix=frames=${SHUTTER},select='eq(mod(n,${SHUTTER}),${SHUTTER - 1})',setpts=N/(${FPS}*TB),` : ''}scale=out_color_matrix=bt709:out_range=tv:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p,setparams=${COLOR}`,
        '-r', String(FPS), '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-profile:v', 'high', '-level', '4.2', '-refs', '4', '-bf', '3', '-g', '120', '-flags', '+cgop', '-maxrate', '40M', '-bufsize', '50M', '-f', 'mp4', raw], { stdio: ['pipe', 'inherit', 'inherit'] });
      const end = new Promise((ok, no) => enc.on('close', (c) => (c ? no(new Error(`ffmpeg: ${c}`)) : ok())));
      const send = async (shot) => { if (!enc.stdin.write(shot)) await new Promise((ok) => enc.stdin.once('drain', ok)); };
      for (let n = p.from; n < p.to; n++) {
        const t = n / FPS;
        if (!swift.length) { await send(await f.frame(t)); continue; }
        const at = (k) => f.frame(Math.min((p.to - 0.01) / FPS, Math.max(p.from / FPS, t + ((k + 0.5) / SHUTTER - 0.5) * (OPEN / FPS))));
        const quick = swift.some(([from, to]) => t >= from && t < to);
        const shots = quick ? [await at(0), await at(SHUTTER - 1)] : [await f.frame(t)];
        // Начало и конец выдержки одинаковы: на экране ничего не движется
        const still = !quick || shots[0].equals(shots[1]);
        for (let k = 0; k < SHUTTER; k++) await send(still ? shots[0] : k === 0 ? shots[0] : k === SHUTTER - 1 ? shots[1] : await at(k));
      }
      enc.stdin.end();
      await end;
      // Недорисованный файл не должен сойти за готовый
      renameSync(raw, p.file);
      console.log(`${id}: ${p.from / FPS}–${p.to / FPS} с, прошло ${Math.round((Date.now() - began) / 1000)} с`);
    }
    await f.close();
  }));
  const missing = pieces.filter((p) => !existsSync(p.file));
  if (missing.length) return console.log(`${id}: осталось нарисовать ${missing.map((p) => `${p.from / FPS}–${p.to / FPS}`).join(', ')} с`);
  const list = path.join(box, 'list.txt');
  writeFileSync(list, pieces.map((p) => `file '${p.file.replaceAll('\\', '/')}'`).join('\n'));
  for (const [k, [spoken, file]] of versions.entries()) {
    const track = path.join(box, spoken ? 'voice.wav' : 'sound.wav');
    writeFileSync(track, wavs[k]);
    // Громкость одинаковая у всех роликов, а самые громкие удары не хрипят
    const loud = Number(spawnSync('ffmpeg', ['-hide_banner', '-i', track, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/I:\s+(-[\d.]+) LUFS(?![\s\S]*I:\s+-)/)[1]);
    // Длина названа числом: -shortest изредка обрывал картинку на кадр раньше звука
    ff(['-f', 'concat', '-safe', '0', '-i', list, '-i', track, '-c:v', 'copy',
      '-af', `volume=${(-14.5 - loud).toFixed(2)}dB,alimiter=limit=0.84:attack=2:release=60:level=false`, '-ar', '48000', '-c:a', 'aac', '-b:a', '256k', '-t', String(first.long), '-movflags', '+faststart', file]);
    console.log(`${path.relative(process.cwd(), file)}: ${Math.round((Date.now() - began) / 1000)} с`);
  }
}

try {
  for (const name of films) {
    if (name === 'site') await forSite();
    else for (const lang of langs) await (name === 'stills' ? stills(lang) : film(name, lang));
  }
} finally {
  await server.close();
}
