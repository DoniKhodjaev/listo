/**
 * Обновляет scripts/ocr-models.json: где лежат модели, которые читают сканы, и какими должны быть их файлы.
 *
 *   node scripts/ocr-models.mjs           взять модели у PaddlePaddle и собрать из них коммит
 *   node scripts/ocr-models.mjs --push    и отправить его на GitHub
 *
 * Модели PP-OCR сделала команда PaddlePaddle, лицензия Apache 2.0. Точные копии лежат в репозитории Listo отдельным коммитом
 * на ссылке refs/dict/ocr/<номер>: обычный git clone их не скачивает, а jsDelivr отдаёт файлы по номеру коммита.
 * При установке их берёт scripts/vendor.mjs. Старые ссылки не удаляются: по ним собираются прежние версии программы.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'DoniKhodjaev/listo';
const HOME = 'https://huggingface.co/PaddlePaddle';
/** Имя у нас, имя у PaddlePaddle, номер их коммита, сумма модели, и есть ли к ней список знаков */
const MODELS = [
  ['lines', 'PP-OCRv6_tiny_det_onnx', '2ba1506c0380', '193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8', false, 'finds the lines of text on a page'],
  ['cyrillic', 'cyrillic_PP-OCRv5_mobile_rec_onnx', '2cef88145434', '5371ee1ddaa7983cc62d0818d99e982b6804638c85e4f960d59a574094e172e5', true, 'reads Cyrillic and basic Latin letters'],
  ['latin', 'latin_PP-OCRv5_mobile_rec_onnx', '89d3a50e2c27', '7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498', true, 'reads Latin letters with all their accents'],
  ['han', 'PP-OCRv6_small_rec_onnx', 'b8f84f0b80c5', '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634', true, 'reads Chinese, Japanese and Latin letters'],
];
/** Файлы крупнее этого jsDelivr не отдаёт: такие кладём сжатыми */
const LIMIT = 20_000_000;
const cache = path.join(root, 'node_modules/.cache/listo-ocr');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function get(repo, at, file) {
  const kept = path.join(cache, `${repo}-${at}-${file}`);
  if (fs.existsSync(kept)) return fs.readFileSync(kept);
  const r = await fetch(`${HOME}/${repo}/resolve/${at}/${file}`);
  if (!r.ok) throw new Error(`${repo}/${file}: ${r.status}`);
  const bytes = Buffer.from(await r.arrayBuffer());
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(kept, bytes);
  return bytes;
}

/** Список знаков лежит в описании модели строками «  - 'x'». Кавычки там по правилам YAML */
function signs(yml) {
  const rows = yml.split('\n');
  const from = rows.findIndex((r) => /^\s+character_dict:\s*$/.test(r));
  const out = [];
  for (const row of rows.slice(from + 1)) {
    const [, x] = /^\s+- (.+)$/.exec(row) ?? [];
    if (x === undefined) break;
    out.push(/^'.*'$/.test(x) ? x.slice(1, -1).replaceAll("''", "'") : /^".*"$/.test(x) ? JSON.parse(x) : x);
  }
  return out;
}

const git = (input, ...cmd) => execFileSync('git', ['--git-dir', path.join(cache, 'dict.git'), ...cmd], {
  input, maxBuffer: 1 << 28,
  // Подпись и время постоянные, поэтому из тех же файлов всегда выходит тот же номер коммита
  env: { ...process.env, ...Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((x) => [[`GIT_${x}_NAME`, 'Doniyor Khodjaev'], [`GIT_${x}_EMAIL`, '157858886+DoniKhodjaev@users.noreply.github.com'], [`GIT_${x}_DATE`, '2026-12-29T06:00:00Z']])) },
}).toString().trim();

const tree = [];
const table = [];
/** То, что записано в ocr-models.json: имя, размер и сумма готового файла и сжат ли он в коммите */
const files = [];
const put = (name, bytes) => {
  const packed = bytes.length > LIMIT;
  tree.push(packed ? [`${name}.gz`, gzipSync(bytes, { level: 9 })] : [name, bytes]);
  files.push([name, bytes.length, sha(bytes), ...(packed ? ['gz'] : [])]);
  return tree[tree.length - 1][0];
};
for (const [name, repo, at, sum, list, what] of MODELS) {
  const model = await get(repo, at, 'inference.onnx');
  if (sha(model) !== sum) throw new Error(`${repo}: модель не та, что проверяли`);
  const title = put(`${name}.onnx`, model);
  if (list) put(`${name}.txt`, Buffer.from(signs((await get(repo, at, 'inference.yml')).toString('utf8')).join('\n')));
  table.push(`| ${title}${list ? `, ${name}.txt` : ''} | [${repo}](${HOME}/${repo}/tree/${at}) | ${what} | \`${sum}\` |`);
}
// Текст лицензии у всех проектов под Apache 2.0 один и тот же
const license = fs.readFileSync(path.join(root, 'node_modules/flatbuffers/LICENSE'), 'utf8').replace(/\r\n/g, '\n');
if (!/Apache License\s+Version 2\.0, January 2004/.test(license)) throw new Error('В node_modules/flatbuffers лежит другая лицензия');
const readme = `# Models that read scans

Made by the PaddlePaddle team for PaddleOCR and published under the Apache License 2.0, see LICENSE.

The .onnx files are exact copies. A .gz file is an exact copy packed by gzip, because jsDelivr serves no files above 20 MB; the sum in the table is of the unpacked model. The .txt files list the characters a model knows, one per line, in the order of its answers. They are taken from the inference.yml of the same model.

| Files | Original | What it does | SHA-256 of the model |
|---|---|---|---|
${table.join('\n')}

- Source code and training: https://github.com/PaddlePaddle/PaddleOCR
- Listo carries this copy inside to recognize text on scans: https://github.com/${REPO}
`;
fs.mkdirSync(cache, { recursive: true });
if (!fs.existsSync(path.join(cache, 'dict.git'))) git('', 'init', '-q', '--bare');
const rows = [...tree, ['LICENSE', Buffer.from(license)], ['README.md', Buffer.from(readme)]].map(([title, bytes]) => `100644 blob ${git(bytes, 'hash-object', '-w', '--stdin')}\t${title}`);
const v = git('', 'commit-tree', git(`${rows.join('\n')}\n`, 'mktree'), '-m', 'Add the PP-OCR models that read scans');
const ref = `refs/dict/ocr/${v.slice(0, 7)}`;
git('', 'update-ref', ref, v);
const text = `{\n "v": "${v}",\n "files": [\n${files.map((f) => `  ${JSON.stringify(f).replaceAll(',', ', ')}`).join(',\n')}\n ]\n}`;
fs.writeFileSync(path.join(root, 'scripts/ocr-models.json'), `${text}\n`);
console.log(ref, tree.map(([name, bytes]) => `${name} ${bytes.length}`).join(', '));

if (process.argv.includes('--push')) {
  const url = `https://github.com/${REPO}.git`;
  if (git('', 'ls-remote', url, ref)) console.log('на GitHub уже есть');
  else {
    git('', '-c', 'http.postBuffer=104857600', 'push', '-q', url, ref);
    console.log('отправлено на GitHub');
  }
}
