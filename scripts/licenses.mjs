// Собирает тексты лицензий всего, что попадает в программу: public/licenses.txt и таблицу THIRD_PARTY_NOTICES.md.
// Запускается вместе со сборкой.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
const lock = JSON.parse(read('package-lock.json')).packages;

/** Эти пакеты дают только описания типов или работают лишь в Node: в программу они не попадают */
const unused = /^(@types\/|node-fetch$|whatwg-url$|tr46$|webidl-conversions$|https$|image-size$|brotli$|undici-types$|zlibjs$|bmp-js$|is-url$|opencollective-postinstall$|regenerator-runtime$|idb-keyval$)/;
const inWorker = new Set(['zlibjs', 'bmp-js', 'is-url', 'regenerator-runtime', 'idb-keyval', 'brotli']);

/** Авторы забыли положить лицензию в пакет, а она просит показывать её вместе с программой */
const ONNX = `MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
const missing = { 'onnxruntime-common': ONNX, 'onnxruntime-web': ONNX };

const packages = Object.entries(lock)
  .filter(([dir, p]) => dir && !p.dev && !p.devOptional && !p.optional)
  .map(([dir, p]) => {
    const name = dir.replace(/^.*node_modules\//, '');
    const home = path.join(root, dir);
    const files = fs.existsSync(home) ? fs.readdirSync(home).filter((f) => /^(licen[sc]e|copying|notice)/i.test(f) && fs.statSync(path.join(home, f)).isFile()) : [];
    const meta = files.length || fs.existsSync(path.join(home, 'package.json')) ? JSON.parse(fs.readFileSync(path.join(home, 'package.json'), 'utf8')) : {};
    const repo = String(typeof meta.repository === 'string' ? meta.repository : meta.repository?.url ?? meta.homepage ?? '').replace(/^git\+/, '').replace(/^(ssh:\/\/)?git@github\.com[:/]/, 'https://github.com/').replace(/^git:\/\//, 'https://').replace(/^(github:)?([\w.-]+\/[\w.-]+)$/, 'https://github.com/$2').replace(/\.git$/, '');
    return { name, version: p.version, license: p.license ?? meta.license ?? '', repo, text: files.map((f) => read(dir, f)).join('\n\n') || missing[name] || '' };
  })
  .filter((p) => !unused.test(p.name) || inWorker.has(p.name))
  .sort((a, b) => a.name.localeCompare(b.name));

/** То, чего нет среди пакетов npm: движки внутри WebAssembly, шрифты, значки */
const inside = [
  { name: 'PDFium', license: 'BSD-3-Clause, Apache-2.0', repo: 'https://pdfium.googlesource.com/pdfium/', where: 'inside @embedpdf/pdfium' },
  { name: 'qpdf', license: 'Apache-2.0', repo: 'https://github.com/qpdf/qpdf', where: 'inside @neslinesli93/qpdf-wasm' },
  { name: 'MozJPEG', license: 'IJG, BSD-3-Clause, Zlib', repo: 'https://github.com/mozilla/mozjpeg', where: 'inside @jsquash/jpeg' },
  { name: 'libwebp', license: 'BSD-3-Clause', repo: 'https://chromium.googlesource.com/webm/libwebp', where: 'inside @jsquash/webp' },
  { name: 'Tesseract OCR and its language data', license: 'Apache-2.0', repo: 'https://github.com/tesseract-ocr/tesseract', where: 'inside tesseract.js-core and @tesseract.js-data' },
  { name: 'PP-OCR models', license: 'Apache-2.0', repo: 'https://github.com/PaddlePaddle/PaddleOCR', where: 'exact copies from refs/dict of this repository, as separate files' },
  { name: 'ONNX Runtime', license: 'MIT', repo: 'https://github.com/microsoft/onnxruntime', where: 'inside onnxruntime-web, as a separate file' },
  { name: 'Bergamot', license: 'MPL-2.0', repo: 'https://github.com/browsermt/bergamot-translator', where: 'inside @anylang/bergamot-wasm, as a separate file' },
  { name: 'Firefox translation models', license: 'MPL-2.0', repo: 'https://github.com/mozilla/translations', where: 'not included, downloaded by the user from @langle/mt-* and from refs/dict of this repository' },
  { name: 'LibreOffice', license: 'MPL-2.0', repo: 'https://www.libreoffice.org/about-us/source-code/', where: 'inside @bentopdf/libreoffice-wasm, as separate files' },
  { name: 'libheif', license: 'LGPL-3.0', repo: 'https://github.com/strukturag/libheif', where: 'inside heic-to, as a separate file that can be replaced' },
  { name: 'Phosphor Icons', license: 'MIT', repo: 'https://github.com/phosphor-icons/core', where: 'icons on buttons' },
  { name: 'Inter', license: 'OFL-1.1', repo: 'https://github.com/rsms/inter', where: 'interface font' },
  { name: 'Liberation Sans, Serif, Mono', license: 'OFL-1.1', repo: 'https://github.com/liberationfonts/liberation-fonts', where: 'document fonts' },
  { name: 'PT Sans, PT Serif', license: 'OFL-1.1', repo: 'https://www.paratype.ru/', where: 'document fonts' },
  { name: 'DejaVu Sans', license: 'Bitstream Vera, public domain', repo: 'https://dejavu-fonts.github.io/', where: 'rare characters' },
  { name: 'Bad Script, Great Vibes, Marck Script, Neucha, Pacifico', license: 'OFL-1.1', repo: 'https://fonts.google.com/', where: 'handwritten signatures' },
];

const line = '='.repeat(78);
const block = (title, text) => `${line}\n${title}\n${line}\n\n${text}\n`;
// Один и тот же текст печатаем один раз, со списком проектов над ним
const same = new Map();
for (const p of packages) {
  const text = p.text || `License: ${p.license}. Text: https://spdx.org/licenses/${p.license.replace(/[()]/g, '').split(' ')[0]}.html`;
  same.set(text, [...(same.get(text) ?? []), `${p.name} ${p.version}${p.repo ? `, ${p.repo}` : ''}`]);
}
const phosphor = path.join(root, 'node_modules/@phosphor-icons/core/LICENSE');

const out = [
  'Listo is distributed under the MIT license. Below are the licenses of the projects that work inside it.',
  'Listo распространяется по лицензии MIT. Ниже лицензии проектов, которые работают внутри него.\n',
  inside.map((x) => `${x.name}: ${x.license}, ${x.repo}\n  ${x.where}`).join('\n'),
  '',
  ...[...same].map(([text, names]) => block(names.join('\n'), text)),
  ...(fs.existsSync(phosphor) ? [block('Phosphor Icons, https://github.com/phosphor-icons/core', fs.readFileSync(phosphor, 'utf8').trim())] : []),
  block('Interface font: Inter', read('public/fonts/ui/OFL.txt')),
  block('Document fonts: Liberation', read('public/fonts/pdf/OFL-Liberation.txt')),
  block('Document fonts: PT Sans, PT Serif, Bad Script, Great Vibes, Marck Script, Neucha, Pacifico', read('public/fonts/pdf/OFL.txt')),
  block('Document fonts: DejaVu Sans', read('public/fonts/pdf/LICENSE-DejaVu.txt')),
].join('\n');
fs.writeFileSync(path.join(root, 'public/licenses.txt'), `\uFEFF${out}`);

const cell = (s) => s.replace(/\|/g, '\\|');
fs.writeFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), `# Third-party projects inside Listo

\`node scripts/licenses.mjs\` builds this file. The full license texts are in \`public/licenses.txt\` after a build and open from the settings of the app.

## Engines, fonts and icons

| Project | License | Where it works |
| --- | --- | --- |
${inside.map((x) => `| [${cell(x.name)}](${x.repo}) | ${cell(x.license)} | ${cell(x.where)} |`).join('\n')}

LibreOffice, Bergamot (MPL 2.0) and libheif (LGPL 3.0) are used unchanged as separate files, their source code is open at the links above. The desktop app is built on [Electron](https://github.com/electron/electron) (MIT), and the licenses of Electron and Chromium are next to it.

## npm packages

| Package | Version | License |
| --- | --- | --- |
${packages.map((p) => `| ${p.repo ? `[${p.name}](${p.repo})` : p.name} | ${p.version} | ${cell(p.license)} |`).join('\n')}
`);
const bare = packages.filter((p) => !p.text).map((p) => p.name);
console.log(`licenses: пакетов ${packages.length}${bare.length ? `, без своего файла лицензии: ${bare.join(', ')}` : ''}`);
