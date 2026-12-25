// Копирует движки и данные из node_modules в public/vendor.
// Папка не хранится в git: её создают `npm install` и `npm run build`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
console.log(copied ? `vendor: скопировано файлов — ${copied}` : 'vendor: всё на месте');
