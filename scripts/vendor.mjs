// Копирует движки и данные из node_modules в public/vendor, а модели для сканов скачивает из refs/dict этого репозитория.
// Папка не хранится в git: её создают `npm install` и `npm run build`.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nm = path.join(root, 'node_modules');
const out = path.join(root, 'public', 'vendor');

/** [откуда, куда] — каталог или файл */
const jobs = [
  ['tesseract.js/dist/worker.min.js', 'tesseract/worker.min.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract/tesseract-core-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract/tesseract-core-simd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract/tesseract-core-relaxedsimd-lstm.wasm.js'],
  ['@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz', 'tesseract/lang/rus.traineddata.gz'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'tesseract/lang/eng.traineddata.gz'],
  ['onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', 'ort/ort-wasm-simd-threaded.wasm'],
  ['@bentopdf/libreoffice-wasm/assets', 'libreoffice'],
];

let copied = 0;
for (const [from, to] of jobs) {
  const src = path.join(nm, from);
  const dst = path.join(out, to);
  if (!fs.existsSync(src)) {
    console.error(`vendor: не найден ${from}. Сначала выполните npm install.`);
    process.exitCode = 1;
    continue;
  }
  const walk = (s, d) => {
    const st = fs.statSync(s);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(s)) walk(path.join(s, name), path.join(d, name));
      return;
    }
    if (/\.map$/.test(s)) return;
    if (fs.existsSync(d) && fs.statSync(d).size === st.size) return;
    fs.mkdirSync(path.dirname(d), { recursive: true });
    fs.copyFileSync(s, d);
    copied++;
  };
  walk(src, dst);
}

// Список моделей готовит scripts/ocr-models.mjs. Верим только сумме: по ней видно и недокачанный файл, и подменённый
const { v, files } = JSON.parse(fs.readFileSync(path.join(root, 'scripts/ocr-models.json'), 'utf8'));
const right = (bytes, sum) => createHash('sha256').update(bytes).digest('hex') === sum;
async function download(name, sum, packed) {
  const url = `https://cdn.jsdelivr.net/gh/DoniKhodjaev/listo@${v}/${name}${packed ? '.gz' : ''}`;
  for (let n = 1; ; n++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status}`);
      const got = Buffer.from(await r.arrayBuffer());
      const bytes = packed ? gunzipSync(got) : got;
      if (!right(bytes, sum)) throw new Error('сумма не сошлась');
      return bytes;
    } catch (e) {
      if (n === 4) throw new Error(`vendor: не скачался ${url}: ${e.message}`);
      await new Promise((ok) => setTimeout(ok, n * 2000));
    }
  }
}
await Promise.all(files.map(async ([name, , sum, packed]) => {
  const dst = path.join(out, 'ocr', name);
  if (fs.existsSync(dst) && right(fs.readFileSync(dst), sum)) return;
  const bytes = await download(name, sum, packed);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, bytes);
  copied++;
}));
console.log(copied ? `vendor: добавлено файлов — ${copied}` : 'vendor: всё на месте');
