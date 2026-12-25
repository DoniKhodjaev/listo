// Обновляет src/services/mt-models.json: какие словари перевода есть, где лежат и какими должны быть их файлы.
// Словари сделала Mozilla для Firefox. Скрипт сверяет каждый с её собственным списком, поэтому подменённый сюда не попадёт.
//   node scripts/mt-models.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FROM_EN = ['ru', 'de', 'fr', 'es', 'it', 'pt', 'uk', 'pl', 'nl', 'ro', 'tr', 'vi', 'id'];
const TO_EN = ['ru', 'de', 'fr', 'es', 'it', 'pt', 'zh', 'ja', 'ko', 'ar'];
const MOZILLA = 'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json';

const json = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
};
const { models } = await json(MOZILLA);
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const pairs = [...FROM_EN.map((x) => `en-${x}`), ...TO_EN.map((x) => `${x}-en`)];
const out = {};
await Promise.all(pairs.map(async (pair) => {
  const name = `@langle/mt-${pair}`;
  const v = pkg.devDependencies[name] ?? (await json(`https://registry.npmjs.org/${name}/latest`)).version;
  const m = await json(`https://cdn.jsdelivr.net/npm/${name}@${v}/manifest.json`);
  const known = (models[pair] ?? []).some((x) => x.files.model.uncompressedHash === m.files.model.sha256);
  if (!known) throw new Error(`${pair}: такого словаря нет в списке Mozilla`);
  const files = Object.fromEntries(Object.entries(m.files).map(([k, f]) => [k, f.parts.map((p) => [p.path, p.size, p.sha256])]));
  out[pair] = { v, gemm: m.gemmPrecision, files };
}));
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
const text = JSON.stringify(sorted, null, 1).replace(/\[\s+"([^"]+)",\s+(\d+),\s+"([^"]+)"\s+\]/g, '["$1", $2, "$3"]');
fs.writeFileSync(path.join(root, 'src/services/mt-models.json'), `${text}\n`);
for (const [pair, x] of Object.entries(sorted)) console.log(pair, x.v, x.gemm, Object.keys(x.files).join('+'), Math.round(Object.values(x.files).flat().reduce((s, [, n]) => s + n, 0) / 1e6), 'МБ');
