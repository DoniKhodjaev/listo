/**
 * Обновляет src/services/mt-models.json: какие словари перевода есть, где лежат и какими должны быть их файлы.
 *
 *   node scripts/mt-models.mjs                 добавить словари, которых в списке ещё нет
 *   node scripts/mt-models.mjs cs-en,en-cs     взять эти заново: у Mozilla вышли новые
 *   node scripts/mt-models.mjs --push          и отправить на GitHub те, которых там нет
 *   node scripts/mt-models.mjs --check         скачать всё так, как это делает программа, и сверить суммы
 *   … --cache <папка>                          где держать скачанное (это больше гигабайта)
 *
 * Словари сделала Mozilla для Firefox, лицензия MPL 2.0. Первые двадцать два раздаёт npm, пакеты @langle/mt-…
 * Остальные лежат в репозитории Listo, каждый отдельным коммитом на своей ссылке refs/dict/<пара>/<номер>:
 * обычный git clone их не скачивает, а jsDelivr отдаёт файлы по номеру коммита. Копии точные, только разрезаны
 * на куски по 8 МБ, потому что файлы больше 20 МБ jsDelivr не раздаёт. Старые ссылки не удаляются: по ним ходят прежние версии программы.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIST = path.join(root, 'src/services/mt-models.json');
const REPO = 'DoniKhodjaev/listo';
const NPM = [...'ru de fr es it pt uk pl nl ro tr vi id'.split(' ').map((x) => `en-${x}`), ...'ru de fr es it pt zh ja ko'.split(' ').map((x) => `${x}-en`)];
const NEW = 'az be bg bs ca cs da el et eu fi gl hr hu is lt lv ms nb sk sl sq sr sv tl af'.split(' ');
const OWN = [...NEW.map((x) => `en-${x}`), ...['uk', 'pl', 'nl', 'ro', 'tr', 'vi', 'id', ...NEW.filter((x) => x !== 'az')].map((x) => `${x}-en`)];
/** С боснийского, хорватского и сербского переводит одна модель */
const SHARED = { 'bs-en': 'hbs-en', 'hr-en': 'hbs-en', 'sr-en': 'hbs-en' };
const BUCKET = 'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data';
const LICENSE = 'https://raw.githubusercontent.com/mozilla/translations/main/LICENSE';
const PIECE = 8 * 1024 * 1024;

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const cache = path.resolve(flag('--cache') ? args[args.indexOf('--cache') + 1] : path.join(root, 'node_modules/.cache/listo-mt'));
const again = (args[0] ?? '').startsWith('--') ? [] : (args[0] ?? '').split(',').filter(Boolean);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function get(url) {
  for (let n = 1; ; n++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (n === 4) throw e;
      await new Promise((ok) => setTimeout(ok, n * 2000));
    }
  }
}
const json = async (url) => JSON.parse((await get(url)).toString());

async function pool(list, n, fn) {
  const queue = [...list];
  await Promise.all(Array.from({ length: n }, async () => { while (queue.length) await fn(queue.shift()); }));
}

const known = JSON.parse(fs.readFileSync(LIST, 'utf8'));
/** По этому адресу файл возьмёт и сама программа: src/services/translate.ts */
const address = (pair, file) => (known[pair].own ? `https://cdn.jsdelivr.net/gh/${REPO}@${known[pair].v}/${file}` : `https://cdn.jsdelivr.net/npm/@langle/mt-${pair}@${known[pair].v}/${file}`);

if (flag('--check')) {
  const files = new Map(Object.entries(known).flatMap(([pair, x]) => Object.values(x.files).flat().map(([file, size, sum]) => [address(pair, file), { pair, size, sum }])));
  let bad = 0;
  await pool(files, 6, async ([url, { pair, size, sum }]) => {
    const bytes = await get(url).catch((e) => e);
    if (bytes instanceof Error || bytes.length !== size || sha(bytes) !== sum) console.log('НЕ СОШЛОСЬ', pair, url, bytes instanceof Error ? bytes.message : bytes.length, ++bad);
  });
  console.log(`Файлов ${files.size}, не сошлось ${bad}`);
  process.exit(bad ? 1 : 0);
}

/* ---------- Чего не хватает ---------- */

const { models } = await json(`${BUCKET}/db/models.json`);

/** Что раздаёт npm, сверяем со списком Mozilla: подменённый словарь сюда не попадёт */
async function fromNpm(pair) {
  const name = `@langle/mt-${pair}`;
  const v = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).devDependencies[name] ?? (await json(`https://registry.npmjs.org/${name}/latest`)).version;
  const m = await json(`https://cdn.jsdelivr.net/npm/${name}@${v}/manifest.json`);
  if (!(models[pair] ?? []).some((x) => x.files.model.uncompressedHash === m.files.model.sha256)) throw new Error(`${pair}: такого словаря нет в списке Mozilla`);
  return { v, gemm: m.gemmPrecision, files: Object.fromEntries(['model', 'vocab', 'srcvocab', 'trgvocab'].filter((k) => m.files[k]).map((k) => [k, m.files[k].parts.map((p) => [p.path, p.size, p.sha256])])) };
}

const git = (input, ...cmd) => execFileSync('git', ['--git-dir', path.join(cache, 'dict.git'), ...cmd], {
  input, maxBuffer: 1 << 28,
  // Подпись и время постоянные, поэтому из тех же файлов всегда выходит тот же номер коммита
  env: { ...process.env, ...Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((x) => [[`GIT_${x}_NAME`, 'Doniyor Khodjaev'], [`GIT_${x}_EMAIL`, '157858886+DoniKhodjaev@users.noreply.github.com'], [`GIT_${x}_DATE`, '2026-12-27T12:00:00Z']])) },
}).toString().trim();

/** Из того, что выпустила Mozilla, берём самый точный: base точнее, чем tiny */
const best = (name) => (models[name] ?? []).filter((x) => x.releaseStatus === 'Release').sort((a, b) => +b.architecture.startsWith('base') - +a.architecture.startsWith('base'))[0];

async function own(name) {
  const found = best(name);
  if (!found) throw new Error(`${name}: у Mozilla нет выпущенного словаря`);
  const files = {};
  const tree = [];
  const table = [];
  for (const [kind, key] of [['model', 'model'], ['vocab', 'vocab'], ['srcvocab', 'srcVocab'], ['trgvocab', 'trgVocab']]) {
    const file = found.files[key];
    if (!file) continue;
    const at = path.join(cache, name, `${kind}.gz`);
    if (!fs.existsSync(at) || (file.uncompressedHash && sha(gunzipSync(fs.readFileSync(at))) !== file.uncompressedHash)) {
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, await get(`${BUCKET}/${file.path}`));
    }
    const packed = fs.readFileSync(at);
    const sum = sha(gunzipSync(packed));
    if (file.uncompressedHash && sum !== file.uncompressedHash) throw new Error(`${name}: ${kind} не сошёлся со списком Mozilla`);
    const count = Math.ceil(packed.length / PIECE);
    files[kind] = Array.from({ length: count }, (_, i) => {
      const piece = packed.subarray(i * PIECE, (i + 1) * PIECE);
      const title = count > 1 ? `${kind}.${i + 1}.bin` : `${kind}.bin`;
      tree.push([title, piece]);
      return [title, piece.length, sha(piece)];
    });
    table.push(`| ${file.path.split('/').pop()} | ${files[kind].map(([x]) => x).join(', ')} | \`${sum}\` |`);
  }
  const title = (code) => (code === 'hbs' ? 'Bosnian, Croatian and Serbian' : new Intl.DisplayNames(['en'], { type: 'language' }).of(code));
  const [from, to] = name.split('-').map(title);
  const readme = `# ${from} to ${to}: translation model

Made by Mozilla for the translator in Firefox and published under the Mozilla Public License 2.0, see LICENSE.

This is an exact copy. The compressed files are only cut into pieces of 8 MB: put the pieces together in order and unpack the result with gzip.

| Original file | Pieces | SHA-256 after unpacking |
|---|---|---|
${table.join('\n')}

- Original: ${BUCKET}/${path.posix.dirname(found.files.model.path)}/
- Source code, training data and settings: https://github.com/mozilla/translations
- Listo downloads this copy when someone translates a document: https://github.com/${REPO}
`;
  tree.push(['LICENSE', license], ['README.md', Buffer.from(readme)]);
  const rows = tree.map(([title, bytes]) => `100644 blob ${git(bytes, 'hash-object', '-w', '--stdin')}\t${title}`);
  const v = git('', 'commit-tree', git(`${rows.join('\n')}\n`, 'mktree'), '-m', `Add the ${from} to ${to} translation model by Mozilla`);
  const ref = `refs/dict/${name}/${v.slice(0, 7)}`;
  git('', 'update-ref', ref, v);
  return { v, own: true, gemm: 'int8shiftAlphaAll', files };
}

const wanted = [...NPM, ...OWN];
const todo = wanted.filter((pair) => !known[pair] || again.includes(pair));
let license;
if (todo.some((pair) => OWN.includes(pair))) {
  fs.mkdirSync(cache, { recursive: true });
  if (!fs.existsSync(path.join(cache, 'dict.git'))) git('', 'init', '-q', '--bare');
  license = await get(LICENSE);
}
const made = new Map();
for (const pair of todo) {
  const name = SHARED[pair] ?? pair;
  if (OWN.includes(pair) && !made.has(name)) made.set(name, await own(name));
  known[pair] = OWN.includes(pair) ? made.get(name) : await fromNpm(pair);
  console.log(pair, known[pair].v, Math.round(Object.values(known[pair].files).flat().reduce((s, [, n]) => s + n, 0) / 1e6), 'МБ');
}
const sorted = Object.fromEntries(wanted.sort((a, b) => (a < b ? -1 : 1)).map((pair) => [pair, known[pair]]));
const text = JSON.stringify(sorted, null, 1).replace(/\[\s+"([^"]+)",\s+(\d+),\s+"([^"]+)"\s+\]/g, '["$1", $2, "$3"]');
fs.writeFileSync(LIST, `${text}\n`);

if (flag('--push')) {
  const url = `https://github.com/${REPO}.git`;
  const there = new Set(git('', 'ls-remote', url, 'refs/dict/*').split('\n').map((x) => x.split('\t')[1]));
  const mine = git('', 'for-each-ref', '--format=%(refname)', 'refs/dict').split('\n').filter((ref) => !there.has(ref));
  for (const [i, ref] of mine.entries()) {
    for (let n = 1; ; n++) {
      try {
        git('', '-c', 'http.postBuffer=104857600', 'push', '-q', url, ref);
        break;
      } catch (e) {
        if (n === 5) throw e;
        await new Promise((ok) => setTimeout(ok, n * 5000));
      }
    }
    console.log(`отправлен ${i + 1} из ${mine.length}: ${ref}`);
  }
}
