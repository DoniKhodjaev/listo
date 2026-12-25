// Пишет docs/FEATURES.md и docs/FEATURES.ru.md из списка инструментов самой программы: описание не расходится с тем, что есть.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { DOCS } = (await runnerImport(path.join(root, 'scripts/features.ts'), { configFile: false, logLevel: 'error', resolve: { alias: { '@': path.join(root, 'src') } } })).module;

for (const [lang, name] of [['en', 'docs/FEATURES.md'], ['ru', 'docs/FEATURES.ru.md']]) {
  const text = DOCS[lang];
  const file = path.join(root, name);
  const before = (() => { try { return readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch { return ''; } })();
  if (!process.argv.includes('--check')) writeFileSync(file, text);
  else if (before !== text) throw new Error(`${name} отстал от программы. Запустите npm run features`);
  console.log(`${name}: ${before === text ? 'совпадает с программой' : 'обновлён'}`);
}
